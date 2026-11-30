"""Lyrics lookup, parsing, language detection and the sync decision.

Pure Python apart from the injected ``fetch`` coroutine: nothing here imports
Home Assistant, so the whole module is unit-testable.
"""
from __future__ import annotations

import json
import re
import unicodedata
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from enum import IntEnum

from .track import TrackRef, artist_matches, artist_names, clean_title, title_matches

LRCLIB_GET = "https://lrclib.net/api/get"
LRCLIB_SEARCH = "https://lrclib.net/api/search"

Fetch = Callable[[str, dict[str, str | int]], Awaitable[str | None]]

_TIME_TAG = re.compile(r"\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]")
_WORD = re.compile(r"[^\W\d_]+(?:['’][^\W\d_]+)?", re.UNICODE)

# Small function-word lists. They only have to tell English apart from other
# languages that are written with (mostly) plain Latin letters.
_ENGLISH = frozenset(
    "the and you i to a of in it is me my that on for be with your we all so no this but "
    "don't i'm it's can't i'll you're love what are do not can when just like know was never "
    "will they her his she he there have got from out up if now one time down away been "
    "where come how them our their were would could let too say see go way feel".split()
)
_OTHER_LANGUAGES: dict[str, frozenset[str]] = {
    name: frozenset(word for word in words.split() if len(word) > 1 and word not in _ENGLISH)
    for name, words in {
        "de": "der das und ich du nicht ist ein eine zu mit auf für dich mich wir sie den dem von "
              "bin wie mein dein wenn noch nur auch sind hab habe mir dir kein immer nichts",
        "fr": "le les et je tu que qui est une un pas dans pour sur mon ton nous vous des ne ce "
              "mais avec comme moi toi elle il j'ai c'est suis tout plus",
        "es": "el los las que de en un una yo tú tu mi es por con para pero como más te se lo "
              "del al quiero eres estoy nada todo soy",
        "it": "il lo gli che di un una io tu non per con ma come più mi ti sono sei della nel "
              "questa tutto mio",
        "pt": "os que de um uma eu você não por com para mas como mais meu minha te se "
              "em tudo sou",
        "pl": "nie się że jest ja ty co jak tak ale już tylko mnie ciebie był jestem",
        "nl": "de het een en ik je niet van dat op te met voor zijn maar mijn jij wij naar ook",
        "sv": "och jag du det är inte en ett att som för med på den har vi min din när",
    }.items()
}


class LyricsMode(IntEnum):
    """Content mode of one track; kept for the debug badge and the docs."""

    NOT_FOUND = 0
    SYNCED_TRANSLATED = 1
    SYNCED_ORIGINAL = 2
    UNSYNCED_TRANSLATED = 3
    UNSYNCED_ORIGINAL = 4


@dataclass(slots=True)
class LyricsResult:
    """Outcome of one lookup, cached per track key."""

    status: str  # "found", "not_found" or "error"
    lines: list[dict] = field(default_factory=list)  # {"t": seconds, "x": text} or {"x": text}
    timed: bool = False
    duration: float = 0.0
    english: bool = False
    source: str = ""


def parse_lrc(text: str | None) -> list[dict]:
    """Parse LRC text into time-ordered lines; lines without a time tag are skipped."""
    lines: list[dict] = []
    for raw in (text or "").splitlines():
        tags = list(_TIME_TAG.finditer(raw))
        if not tags:
            continue
        content = _TIME_TAG.sub("", raw).strip()
        for tag in tags:
            fraction = float("0." + tag.group(3)) if tag.group(3) else 0.0
            lines.append({"t": round(int(tag.group(1)) * 60 + int(tag.group(2)) + fraction, 3), "x": content})
    lines.sort(key=lambda line: line["t"])
    return lines


def plain_lines(text: str | None) -> list[dict]:
    """Split unsynchronised lyrics into lines, keeping blank lines as verse breaks."""
    if not (text or "").strip():
        return []
    return [{"x": line.strip()} for line in text.replace("\r", "").split("\n")]


def is_english(text: str | None) -> bool:
    """Whether lyrics are English, tolerant of a few accented or foreign words.

    Two conditions: the text is written almost entirely in plain Latin letters,
    and English function words are both frequent and more frequent than those
    of the other Latin-script languages we know.
    """
    letters = [char for char in (text or "") if unicodedata.category(char).startswith("L")]
    if not letters:
        return False
    plain = sum(1 for char in letters if "a" <= char.lower() <= "z")
    if plain / len(letters) < 0.9:
        return False
    words = [word.replace("’", "'") for word in _WORD.findall((text or "").casefold())]
    if len(words) < 5:
        return False
    english = sum(1 for word in words if word in _ENGLISH)
    if english < 2 or english / len(words) < 0.1:
        return False
    other = max(sum(1 for word in words if word in vocabulary) for vocabulary in _OTHER_LANGUAGES.values())
    return english >= other * 1.5


def sync_decision(timed: bool, track_duration: float, lyrics_duration: float, tolerance: float) -> tuple[bool, dict | None]:
    """Decide whether timestamps can be trusted, and say why not."""
    if not timed:
        return False, {"code": "no_timestamps"}
    if not track_duration or not lyrics_duration or track_duration <= 0 or lyrics_duration <= 0:
        return False, {"code": "duration_unknown"}
    delta = abs(track_duration - lyrics_duration)
    if delta > tolerance:
        return False, {"code": "duration_mismatch", "delta": round(delta, 1)}
    return True, None


def lyrics_mode(status: str, english: bool, synced: bool, translation_enabled: bool) -> LyricsMode:
    """One consistent mode for a track."""
    if status != "found":
        return LyricsMode.NOT_FOUND
    if translation_enabled and english:
        return LyricsMode.SYNCED_TRANSLATED if synced else LyricsMode.UNSYNCED_TRANSLATED
    return LyricsMode.SYNCED_ORIGINAL if synced else LyricsMode.UNSYNCED_ORIGINAL


def _has_lyrics(item: dict) -> bool:
    return bool(item.get("syncedLyrics") or item.get("plainLyrics"))


def _rank(item: dict, duration: float, tolerance: float) -> tuple:
    value = item.get("duration")
    known = bool(duration) and isinstance(value, (int, float)) and value > 0
    difference = abs(float(value) - duration) if known else float("inf")
    return (difference > tolerance, not bool(item.get("syncedLyrics")), difference)


def best_match(results: list, track: TrackRef, tolerance: float) -> dict | None:
    """Pick the catalogue entry for this track, or None when nothing matches."""
    matching = [
        item
        for item in results
        if isinstance(item, dict)
        and _has_lyrics(item)
        and title_matches(track.title, item.get("trackName"))
        and artist_matches(track.artist, item.get("artistName"))
    ]
    return min(matching, key=lambda item: _rank(item, track.duration, tolerance)) if matching else None


async def lrclib_find(fetch: Fetch, track: TrackRef, tolerance: float = 2.0) -> dict | None:
    """Find a track on LRCLIB.

    The exact lookup comes first. The searches that follow relax the query step
    by step (cleaned title, primary artist, free text) so that remasters, live
    notes, "feat." tails and multi-artist credits still find their lyrics.
    """
    if track.album and track.duration:
        body = await fetch(
            LRCLIB_GET,
            {"artist_name": track.artist, "track_name": track.title, "album_name": track.album, "duration": round(track.duration)},
        )
        if body:
            item = json.loads(body)
            if isinstance(item, dict) and _has_lyrics(item):
                return item

    title = clean_title(track.title)
    names = artist_names(track.artist)
    primary = names[1] if len(names) > 1 else names[0]
    queries: list[dict[str, str | int]] = [{"artist_name": track.artist, "track_name": track.title}]
    if title != track.title or primary != track.artist:
        queries.append({"artist_name": primary, "track_name": title})
    queries.append({"q": f"{primary} {title}"})

    seen: set[str] = set()
    for query in queries:
        signature = json.dumps(query, sort_keys=True)
        if signature in seen:
            continue
        seen.add(signature)
        body = await fetch(LRCLIB_SEARCH, query)
        results = json.loads(body) if body else []
        if isinstance(results, list) and (found := best_match(results, track, tolerance)):
            return found
    return None


async def find_lyrics(fetch: Fetch, track: TrackRef, tolerance: float = 2.0) -> LyricsResult:
    """Look a track up and turn the catalogue entry into display lines."""
    item = await lrclib_find(fetch, track, tolerance)
    if not item:
        return LyricsResult("not_found")
    lines = parse_lrc(item.get("syncedLyrics"))
    timed = bool(lines)
    if not timed:
        lines = plain_lines(item.get("plainLyrics"))
    if not lines:
        return LyricsResult("not_found")
    try:
        duration = float(item.get("duration") or 0)
    except (TypeError, ValueError):
        duration = 0.0
    text = " ".join(line["x"] for line in lines)
    return LyricsResult("found", lines, timed, duration, is_english(text), "LRCLIB")
