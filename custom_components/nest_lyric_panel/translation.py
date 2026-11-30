"""Background translation with priorities and a shared line cache.

Pure Python apart from the injected ``post`` coroutine. One worker sends small
batches, so a track that becomes current can overtake one that is only being
prepared in advance.
"""
from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable, Coroutine
from dataclasses import dataclass, field
from typing import Any

_LOGGER = logging.getLogger(__name__)

Post = Callable[[str, list[str]], Awaitable[list[str]]]
Listener = Callable[[str, list[int], str], None]

PRIORITY_CURRENT = 0
PRIORITY_NEXT = 1
MAX_CACHE_LINES = 8192
MAX_ATTEMPTS = 3


@dataclass(slots=True)
class _Job:
    key: str
    url: str
    texts: list[str]  # one entry per lyric line, blanks included
    priority: int
    start_index: Callable[[], int]
    results: dict[str, str] = field(default_factory=dict)
    pending: set[str] = field(default_factory=set)
    state: str = "pending"
    sent: int = 0
    errors: int = 0
    retry_at: float = 0.0


class TranslationService:
    """Translate lyric lines line by line, most urgent track first."""

    def __init__(
        self,
        post: Post,
        get_url: Callable[[], str],
        get_ttl: Callable[[], float],
        *,
        spawn: Callable[[Coroutine[Any, Any, None]], Any] = asyncio.ensure_future,
        clock: Callable[[], float] = time.monotonic,
        batch_size: int = 4,
        retry_seconds: float = 5.0,
    ) -> None:
        self._post = post
        self._get_url = get_url
        self._get_ttl = get_ttl
        self._spawn = spawn
        self._clock = clock
        self._batch_size = batch_size
        self._retry_seconds = retry_seconds
        self._cache: dict[tuple[str, str], tuple[float, str]] = {}
        self._jobs: dict[str, _Job] = {}
        self._listeners: set[Listener] = set()
        self._wake = asyncio.Event()
        self._task: Any = None
        self._stopped = False

    @property
    def enabled(self) -> bool:
        return bool(self._get_url())

    def add_listener(self, listener: Listener) -> Callable[[], None]:
        self._listeners.add(listener)
        return lambda: self._listeners.discard(listener)

    def request(self, key: str, texts: list[str], priority: int, start_index: Callable[[], int] | None = None) -> str:
        """Ask for a track's lines; returns the job state right away."""
        url = self._get_url()
        if not url:
            return "off"
        job = self._jobs.get(key)
        if job is None or job.url != url or job.texts != texts:
            job = _Job(key, url, list(texts), priority, start_index or (lambda: 0))
            self._jobs[key] = job
            now, ttl = self._clock(), self._get_ttl()
            for text in dict.fromkeys(text for text in texts if text):
                cached = self._cache.get((url, text))
                if cached and now - cached[0] < ttl:
                    job.results[text] = cached[1]
                else:
                    job.pending.add(text)
            job.state = "pending" if job.pending else "ready"
        else:
            job.priority = min(job.priority, priority)
            if start_index:
                job.start_index = start_index
            if job.state == "error":
                # A new request for a failed track is a retry.
                job.pending = {text for text in dict.fromkeys(job.texts) if text and text not in job.results}
                job.state, job.errors, job.retry_at = ("pending" if job.pending else "ready"), 0, 0.0
        if job.pending:
            self._ensure_worker()
        return job.state

    def state(self, key: str) -> str:
        job = self._jobs.get(key)
        return job.state if job else "off"

    def translated(self, key: str) -> dict[int, str]:
        """Translations known so far, by line index."""
        job = self._jobs.get(key)
        if not job:
            return {}
        return {index: job.results[text] for index, text in enumerate(job.texts) if text in job.results}

    def release(self, key: str) -> None:
        """Forget a track; its cached lines stay available."""
        self._jobs.pop(key, None)

    def clear(self) -> None:
        """Drop everything, for example after the endpoint changed."""
        self._jobs.clear()
        self._cache.clear()

    def stop(self) -> None:
        self._stopped = True
        self._wake.set()
        if self._task is not None:
            self._task.cancel()
            self._task = None

    def info(self) -> dict[str, Any]:
        return {
            "cached_lines": len(self._cache),
            "jobs": {key: {"state": job.state, "pending": len(job.pending), "priority": job.priority} for key, job in self._jobs.items()},
        }

    def _ensure_worker(self) -> None:
        self._wake.set()
        if self._task is None or self._task.done():
            self._stopped = False
            self._task = self._spawn(self._run())

    def _next_job(self, now: float) -> _Job | None:
        ready = [job for job in self._jobs.values() if job.pending and job.state == "pending" and job.retry_at <= now]
        return min(ready, key=lambda job: job.priority) if ready else None

    def _batch(self, job: _Job) -> list[str]:
        try:
            start = max(0, min(len(job.texts), int(job.start_index())))
        except Exception:  # noqa: BLE001 - a broken position hint must not stop translation
            start = 0
        ordered = dict.fromkeys(text for text in (*job.texts[start:], *job.texts[:start]) if text in job.pending)
        # The first request for the current track is a single line: it paints sooner.
        size = 1 if job.sent == 0 and job.priority == PRIORITY_CURRENT else self._batch_size
        return list(ordered)[:size]

    def _notify(self, job: _Job, texts: list[str]) -> None:
        wanted = set(texts)
        indexes = [index for index, text in enumerate(job.texts) if text in wanted]
        for listener in tuple(self._listeners):
            try:
                listener(job.key, indexes, job.state)
            except Exception:  # noqa: BLE001
                _LOGGER.exception("Translation listener failed")

    async def _run(self) -> None:
        while not self._stopped:
            now = self._clock()
            job = self._next_job(now)
            if job is None:
                waiting = [candidate.retry_at for candidate in self._jobs.values() if candidate.pending and candidate.state == "pending"]
                if not waiting:
                    return
                self._wake.clear()
                try:
                    await asyncio.wait_for(self._wake.wait(), timeout=max(0.05, min(waiting) - now))
                except TimeoutError:
                    pass
                continue
            batch = self._batch(job)
            try:
                values = await self._post(job.url, batch)
                if not isinstance(values, list) or len(values) != len(batch) or not all(isinstance(value, str) for value in values):
                    raise ValueError("Invalid translation response")
            except asyncio.CancelledError:
                raise
            except Exception as error:  # noqa: BLE001 - any transport or format problem is a failed attempt
                job.errors += 1
                _LOGGER.warning("Translation unavailable: %s", type(error).__name__)
                if job.errors >= MAX_ATTEMPTS:
                    job.state = "error"
                    self._notify(job, [])
                else:
                    job.retry_at = self._clock() + self._retry_seconds * job.errors
                continue
            if self._jobs.get(job.key) is not job:
                # Released or replaced while the request was in flight; keep the cache only.
                self._store(job.url, batch, values)
                continue
            job.sent += 1
            job.errors = 0
            self._store(job.url, batch, values)
            for text, value in zip(batch, values, strict=True):
                job.results[text] = value
                job.pending.discard(text)
            if not job.pending:
                job.state = "ready"
            self._notify(job, batch)

    def _store(self, url: str, batch: list[str], values: list[str]) -> None:
        now = self._clock()
        for text, value in zip(batch, values, strict=True):
            if len(self._cache) >= MAX_CACHE_LINES:
                self._cache.pop(next(iter(self._cache)))
            self._cache[(url, text)] = (now, value)
