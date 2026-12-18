"""Track identity and text matching.

Pure Python: this module must not import Home Assistant, so that it can be
tested on its own.
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

# Words that mark a bracket or a " - suffix" as a version note rather than part
# of the song title.
_VERSION_WORDS = (
    r"remaster(?:ed)?|re-?master(?:ed)?|live|version|edit|mix|remix|mono|stereo|deluxe|"
    r"bonus|explicit|clean|single|album|radio|acoustic|demo|anniversary|edition|"
    r"original|official|video|audio|lyrics?|instrumental|expanded|reissue|session|take"
)
_FEATURE_WORDS = r"feat\.?|ft\.?|featuring"
_BRACKET = re.compile(r"\s*[\(\[]([^\)\]]*)[\)\]]")
_NOTE = re.compile(rf"\b(?:{_VERSION_WORDS}|{_FEATURE_WORDS})\b|\b(?:19|20)\d\d\b", re.IGNORECASE)
_DASH_SUFFIX = re.compile(
    rf"\s+[-–—]\s+(?:(?:19|20)\d\d\s+)?(?:{_VERSION_WORDS})\b.*$|\s+[-–—]\s+.*\b(?:{_VERSION_WORDS})\s*$",
    re.IGNORECASE,
)
_FEATURE_TAIL = re.compile(rf"\s+(?:{_FEATURE_WORDS})\s+.*$", re.IGNORECASE)
_ARTIST_SPLIT = re.compile(rf"\s*(?:,|;|/|&|\s+x\s+|\s+(?:{_FEATURE_WORDS})\s+)\s*", re.IGNORECASE)
_TOPIC_SUFFIX = re.compile(r"\s+-\s+topic$", re.IGNORECASE)
# Music Assistant names a station "<provider>://radio/<id>", such as library://radio/15.
_RADIO_URI = re.compile(r"^[a-z][a-z0-9_+.-]*://radio/", re.IGNORECASE)
_RADIO_CONTENT_TYPES = frozenset({"radio", "channel"})


def normalize(value: str | None) -> str:
    """Case-fold and keep only letters and digits, separated by single spaces."""
    value = unicodedata.normalize("NFKC", value or "").casefold()
    return " ".join(re.findall(r"[^\W_]+", value, re.UNICODE))


def loose(value: str | None) -> str:
    """Like normalize, and also ignore accents (Beyoncé equals Beyonce)."""
    decomposed = unicodedata.normalize("NFKD", value or "")
    stripped = "".join(char for char in decomposed if unicodedata.category(char) != "Mn")
    return normalize(stripped)


def clean_title(title: str | None) -> str:
    """Remove version notes such as "(Remastered 2011)" or " - Live"."""
    text = (title or "").strip()
    previous = None
    while text and text != previous:
        previous = text
        text = _BRACKET.sub(lambda match: "" if _NOTE.search(match.group(1)) else match.group(0), text).strip()
        text = _DASH_SUFFIX.sub("", text).strip()
        text = _FEATURE_TAIL.sub("", text).strip()
    return text or (title or "").strip()


def title_variants(title: str | None) -> list[str]:
    """The title as given, followed by its cleaned form when that differs."""
    original = (title or "").strip()
    cleaned = clean_title(original)
    return [value for value in dict.fromkeys((original, cleaned)) if value]


def artist_names(artist: str | None) -> list[str]:
    """The full artist string first, then each individual performer."""
    full = _TOPIC_SUFFIX.sub("", (artist or "").strip())
    parts = [part.strip() for part in _ARTIST_SPLIT.split(full) if part.strip()]
    return [value for value in dict.fromkeys((full, *parts)) if value]


def _contains_words(haystack: str, needle: str) -> bool:
    return bool(needle) and f" {needle} " in f" {haystack} "


def artist_matches(ours: str | None, theirs: str | None) -> bool:
    """Whether a catalogue artist refers to one of the performers we have."""
    candidate = loose(theirs)
    if not candidate:
        return False
    names = [loose(name) for name in artist_names(ours)]
    if candidate in names:
        return True
    their_names = [loose(name) for name in artist_names(theirs)]
    if any(name and name in names for name in their_names):
        return True
    full = names[0] if names else ""
    # "Metallica" against "Metallica & San Francisco Symphony" and the reverse.
    return _contains_words(full, candidate) or _contains_words(candidate, full)


def title_matches(ours: str | None, theirs: str | None) -> bool:
    """Whether two titles name the same song, ignoring version notes."""
    mine = {loose(value) for value in title_variants(ours)}
    other = {loose(value) for value in title_variants(theirs)}
    mine.discard("")
    other.discard("")
    return bool(mine & other)


@dataclass(frozen=True, slots=True)
class TrackRef:
    """What we know about a track, independent of the player reporting it."""

    artist: str
    title: str
    album: str = ""
    duration: float = 0.0
    # Played by a radio station. Without an artist, the title is the station's name.
    radio: bool = False

    @property
    def station(self) -> bool:
        """A station that does not say which song it plays: nothing to look lyrics up for."""
        return self.radio and not self.artist.strip()

    @property
    def display_key(self) -> str:
        """Identity used by the screen: same song, whatever its duration."""
        if self.station:
            return f"radio|{loose(self.title)}"
        return f"{loose(self.artist)}|{loose(self.title)}"

    @property
    def key(self) -> str:
        """Identity used for lyrics: the duration selects the catalogue variant."""
        return f"{self.display_key}|{round(self.duration)}"

    def __bool__(self) -> bool:
        return bool(self.title.strip() and (self.artist.strip() or self.radio))


def _duration(attributes: dict) -> float:
    try:
        duration = float(attributes.get("media_duration") or 0)
    except (TypeError, ValueError):
        return 0.0
    if duration != duration or duration < 0:  # NaN or negative
        return 0.0
    return duration


def radio_signal(attributes: dict | None) -> bool:
    """Whether the player says outright that it plays a radio station."""
    attributes = attributes or {}
    content_id = str(attributes.get("media_content_id") or "")
    content_type = str(attributes.get("media_content_type") or "").strip().lower()
    return bool(_RADIO_URI.match(content_id)) or content_type in _RADIO_CONTENT_TYPES


def bare_title(attributes: dict | None) -> str:
    """A title with no performer and no length, the way most players show a station.

    Players also report that briefly between two songs, so only a title that
    stays like this is taken for a station.
    """
    attributes = attributes or {}
    title = str(attributes.get("media_title") or "").strip()
    artist = str(attributes.get("media_artist") or "").strip()
    return title if title and not artist and not _duration(attributes) else ""


def track_from_attributes(attributes: dict | None, assume_radio: bool = False) -> TrackRef | None:
    """Build a TrackRef from media_player attributes.

    A song needs a title and an artist. A radio station needs its name as the
    title, and either the player saying it is radio or ``assume_radio``.
    """
    attributes = attributes or {}
    title = str(attributes.get("media_title") or "").strip()
    artist = str(attributes.get("media_artist") or "").strip()
    if not title:
        return None
    radio = assume_radio or radio_signal(attributes)
    duration = _duration(attributes)
    if not artist:
        return TrackRef("", title, "", 0.0, radio=True) if radio and not duration else None
    return TrackRef(artist, title, str(attributes.get("media_album_name") or "").strip(), duration, radio=radio)
