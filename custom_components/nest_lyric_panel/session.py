"""One playback session per zone or player.

A zone has a player and, optionally, the Cast entity of the same speaker. The
session follows exactly one of them, chosen from their states alone: that
entity supplies the track and the position and receives every command. The
screen never decides this itself.

Pure Python: states are read through a ``get_state`` callable returning objects
with ``state`` and ``attributes``, so no Home Assistant import is needed.
"""
from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
from typing import Any

ACTIVE_STATES = ("playing", "buffering", "paused")
# Buffering counts as playing: a Cast session buffers at every track change.
PLAYING_STATES = ("playing", "buffering")
UNUSABLE_STATES = ("unavailable", "unknown")
# Music Assistant streaming through Cast: its own player knows the track and the queue.
MUSIC_ASSISTANT_APP = "music assistant"

FEATURE_PAUSE = 1
FEATURE_VOLUME_SET = 4
FEATURE_PREVIOUS = 16
FEATURE_NEXT = 32
FEATURE_VOLUME_STEP = 1024
FEATURE_PLAY = 16384

GetState = Callable[[str], Any]


def _own_cast_session(state: Any) -> bool:
    app = str((getattr(state, "attributes", None) or {}).get("app_name") or "").strip().lower()
    return app != MUSIC_ASSISTANT_APP


def _in(state: Any, states: tuple[str, ...]) -> bool:
    return state is not None and state.state in states


def _changed_at(state: Any) -> float:
    return _timestamp(getattr(state, "last_changed", None)) or 0.0


def choose_source(get_state: GetState, player: str | None, cast_player: str | None = None) -> str | None:
    """The entity a zone follows, or None when neither of its players has a session.

    The Cast entity wins while it plays, because it reports the exact position
    of what it plays. A paused Cast session gives way only to a player that
    started playing after the pause: a player that mirrors the speaker (Music
    Assistant does) pauses a moment later and must not take over for that
    moment. A Cast entity that only carries Music Assistant's stream is left out.
    """
    cast = get_state(cast_player) if cast_player else None
    if cast is not None and not _own_cast_session(cast):
        cast = None
    main = get_state(player) if player else None
    if _in(cast, PLAYING_STATES):
        return cast_player
    if _in(main, PLAYING_STATES) and not (_in(cast, ("paused",)) and _changed_at(main) <= _changed_at(cast)):
        return player
    if _in(cast, ("paused",)):
        return cast_player
    if _in(main, ACTIVE_STATES):
        return player
    return None


def _features(state: Any) -> int:
    try:
        return int((getattr(state, "attributes", None) or {}).get("supported_features") or 0)
    except (TypeError, ValueError):
        return 0


def capabilities(state: Any) -> dict[str, bool]:
    """What the buttons may do, from the player's supported features."""
    usable = state is not None and state.state not in UNUSABLE_STATES
    bits = _features(state) if usable else 0
    return {
        "play": bool(bits & FEATURE_PLAY),
        "pause": bool(bits & FEATURE_PAUSE),
        "previous": bool(bits & FEATURE_PREVIOUS),
        "next": bool(bits & FEATURE_NEXT),
        "volume_set": bool(bits & FEATURE_VOLUME_SET),
        "volume_step": bool(bits & FEATURE_VOLUME_STEP),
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


def session_payload(player: str, get_state: GetState, changed_at: float | None = None) -> dict[str, Any] | None:
    """The session part of a snapshot, or None when the player has no state."""
    state = get_state(player)
    if state is None or state.state in UNUSABLE_STATES:
        return None
    position, position_at = position_of(state, changed_at)
    level, muted = volume_of(state)
    duration = _number((state.attributes or {}).get("media_duration"))
    return {
        "player": player,
        "state": state.state,
        "position": position,
        "position_at": position_at,
        "duration": duration if duration and duration > 0 else None,
        "volume_level": level,
        "muted": muted,
        "can": capabilities(state),
    }
