"""One playback session per zone or player.

A session answers every "which player?" question in one place: where the track
and its position come from, and which entity receives transport, volume and
seek commands. The screen never decides this itself.

Pure Python: states are read through a ``get_state`` callable returning objects
with ``state`` and ``attributes``, so no Home Assistant import is needed.
"""
from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from .track import artist_matches, title_matches

ACTIVE_STATES = ("playing", "buffering", "paused")
UNUSABLE_STATES = ("unavailable", "unknown")

FEATURE_PAUSE = 1
FEATURE_SEEK = 2
FEATURE_VOLUME_SET = 4
FEATURE_PREVIOUS = 16
FEATURE_NEXT = 32
FEATURE_VOLUME_STEP = 1024
FEATURE_PLAY = 16384

GetState = Callable[[str], Any]


def _track_of(state: Any) -> tuple[Any, Any]:
    attributes = getattr(state, "attributes", None) or {}
    return attributes.get("media_title"), attributes.get("media_artist")


def _same_track(first: tuple[Any, Any], second: tuple[Any, Any]) -> bool:
    """Whether two players name the same song; they often format it differently."""
    if not all((*first, *second)):
        return False
    if first == second:
        return True
    return title_matches(str(first[0]), str(second[0])) and artist_matches(str(first[1]), str(second[1]))


class SourceSelector:
    """Choose the player whose track is the one actually being heard.

    Several players of one room can report "playing" at the same time (a stale
    queue, a Cast session and the amplifier itself). The hardware control
    player, when configured, is the truth about what is audible; the source is
    the playing session that reports the same track.
    """

    def __init__(self, control: str | None, hold_seconds: float = 8.0) -> None:
        self.control = control or None
        self.hold_seconds = hold_seconds
        self.last_source: str | None = None
        self.last_at: float = 0.0

    def _confirm(self, source: str, now: float) -> str:
        self.last_source, self.last_at = source, now
        return source

    def select(self, get_state: GetState, playing: Mapping[str, float], now: float) -> str | None:
        """Return the source entity, or None when nothing should be shown.

        ``playing`` maps each source that currently plays to the monotonic time
        it started.
        """
        control = self.control
        state = get_state(control) if control else None
        previous = get_state(self.last_source) if self.last_source else None
        if state is not None and state.state in ACTIVE_STATES:
            title, artist = _track_of(state)
            if title and artist:
                # Pause keeps the same session even if an unrelated stale queue
                # continues to report playing.
                if state.state == "paused" and previous is not None and previous.state == "paused" and _same_track(_track_of(previous), (title, artist)):
                    self.last_at = now
                    return self.last_source
                matches = [entity for entity in playing if (candidate := get_state(entity)) is not None and _same_track(_track_of(candidate), (title, artist))]
                if matches:
                    # The hardware player often has no usable position; prefer
                    # the matching Cast or Music Assistant session.
                    return self._confirm(max(matches, key=lambda entity: (entity != control, playing[entity])), now)
                # The session and the amplifier never pause or resume in the same
                # instant. While the session still names this track, it stays.
                if previous is not None and previous.state in ACTIVE_STATES and _same_track(_track_of(previous), (title, artist)):
                    self.last_at = now
                    return self.last_source
                # Never substitute a conflicting track from a stale queue: the
                # hardware player is the safer temporary source.
                return self._confirm(control, now)
        if control:
            if self.last_source and now - self.last_at < self.hold_seconds:
                return self.last_source
            return None
        source = max(playing, key=playing.get) if playing else None
        if previous is not None and previous.state == "paused":
            # Sources that were already playing before this session was chosen
            # may be stale. Only a source started afterwards takes over.
            started = playing.get(source, 0.0) if source else 0.0
            if not source or started <= self.last_at:
                return self.last_source
        if source:
            self._confirm(source, now)
        return source


@dataclass(frozen=True, slots=True)
class Roles:
    """The entities one session uses for each purpose."""

    source: str
    control: str
    volume: str
    seek: str


def resolve_roles(source: str, control_player: str | None, get_state: GetState) -> Roles:
    """Decide where commands go for a given source.

    The zone's control player takes transport and volume for YouTube sessions,
    whose own Cast entity does not drive the amplifier. It is chosen from the
    control player's state alone, so it does not flip while two players briefly
    disagree about the title during a track change.
    """
    control = source
    if control_player and control_player != source:
        app = str((getattr(get_state(source), "attributes", None) or {}).get("app_name") or "").lower()
        hardware = get_state(control_player)
        if "youtube" in app and hardware is not None and hardware.state in ACTIVE_STATES:
            control = control_player
    return Roles(source=source, control=control, volume=control, seek=source)


def _features(state: Any) -> int:
    try:
        return int((getattr(state, "attributes", None) or {}).get("supported_features") or 0)
    except (TypeError, ValueError):
        return 0


def capabilities(control_state: Any, seek_state: Any) -> dict[str, bool]:
    """What the buttons may do, from the players' supported features."""
    usable = control_state is not None and control_state.state not in UNUSABLE_STATES
    bits = _features(control_state) if usable else 0
    seek_usable = seek_state is not None and seek_state.state in ACTIVE_STATES
    return {
        "play": bool(bits & FEATURE_PLAY),
        "pause": bool(bits & FEATURE_PAUSE),
        "previous": bool(bits & FEATURE_PREVIOUS),
        "next": bool(bits & FEATURE_NEXT),
        "volume_set": bool(bits & FEATURE_VOLUME_SET),
        "volume_step": bool(bits & FEATURE_VOLUME_STEP),
        "seek": bool(seek_usable and _features(seek_state) & FEATURE_SEEK),
    }


def _number(value: Any) -> float | None:
    if value is None or value == "" or isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number == number and number not in (float("inf"), float("-inf")) else None


def _timestamp(value: Any) -> float | None:
    if isinstance(value, datetime):
        return value.timestamp()
    if isinstance(value, str) and value:
        try:
            return datetime.fromisoformat(value).timestamp()
        except ValueError:
            return None
    return None


def position_of(state: Any, changed_at: float | None = None) -> tuple[float | None, float | None]:
    """Position in seconds and the server time it was valid at.

    ``changed_at`` is the server time at which a new track was first seen on the
    same source. A large position that was reported before that moment belongs
    to the previous track; until the player reports again, the new track is
    assumed to have started when it appeared.
    """
    attributes = getattr(state, "attributes", None) or {}
    position = _number(attributes.get("media_position"))
    at = _timestamp(attributes.get("media_position_updated_at"))
    if position is None or position < 0:
        return None, None
    if changed_at is not None and at is not None and at < changed_at - 0.05 and position > 3:
        return 0.0, changed_at
    return position, at


def volume_of(state: Any) -> tuple[float | None, bool | None]:
    attributes = getattr(state, "attributes", None) or {}
    level = _number(attributes.get("volume_level"))
    muted = attributes.get("is_volume_muted")
    return (max(0.0, min(1.0, level)) if level is not None else None), (muted if isinstance(muted, bool) else None)


def session_payload(roles: Roles, get_state: GetState, changed_at: float | None = None) -> dict[str, Any] | None:
    """The session part of a snapshot, or None when the source has no state."""
    source = get_state(roles.source)
    if source is None or source.state in UNUSABLE_STATES:
        return None
    control = get_state(roles.control)
    position, position_at = position_of(source, changed_at)
    level, muted = volume_of(get_state(roles.volume))
    duration = _number((source.attributes or {}).get("media_duration"))
    return {
        "source": roles.source,
        "control": roles.control,
        "volume": roles.volume,
        "seek": roles.seek,
        # "state" drives the position clock, so it belongs to the source. The
        # play/pause button follows the player that receives the commands.
        "state": source.state,
        "control_state": control.state if control is not None and control.state in ACTIVE_STATES else source.state,
        "position": position,
        "position_at": position_at,
        "duration": duration if duration and duration > 0 else None,
        "volume_level": level,
        "muted": muted,
        "can": capabilities(control, get_state(roles.seek)),
    }
