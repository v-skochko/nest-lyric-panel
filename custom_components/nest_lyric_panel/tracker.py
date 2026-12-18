"""Follow one target (a Cast zone or a single player) and publish its snapshot.

A tracker owns everything a screen needs for that target: the session, the
settled track, its lyrics, translation and cover, and whatever can be prepared
for the next track. Screens subscribe and render; they decide nothing.
"""
from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Callable
from typing import TYPE_CHECKING, Any

from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.event import async_call_later, async_track_state_change_event

from .const import (
    ARTWORK_URL,
    ARTWORK_WAIT_SECONDS,
    DEFAULT_SYNC_TOLERANCE,
    DURATION_WAIT_SECONDS,
    NEXT_TRACK_REFRESH_SECONDS,
    STATION_SETTLE_SECONDS,
    SYNC_WAIT_SECONDS,
    TRACK_SETTLE_SECONDS,
    VERSION,
)
from .lyrics import LyricsResult, sync_decision
from .queue import NextTrack, async_next_track, provider_for
from .session import session_payload
from .track import TrackRef, bare_title, track_from_attributes
from .translation import PRIORITY_CURRENT, PRIORITY_NEXT

if TYPE_CHECKING:
    from .cast_manager import CastZone
    from .hub import PanelHub

_LOGGER = logging.getLogger(__name__)

_UNSET: Any = object()
# A bare title that may still turn out to be a station: the screen keeps what it shows.
_UNDECIDED: Any = object()
LYRICS_RETRY_SECONDS = (5, 30, 120)
# What a station that does not name its songs has instead of lyrics.
ON_AIR = LyricsResult("radio")
# A bare title counts as a station only while the player is in one of these states.
_STATION_STATES = ("playing", "paused", "buffering")

Send = Callable[[dict[str, Any]], None]


class SessionTracker:
    """Publish the state of one zone or one media player."""

    def __init__(self, hub: PanelHub, target: str, zone: CastZone | None = None) -> None:
        self.hub = hub
        self.hass: HomeAssistant = hub.hass
        self.target = target
        self.zone = zone
        self._subscribers: dict[Any, Send] = {}
        self._unsubs: list[Callable[[], None]] = []
        self._timers: dict[str, Callable[[], None]] = {}
        self._tasks: set[asyncio.Task] = set()
        self._started = False

        self._player: str | None = None
        self._identity: tuple[str, str] | None = None
        self._pending: Any = _UNSET
        self._pending_at = 0.0
        self._track: TrackRef | None = None
        self._content_id = ""
        self._changed_at: float | None = None
        self._bare: tuple[str, str, float] | None = None  # source, title, first seen

        self._lyrics_ref: TrackRef | None = None
        self._lyrics: LyricsResult | None = None
        self._lyrics_error = False
        self._lyrics_attempts = 0
        self._track_at = 0.0
        self._lyrics_sent: Any = None
        self._translation_key: str | None = None

        self._art: dict[str, Any] = {"state": "none", "url": None}
        self._art_picture: str | None = None
        self._art_loading: str | None = None
        self._art_previous: tuple[str | None, str] = (None, "")
        self._art_stale: str | None = None
        self._art_wait_until = 0.0
        self._art_locked = False

        self._next: NextTrack | None = None
        self._next_art_url: str | None = None
        self._prepared_for: str | None = None
        self._retained: set[str] = set()
        self._last_state: Any = None

    # -- lifecycle ---------------------------------------------------------

    @property
    def subscriber_count(self) -> int:
        return len(self._subscribers)

    @callback
    def start(self) -> None:
        if self._started:
            return
        self._started = True
        if self.zone is not None:
            self.zone.listeners.add(self.refresh)
            self._unsubs.append(lambda: self.zone.listeners.discard(self.refresh))
        else:
            self._unsubs.append(async_track_state_change_event(self.hass, [self.target], self._state_changed))
        self.refresh()

    @callback
    def stop(self) -> None:
        self._started = False
        for unsubscribe in self._unsubs:
            unsubscribe()
        self._unsubs.clear()
        for cancel in self._timers.values():
            cancel()
        self._timers.clear()
        for task in tuple(self._tasks):
            task.cancel()
        self._tasks.clear()
        for key in tuple(self._retained):
            self.hub.release_translation(key, self)
        self._retained.clear()
        self._subscribers.clear()

    @callback
    def _state_changed(self, _event: Any) -> None:
        self.refresh()

    def _later(self, name: str, delay: float, action: Callable[[], None]) -> None:
        self._cancel(name)

        @callback
        def fire(_now: Any) -> None:
            self._timers.pop(name, None)
            action()

        self._timers[name] = async_call_later(self.hass, delay, fire)

    def _cancel(self, name: str) -> None:
        if cancel := self._timers.pop(name, None):
            cancel()

    def _spawn(self, coroutine: Any, name: str) -> None:
        task = self.hass.async_create_background_task(coroutine, f"nest_lyric_panel {name} {self.target}")
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    # -- subscribers -------------------------------------------------------

    @callback
    def subscribe(self, token: Any, send: Send) -> Callable[[], None]:
        """Add a screen; it immediately receives lyrics and then the state."""
        self._subscribers[token] = send
        if self._track is not None:
            send(self._lyrics_message())
        send(self._state_message())

        @callback
        def unsubscribe() -> None:
            self.unsubscribe(token)

        return unsubscribe

    @callback
    def unsubscribe(self, token: Any) -> None:
        if self._subscribers.pop(token, None) is not None:
            self.hub.subscriber_left(self)

    def _broadcast(self, message: dict[str, Any]) -> None:
        for send in tuple(self._subscribers.values()):
            try:
                send(message)
            except Exception:  # noqa: BLE001 - one broken connection must not affect the others
                _LOGGER.debug("Could not send to a subscriber of %s", self.target, exc_info=True)

    # -- state -------------------------------------------------------------

    def _source(self) -> str | None:
        if self.zone is not None:
            return self.zone.source
        return self.target if self.hass.states.get(self.target) is not None else None

    @callback
    def refresh(self) -> None:
        """Re-read the players. Cheap; called on every relevant state change."""
        if not self._started:
            return
        source = self._source()
        self._player = source
        state = self.hass.states.get(source) if source else None
        track = self._read_track(source, state)
        if track is _UNDECIDED:
            self._cancel("settle")
            self._pending = _UNSET
            return
        identity = (source, track.display_key) if source and track else None

        if identity != self._identity:
            if self._pending is _UNSET or self._pending != identity:
                self._pending = identity
                self._pending_at = time.time()
                if self._identity is None and self._track is None:
                    # Nothing on screen yet: there is no half-updated state to wait out.
                    self._commit_track()
                else:
                    self._later("settle", TRACK_SETTLE_SECONDS, self._commit_track)
            # Hold the snapshot while a change settles, so that the old track is
            # never shown with the new track's position.
            if self._pending is not _UNSET:
                return
        elif self._pending is not _UNSET:
            # The players went back to the committed track before the change settled.
            self._pending = _UNSET
            self._cancel("settle")

        if track is not None and self._track is not None and track != self._track:
            self._track = track
            self._track_details_changed()
        if self._track is not None:
            self._update_artwork()
        self._push_state()

    def _read_track(self, source: str | None, state: Any) -> Any:
        """The track or station a player reports: a TrackRef, None or _UNDECIDED.

        A player that does not say it plays radio still gets its station shown,
        once a title without a performer or a length has stayed long enough.
        Until then the answer is _UNDECIDED, so that a song is not replaced by an
        empty screen for the moment between two songs.
        """
        track = track_from_attributes(state.attributes) if state is not None else None
        title = bare_title(state.attributes) if track is None and source and state is not None and state.state in _STATION_STATES else ""
        if not title:
            self._bare = None
            self._cancel("station")
            return track
        now = time.monotonic()
        if self._bare is None or self._bare[:2] != (source, title):
            self._bare = (source, title, now)
        waited = now - self._bare[2]
        if waited >= STATION_SETTLE_SECONDS:
            return track_from_attributes(state.attributes, assume_radio=True)
        if "station" not in self._timers:
            self._later("station", STATION_SETTLE_SECONDS - waited + 0.05, self.refresh)
        return _UNDECIDED

    @callback
    def _commit_track(self) -> None:
        """Adopt the track the players have settled on."""
        self._cancel("settle")
        self._pending = _UNSET
        source = self._source()
        state = self.hass.states.get(source) if source else None
        track = self._read_track(source, state)
        if track is _UNDECIDED:
            return  # refresh() commits once the bare title is decided
        identity = (source, track.display_key) if source and track else None
        previous_identity, previous_track = self._identity, self._track
        if identity == previous_identity:
            self.refresh()
            return

        same_source = bool(previous_identity and identity and previous_identity[0] == identity[0])
        self._identity = identity
        self._track = track
        self._content_id = str((state.attributes.get("media_content_id") if state is not None else "") or "")
        # Only a change on the same source can leave a stale position behind.
        self._changed_at = (self._pending_at or time.time()) if same_source and previous_track is not None else None
        self._player = source

        self._cancel("lyrics_retry")
        self._cancel("duration")
        self._cancel("artwork")
        self._cancel("sync_wait")
        self._track_at = time.monotonic()
        self._lyrics_attempts = 0
        self._lyrics_sent = None
        if track is None:
            self._translation_key = None
            self._lyrics_ref, self._lyrics, self._lyrics_error = None, None, False
            self._art = {"state": "none", "url": None}
            self._art_picture = None
            self._retain_translations()
            self._push_state()
            return

        picture = state.attributes.get("entity_picture") if state is not None else None
        previous_picture, previous_album = self._art_previous
        # Only two known, different albums prove that an unchanged picture is
        # stale; a station logo or a playlist image legitimately stays.
        other_album = bool(track.album and previous_album and track.album != previous_album)
        if same_source and picture and picture == previous_picture and other_album:
            # The source still shows the previous cover. Give it a moment to
            # catch up rather than publishing a cover for the wrong track.
            self._art_stale = picture
            self._art_wait_until = time.monotonic() + ARTWORK_WAIT_SECONDS
        else:
            self._art_stale = None
        self._art = {"state": "pending", "url": None}
        self._art_picture = None
        self._art_locked = False

        self._start_lyrics(self._lookup_ref(track))
        self._update_artwork()
        self._push_lyrics()
        self._push_state()
        self._later("next", 1.0, self._refresh_next)

    def _lookup_ref(self, track: TrackRef) -> TrackRef:
        """Use the prepared reference when this is the track announced as next."""
        prepared = self._next
        if prepared and (
            (prepared.content_id and prepared.content_id == self._content_id)
            or prepared.track.display_key == track.display_key
        ):
            return prepared.track
        return track

    @callback
    def _track_details_changed(self) -> None:
        """Duration or album arrived (or changed) for the track already on screen."""
        track = self._track
        if track is None or self._lyrics_ref is None:
            return
        prepared = self._next
        using_prepared = prepared is not None and self._lyrics_ref is prepared.track
        if not using_prepared and track.key != self._lyrics_ref.key:
            # A different duration can select a different catalogue variant.
            self._cancel("duration")
            self._start_lyrics(track, keep_current=True)
        self._push_lyrics()

    @callback
    def settings_touched(self) -> None:
        """A setting that only affects display (the sync offset) changed."""
        self._last_state = None
        self._push_state()

    # -- lyrics ------------------------------------------------------------

    def _settings(self) -> dict[str, Any]:
        return self.hub.settings

    @callback
    def _start_lyrics(self, ref: TrackRef, keep_current: bool = False) -> None:
        if ref.station:
            # A station that does not name its songs: there is nothing to look up.
            self._lyrics_ref, self._lyrics, self._lyrics_error = None, ON_AIR, False
            self._translation_key = None
            self._retain_translations()
            return
        self._lyrics_ref = ref
        cached = self.hub.lyrics.peek(ref)
        if cached is not None:
            self._lyrics, self._lyrics_error = cached, False
            self._after_lyrics()
            return
        if not keep_current:
            self._lyrics, self._lyrics_error = None, False
            self._translation_key = None
        if not ref.duration and not self._lyrics_attempts:
            # A lookup with the duration finds the right variant. Wait briefly for it.
            self._later("duration", DURATION_WAIT_SECONDS, lambda: self._fetch_lyrics(ref))
            return
        self._fetch_lyrics(ref)

    @callback
    def _fetch_lyrics(self, ref: TrackRef) -> None:
        self._cancel("duration")
        if self._lyrics_ref is not ref:
            return
        self._spawn(self._load_lyrics(ref), "lyrics")

    async def _load_lyrics(self, ref: TrackRef) -> None:
        result = await self.hub.lyrics.get(ref)
        if self._lyrics_ref is not ref:
            return
        if result.status == "error":
            self._lyrics_error = True
            delay = LYRICS_RETRY_SECONDS[min(self._lyrics_attempts, len(LYRICS_RETRY_SECONDS) - 1)]
            self._lyrics_attempts += 1
            self._later("lyrics_retry", delay, lambda: self._fetch_lyrics(ref))
        else:
            self._lyrics, self._lyrics_error = result, False
            self._after_lyrics()
        self._push_lyrics()

    @callback
    def _after_lyrics(self) -> None:
        self._retain_translations()
        ref, result = self._lyrics_ref, self._lyrics
        if ref is None or result is None or not self._translatable(result):
            self._translation_key = None
            self._retain_translations()
            return
        self.hub.translation.request(ref.key, [line["x"] for line in result.lines], PRIORITY_CURRENT, self._line_index)
        self._translation_key = ref.key
        self._retain_translations()

    def _translatable(self, result: LyricsResult) -> bool:
        return result.status == "found" and result.english and self.hub.translation.enabled

    def _retain_translations(self) -> None:
        wanted: set[str] = set()
        if self._lyrics_ref is not None:
            wanted.add(self._lyrics_ref.key)
        if self._translation_key is not None:
            wanted.add(self._translation_key)
        if self._next is not None:
            wanted.add(self._next.track.key)
        for key in self._retained - wanted:
            self.hub.release_translation(key, self)
        for key in wanted - self._retained:
            self.hub.retain_translation(key, self)
        self._retained = wanted

    def _position_now(self) -> float | None:
        payload = session_payload(self._player, self.hass.states.get, self._changed_at) if self._player else None
        if not payload or payload["position"] is None:
            return None
        position = payload["position"]
        if payload["state"] == "playing" and payload["position_at"] is not None:
            position += max(0.0, time.time() - payload["position_at"])
        return position

    def _line_index(self) -> int:
        """Index of the line being sung, so that translation starts there."""
        result = self._lyrics
        position = self._position_now()
        if result is None or not result.timed or position is None:
            return 0
        index = 0
        for number, line in enumerate(result.lines):
            if line["t"] <= position:
                index = number
            else:
                break
        return index

    def _lyrics_message(self) -> dict[str, Any]:
        track, ref, result = self._track, self._lyrics_ref, self._lyrics
        message: dict[str, Any] = {"type": "lyrics", "key": track.display_key if track else None}
        if result is None:
            message["status"] = "error" if self._lyrics_error else "searching"
            return message
        message["status"] = result.status
        if result.status != "found":
            return message
        if self._sync_wait() > 0:
            # Timed lyrics, but the player has not said how long the track is. Showing
            # them as plain text now and synchronised a moment later would flicker.
            message["status"] = "searching"
            return message
        tolerance = float(self._settings().get("sync_tolerance", DEFAULT_SYNC_TOLERANCE))
        synced, note = sync_decision(result.timed, self._known_duration(), result.duration, tolerance)
        message["synced"] = synced
        message["note"] = note
        message["source"] = result.source
        # Plain lyrics turn their pages in the pace of the song; a stream does not say how long it is.
        message["duration"] = self._known_duration() or result.duration
        message["lines"] = [({"t": line["t"], "x": line["x"]} if synced else {"x": line["x"]}) for line in result.lines]
        key = self._translation_key
        if key is not None and self._translatable(result):
            state = self.hub.translation.state(key)
            message["translation"] = {
                "state": state if state != "off" else "pending",
                "lines": [[index, text] for index, text in sorted(self.hub.translation.translated(key).items())],
            }
        else:
            message["translation"] = {"state": "off", "lines": []}
        return message

    def _known_duration(self) -> float:
        """Length of the track: from the player, or from the queue that announced it in advance."""
        track, ref = self._track, self._lyrics_ref
        return (track.duration if track else 0.0) or (ref.duration if ref else 0.0)

    def _sync_wait(self) -> float:
        """Seconds left to wait for the duration that timed lyrics need; 0 when there is nothing to wait for."""
        track, result = self._track, self._lyrics
        if track is None or result is None or result.status != "found" or not result.timed or self._known_duration() or not result.duration:
            return 0.0
        return max(0.0, SYNC_WAIT_SECONDS - (time.monotonic() - self._track_at))

    @callback
    def _push_lyrics(self) -> None:
        if self._track is None:
            return
        waiting = self._sync_wait()
        if waiting > 0:
            self._later("sync_wait", waiting + 0.05, self._push_lyrics)
        message = self._lyrics_message()
        if message == self._lyrics_sent:
            return
        self._lyrics_sent = message
        self._broadcast(message)

    @callback
    def translation_progress(self, key: str, indexes: list[int], state: str) -> None:
        """Called by the hub when lines of a track were translated."""
        ref, track = self._lyrics_ref, self._track
        if ref is None or track is None or key != self._translation_key or self._lyrics is None:
            return
        known = self.hub.translation.translated(key)
        self._broadcast(
            {
                "type": "translation",
                "key": track.display_key,
                "state": state,
                "lines": [[index, known[index]] for index in indexes if index in known],
            }
        )
        # Late subscribers and later comparisons need the full, current message.
        self._lyrics_sent = self._lyrics_message()

    @callback
    def settings_changed(self) -> None:
        """Shared settings changed: look the current track up again."""
        self._last_state = None
        if self._track is not None:
            self._lyrics_attempts = 0
            self._start_lyrics(self._lookup_ref(self._track))
            self._push_lyrics()
        self._push_state()
        self._later("next", 1.0, self._refresh_next)

    # -- artwork -----------------------------------------------------------

    def _art_ready(self, art_id: str) -> None:
        self._art = {"state": "ready", "url": ARTWORK_URL.format(art_id=art_id)}

    @callback
    def _update_artwork(self) -> None:
        track, entity = self._track, self._player
        if track is None or entity is None:
            return
        state = self.hass.states.get(entity)
        picture = state.attributes.get("entity_picture") if state is not None else None
        if picture:
            self._art_previous = (picture, track.album)
        if self._art_locked:
            return

        if self._art_picture is None:
            # First look after a track change: a cover prepared in advance (or
            # kept from an earlier play) belongs to this track for certain.
            prepared = self.hub.artwork.linked(f"track:{track.display_key}")
            if prepared is not None:
                self._art_ready(prepared.art_id)
                self._art_picture = picture or ""
                self._art_stale = None
                self._art_locked = True
                return
        if not picture:
            self._art = {"state": "none", "url": None}
            self._art_picture = ""
            return
        if picture == self._art_picture:
            return

        if self._art_stale is not None:
            if picture == self._art_stale:
                remaining = self._art_wait_until - time.monotonic()
                if remaining > 0:
                    self._art = {"state": "pending", "url": None}
                    self._later("artwork", remaining + 0.05, self.refresh)
                    return
                # Still the old picture after the wait: showing no cover is
                # better than showing the cover of another album.
                self._art_stale = None
                self._art = {"state": "none", "url": None}
                self._art_picture = picture
                return
            self._art_stale = None
            self._cancel("artwork")

        known = self.hub.artwork.linked(f"picture:{picture}")
        if known is not None:
            self._art_ready(known.art_id)
            self._art_picture = picture
            self.hub.artwork.link(f"track:{track.display_key}", known)
            return
        if self._art_loading == picture:
            return
        self._art_loading = picture
        if self._art["state"] != "ready":
            self._art = {"state": "pending", "url": None}
        self._spawn(self._load_artwork(entity, picture, track.display_key), "artwork")

    async def _load_artwork(self, entity_id: str, picture: str, display_key: str) -> None:
        artwork = await self.hub.async_fetch_entity_artwork(entity_id, picture)
        if self._art_loading == picture:
            self._art_loading = None
        if self._track is None or self._track.display_key != display_key:
            # The track changed while the image was loading. The image still
            # belongs to this picture, and the new track may be waiting for it.
            if artwork is not None:
                self.hub.artwork.link(f"picture:{picture}", artwork)
            if self._track is not None:
                self._update_artwork()
                self._push_state()
            return
        if artwork is None:
            self._art = {"state": "none", "url": None}
            self._art_picture = picture
        else:
            self.hub.artwork.link(f"picture:{picture}", artwork)
            self.hub.artwork.link(f"track:{display_key}", artwork)
            self._art_ready(artwork.art_id)
            self._art_picture = picture
        self._push_state()

    # -- next track --------------------------------------------------------

    @callback
    def _refresh_next(self) -> None:
        self._cancel("next")
        player = self._player
        if player is None or self._track is None or provider_for(self.hass, player) is None:
            if self._next is not None:
                self._next, self._next_art_url, self._prepared_for = None, None, None
                self._retain_translations()
                self._push_state()
            return
        self._spawn(self._load_next(player), "next")
        self._later("next", NEXT_TRACK_REFRESH_SECONDS, self._refresh_next)

    async def _load_next(self, source: str) -> None:
        upcoming = await async_next_track(self.hass, source)
        if self._player != source:
            return
        if upcoming is not None and self._track is not None and upcoming.track.display_key == self._track.display_key:
            upcoming = None  # the queue has not advanced yet (or repeats one track)
        previous = self._next
        if upcoming == previous:
            return
        self._next = upcoming
        self._next_art_url = None
        self._retain_translations()
        self._push_state()
        if upcoming is not None and self._prepared_for != upcoming.track.key:
            self._prepared_for = upcoming.track.key
            await self._prepare(upcoming)

    async def _prepare(self, upcoming: NextTrack) -> None:
        """Get lyrics, translation and cover of the next track ready in advance."""
        ref = upcoming.track
        artwork_task = self.hass.async_create_background_task(
            self.hub.async_fetch_url_artwork(upcoming.image_url), f"nest_lyric_panel next artwork {self.target}"
        ) if upcoming.image_url else None
        result = await self.hub.lyrics.get(ref)
        if self._next is upcoming and self._translatable(result):
            self.hub.translation.request(ref.key, [line["x"] for line in result.lines], PRIORITY_NEXT)
        if artwork_task is not None:
            artwork = await artwork_task
            if artwork is not None:
                self.hub.artwork.link(f"track:{ref.display_key}", artwork)
                if self._next is upcoming:
                    self._next_art_url = ARTWORK_URL.format(art_id=artwork.art_id)
                    self._push_state()

    # -- messages ----------------------------------------------------------

    def _state_message(self) -> dict[str, Any]:
        track, player = self._track, self._player
        settings = self._settings()
        upcoming = self._next
        return {
            "type": "state",
            "version": VERSION,
            "now": time.time(),
            "session": session_payload(player, self.hass.states.get, self._changed_at) if player else None,
            "track": {
                "key": track.display_key,
                "title": track.title,
                "artist": track.artist,
                "album": track.album,
                "radio": track.radio,
                "artwork": dict(self._art),
            }
            if track
            else None,
            "next": {
                "key": upcoming.track.display_key,
                "title": upcoming.track.title,
                "artist": upcoming.track.artist,
                "artwork_url": self._next_art_url,
            }
            if upcoming
            else None,
            "settings": {
                "sync_offset": settings.get("sync_offset"),
                "translation": self.hub.translation.enabled,
            },
            "weather": self.hub.weather.payload(),
        }

    @callback
    def weather_changed(self) -> None:
        self._push_state()

    @callback
    def _push_state(self) -> None:
        message = self._state_message()
        comparable = {key: value for key, value in message.items() if key != "now"}
        if comparable == self._last_state:
            return
        self._last_state = comparable
        self._broadcast(message)

    def info(self) -> dict[str, Any]:
        """Diagnostics."""
        message = self._state_message()
        lyrics = self._lyrics
        return {
            "target": self.target,
            "zone": self.zone.config.get("name") if self.zone is not None else None,
            "subscribers": len(self._subscribers),
            "state": message,
            "lyrics": {
                "status": lyrics.status if lyrics else ("error" if self._lyrics_error else "searching"),
                "lines": len(lyrics.lines) if lyrics else 0,
                "timed": lyrics.timed if lyrics else None,
                "english": lyrics.english if lyrics else None,
                "duration": lyrics.duration if lyrics else None,
            }
            if self._track
            else None,
        }
