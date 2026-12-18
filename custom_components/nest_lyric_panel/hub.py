"""Shared runtime of the integration: services, trackers and connected screens."""
from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from homeassistant.components.media_player import DATA_COMPONENT as MEDIA_PLAYER_COMPONENT
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.event import async_call_later
from homeassistant.helpers.network import NoURLAvailableError, get_url
from homeassistant.helpers.storage import Store

from .artwork import MAX_IMAGE_BYTES, Artwork, ArtworkStore
from .const import DEFAULT_CACHE_MINUTES, DEFAULT_SYNC_TOLERANCE, EVENT_SETTINGS_CHANGED, VERSION
from .lyrics import LyricsResult, find_lyrics
from .track import TrackRef
from .tracker import SessionTracker
from .translation import TranslationService
from .weather import WeatherService

if TYPE_CHECKING:
    from .cast_manager import CastZone

_LOGGER = logging.getLogger(__name__)

LRCLIB_HEADERS = {
    "User-Agent": f"NestLyricPanel/{VERSION} (https://github.com/v-skochko/nest-lyric-panel)",
    "Accept": "application/json",
}
MAX_LYRICS_ENTRIES = 256
STANDALONE_LINGER_SECONDS = 60
MAX_CLIENT_ERRORS = 10
CAST_USER_NAME = "Home Assistant Cast"


class LyricsService:
    """Look lyrics up once per track and share the result."""

    def __init__(self, hass: HomeAssistant, settings: Callable[[], dict[str, Any]]) -> None:
        self.hass = hass
        self._settings = settings
        self._cache: dict[str, tuple[float, LyricsResult]] = {}
        self._inflight: dict[str, asyncio.Task[LyricsResult]] = {}

    def _ttl(self) -> float:
        return float(self._settings().get("cache_minutes", DEFAULT_CACHE_MINUTES)) * 60

    def peek(self, ref: TrackRef) -> LyricsResult | None:
        """A cached result that is still valid, without any I/O."""
        entry = self._cache.get(ref.key)
        if entry and time.monotonic() - entry[0] < self._ttl():
            return entry[1]
        return None

    async def get(self, ref: TrackRef) -> LyricsResult:
        """Lyrics for a track. Never raises: failures come back as status "error"."""
        if (cached := self.peek(ref)) is not None:
            return cached
        task = self._inflight.get(ref.key)
        if task is None:
            task = self.hass.async_create_background_task(self._lookup(ref), f"nest_lyric_panel lookup {ref.key}")
            self._inflight[ref.key] = task
            task.add_done_callback(lambda _done, key=ref.key: self._inflight.pop(key, None))
        return await asyncio.shield(task)

    async def _lookup(self, ref: TrackRef) -> LyricsResult:
        tolerance = float(self._settings().get("sync_tolerance", DEFAULT_SYNC_TOLERANCE))
        try:
            result = await find_lyrics(self._fetch, ref, tolerance)
        except Exception as error:  # noqa: BLE001 - network, HTTP and JSON problems all mean "source unavailable"
            _LOGGER.warning("LRCLIB lookup failed: %s", type(error).__name__)
            return LyricsResult("error")
        if len(self._cache) >= MAX_LYRICS_ENTRIES:
            self._cache.pop(next(iter(self._cache)))
        self._cache[ref.key] = (time.monotonic(), result)
        return result

    async def _fetch(self, url: str, params: dict[str, str | int]) -> str | None:
        session = async_get_clientsession(self.hass)
        async with asyncio.timeout(10):
            async with session.get(url, params=params, headers=LRCLIB_HEADERS, allow_redirects=True) as response:
                if response.status == 404:
                    return None
                response.raise_for_status()
                return await response.text()

    def clear(self) -> None:
        self._cache.clear()

    def info(self) -> dict[str, int]:
        return {"cached_tracks": len(self._cache), "in_flight": len(self._inflight)}


def _device_details(info: dict[str, Any]) -> dict[str, Any]:
    """The few facts a card reports about its screen, checked before they are kept."""
    details: dict[str, Any] = {}
    ratio = info.get("pixel_ratio")
    if isinstance(ratio, (int, float)) and 0 < ratio < 16:
        details["pixel_ratio"] = round(float(ratio), 2)
    if info.get("pointer") in ("none", "coarse", "fine"):
        details["pointer"] = info["pointer"]
    touch = info.get("touch_points")
    if isinstance(touch, int) and 0 <= touch < 100:
        details["touch_points"] = touch
    load = info.get("load_ms")
    if isinstance(load, list) and len(load) == 2 and all(isinstance(value, (int, float)) and 0 <= value < 600000 for value in load):
        # Milliseconds since the page started: when the card's first file ran, and when the card was ready.
        details["load_ms"] = [round(load[0]), round(load[1])]
    return details


@dataclass(slots=True)
class ScreenClient:
    """One card instance that is connected right now."""

    client_id: str
    target: str
    version: str
    user_agent: str
    cast: bool
    user: str
    connected_at: float
    last_seen: float
    viewport: list[int] | None = None
    # What the screen said about itself: pixel ratio, pointer, touch points, load time.
    device: dict[str, Any] = field(default_factory=dict)
    visible: bool | None = None
    track: str | None = None
    reports: int = 0
    errors: list[str] = field(default_factory=list)

    def info(self) -> dict[str, Any]:
        return {
            "target": self.target,
            "version": self.version,
            "user_agent": self.user_agent,
            "cast": self.cast,
            "user": self.user,
            "connected_seconds": round(time.monotonic() - self.connected_at),
            "silent_seconds": round(time.monotonic() - self.last_seen, 1),
            "viewport": self.viewport,
            **self.device,
            "visible": self.visible,
            "track": self.track,
            "reports": self.reports,
            "errors": list(self.errors),
        }


class PanelHub:
    """Everything that outlives a single config entry reload."""

    def __init__(self, hass: HomeAssistant, settings: dict[str, Any] | None, store: Store) -> None:
        self.hass = hass
        self.settings: dict[str, Any] = dict(settings or {})
        self.settings_initialized = settings is not None
        self.store = store
        self.lyrics = LyricsService(hass, lambda: self.settings)
        self.artwork = ArtworkStore()
        self.translation = TranslationService(
            self._post_translation,
            lambda: str(self.settings.get("translation_url") or ""),
            lambda: float(self.settings.get("cache_minutes", DEFAULT_CACHE_MINUTES)) * 60,
            spawn=lambda coroutine: hass.async_create_background_task(coroutine, "nest_lyric_panel translation"),
        )
        self.translation.add_listener(self._translation_progress)
        self.weather = WeatherService(hass, lambda: self.settings, self._weather_changed)
        self.trackers: dict[str, SessionTracker] = {}
        self.zones: dict[str, CastZone] = {}
        self.clients: dict[str, ScreenClient] = {}
        self._subscriptions: dict[str, dict[Any, Callable[[dict[str, Any]], None]]] = {}
        self._screen_seen: dict[str, float] = {}
        self._translation_owners: dict[str, set[Any]] = {}
        self._linger: dict[str, Callable[[], None]] = {}

    # -- settings ----------------------------------------------------------

    async def async_update_settings(self, changes: dict[str, Any], *, replace: bool = False) -> None:
        """Store shared settings and re-evaluate what is on screen."""
        previous = self.settings
        self.settings = dict(changes) if replace else {**self.settings, **changes}
        self.settings_initialized = True
        # Only these change what a lookup or a translation returns.
        invalidate = any(previous.get(key) != self.settings.get(key) for key in ("translation_url", "sync_tolerance", "cache_minutes"))
        if invalidate:
            self.lyrics.clear()
            self.translation.clear()
        await self.store.async_save(self.settings)
        self.hass.bus.async_fire(EVENT_SETTINGS_CHANGED)
        self.weather.settings_changed()
        for tracker in tuple(self.trackers.values()):
            if invalidate:
                tracker.settings_changed()
            else:
                tracker.settings_touched()

    # -- trackers ----------------------------------------------------------

    @callback
    def register_zone(self, entity_id: str, zone: CastZone) -> None:
        """A zone's status sensor became available under ``entity_id``."""
        self.unregister_zone(entity_id)
        self.zones[entity_id] = zone
        zone.target = entity_id
        tracker = SessionTracker(self, entity_id, zone)
        self.trackers[entity_id] = tracker
        self.weather.start()
        tracker.start()
        # Screens that were watching this zone before it was reloaded carry on.
        for token, send in tuple(self._subscriptions.get(entity_id, {}).items()):
            tracker.subscribe(token, send)

    @callback
    def unregister_zone(self, entity_id: str) -> None:
        zone = self.zones.pop(entity_id, None)
        if zone is not None and zone.target == entity_id:
            zone.target = None
        if tracker := self.trackers.pop(entity_id, None):
            tracker.stop()

    @callback
    def tracker_for(self, target: str) -> SessionTracker | None:
        """The tracker for a zone sensor or a media player, created on demand for players."""
        if cancel := self._linger.pop(target, None):
            cancel()
        tracker = self.trackers.get(target)
        if tracker is not None:
            return tracker
        if not target.startswith("media_player."):
            return None
        tracker = SessionTracker(self, target)
        self.trackers[target] = tracker
        self.weather.start()
        tracker.start()
        return tracker

    @callback
    def subscribe(self, target: str, token: Any, send: Callable[[dict[str, Any]], None]) -> Callable[[], None] | None:
        """Send the snapshots of a target to one screen; None when the target is unknown.

        The subscription outlives the tracker: when a zone is reloaded (any of
        its settings changed), its screens are handed to the new tracker.
        """
        tracker = self.tracker_for(target)
        if tracker is None:
            return None
        self._subscriptions.setdefault(target, {})[token] = send
        tracker.subscribe(token, send)

        @callback
        def unsubscribe() -> None:
            subscribers = self._subscriptions.get(target)
            if subscribers is not None:
                subscribers.pop(token, None)
                if not subscribers:
                    del self._subscriptions[target]
            if (current := self.trackers.get(target)) is not None:
                current.unsubscribe(token)

        return unsubscribe

    @callback
    def subscriber_left(self, tracker: SessionTracker) -> None:
        """Stop following a standalone player a while after its last screen left."""
        if tracker.zone is not None or tracker.subscriber_count or tracker.target in self._linger:
            return

        @callback
        def stop(_now: Any) -> None:
            self._linger.pop(tracker.target, None)
            if not tracker.subscriber_count and self.trackers.get(tracker.target) is tracker:
                self.trackers.pop(tracker.target)
                tracker.stop()

        self._linger[tracker.target] = async_call_later(self.hass, STANDALONE_LINGER_SECONDS, stop)

    @callback
    def stop(self) -> None:
        for cancel in self._linger.values():
            cancel()
        self._linger.clear()
        for tracker in tuple(self.trackers.values()):
            tracker.stop()
        self.trackers.clear()
        self.zones.clear()
        self._subscriptions.clear()
        self.translation.stop()
        self.weather.stop()

    @callback
    def _weather_changed(self) -> None:
        for tracker in tuple(self.trackers.values()):
            tracker.weather_changed()

    # -- translation -------------------------------------------------------

    @callback
    def retain_translation(self, key: str, owner: Any) -> None:
        self._translation_owners.setdefault(key, set()).add(owner)

    @callback
    def release_translation(self, key: str, owner: Any) -> None:
        owners = self._translation_owners.get(key)
        if not owners:
            return
        owners.discard(owner)
        if not owners:
            del self._translation_owners[key]
            self.translation.release(key)

    @callback
    def _translation_progress(self, key: str, indexes: list[int], state: str) -> None:
        for tracker in tuple(self.trackers.values()):
            tracker.translation_progress(key, indexes, state)

    async def _post_translation(self, url: str, lines: list[str]) -> list[str]:
        session = async_get_clientsession(self.hass)
        async with asyncio.timeout(60):
            async with session.post(url, json={"q": lines, "source": "en", "format": "text"}, allow_redirects=False) as response:
                response.raise_for_status()
                content = await response.json(content_type=None)
        translated = content.get("translatedText") if isinstance(content, dict) else None
        if not isinstance(translated, list) or len(translated) != len(lines) or not all(isinstance(item, str) for item in translated):
            raise ValueError("Invalid translation response")
        return translated

    # -- artwork -----------------------------------------------------------

    async def async_fetch_entity_artwork(self, entity_id: str, picture: str | None) -> Artwork | None:
        """The cover a media player currently shows. Never raises."""
        try:
            content: bytes | None = None
            content_type: str | None = None
            component = self.hass.data.get(MEDIA_PLAYER_COMPONENT)
            player = component.get_entity(entity_id) if component is not None else None
            if player is not None:
                content, content_type = await player.async_get_media_image()
            if content is None and picture:
                content, content_type = await self._fetch_image(picture)
            return self.artwork.put(content, content_type)
        except Exception as error:  # noqa: BLE001 - a missing cover is never an error for the user
            _LOGGER.debug("Could not load the cover of %s: %s", entity_id, error)
            return None

    async def async_fetch_url_artwork(self, url: str | None) -> Artwork | None:
        """A cover from a plain URL, used for tracks prepared in advance. Never raises."""
        if not url:
            return None
        if (known := self.artwork.linked(f"url:{url}")) is not None:
            return known
        try:
            content, content_type = await self._fetch_image(url)
            artwork = self.artwork.put(content, content_type)
        except Exception as error:  # noqa: BLE001
            _LOGGER.debug("Could not load a cover in advance: %s", error)
            return None
        if artwork is not None:
            self.artwork.link(f"url:{url}", artwork)
        return artwork

    async def _fetch_image(self, url: str) -> tuple[bytes | None, str | None]:
        if url.startswith("/"):
            try:
                base = get_url(self.hass, allow_external=False, allow_cloud=False)
            except NoURLAvailableError:
                base = f"http://127.0.0.1:{self.hass.http.server_port}"
            url = base.rstrip("/") + url
        if not url.startswith(("http://", "https://")):
            return None, None
        session = async_get_clientsession(self.hass)
        async with asyncio.timeout(10):
            async with session.get(url) as response:
                response.raise_for_status()
                content_type = response.headers.get("Content-Type", "")
                # Bitmaps only: an SVG could carry script and would be served from our origin.
                if content_type.split(";")[0].strip().lower() not in ("image/jpeg", "image/png", "image/webp", "image/gif"):
                    return None, None
                content = await response.content.read(MAX_IMAGE_BYTES + 1)
        return (content, content_type) if len(content) <= MAX_IMAGE_BYTES else (None, None)

    # -- screens -----------------------------------------------------------

    @callback
    def client_connected(self, client_id: str, target: str, user: Any, info: dict[str, Any]) -> ScreenClient:
        user_agent = str(info.get("ua") or "")[:400]
        user_name = str(getattr(user, "name", "") or "")
        cast = "crkey" in user_agent.lower() or (user_name == CAST_USER_NAME and bool(getattr(user, "system_generated", False)))
        now = time.monotonic()
        client = ScreenClient(client_id, target, str(info.get("version") or "")[:40], user_agent, cast, user_name, now, now)
        viewport = info.get("viewport")
        if isinstance(viewport, list) and len(viewport) == 2:
            client.viewport = [int(viewport[0]), int(viewport[1])]
        client.device = _device_details(info)
        self.clients[client_id] = client
        self._touch(client)
        return client

    @callback
    def client_report(self, client_id: str, report: dict[str, Any]) -> bool:
        """A heartbeat from a screen. Returns False when the screen is unknown."""
        client = self.clients.get(client_id)
        if client is None:
            return False
        client.last_seen = time.monotonic()
        client.reports += 1
        if "visible" in report:
            client.visible = bool(report["visible"])
        if "track" in report:
            client.track = str(report["track"])[:200] if report["track"] else None
        for message in report.get("errors") or []:
            client.errors.append(str(message)[:300])
            _LOGGER.warning("Screen %s (%s) reported: %s", client.target, client.user_agent[:60], str(message)[:300])
        del client.errors[:-MAX_CLIENT_ERRORS]
        self._touch(client)
        return True

    @callback
    def client_gone(self, client_id: str) -> None:
        self.clients.pop(client_id, None)

    def _touch(self, client: ScreenClient) -> None:
        if not client.cast:
            return
        # A card on a zone's screen may name the zone or one of its players.
        for target, zone in self.zones.items():
            if client.target and client.target in (target, zone.player, zone.cast_player):
                self._screen_seen[target] = client.last_seen
                zone.screen_reported()

    def screen_silence(self, target: str | None) -> float | None:
        """Seconds since a Cast screen of this target last reported; None if it never did."""
        seen = self._screen_seen.get(target or "")
        return None if seen is None else time.monotonic() - seen

    def screen_version(self, target: str | None) -> str | None:
        versions = [client.version for client in self.clients.values() if client.cast and client.target == target]
        return versions[-1] if versions else None

    # -- diagnostics -------------------------------------------------------

    def info(self) -> dict[str, Any]:
        return {
            "version": VERSION,
            "settings": dict(self.settings),
            "lyrics": self.lyrics.info(),
            "translation": {"enabled": self.translation.enabled, **self.translation.info()},
            "artwork": self.artwork.info(),
            "trackers": {target: tracker.info() for target, tracker in self.trackers.items()},
            "screens": {client_id: client.info() for client_id, client in self.clients.items()},
        }
