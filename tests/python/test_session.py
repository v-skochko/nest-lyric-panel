"""Which player is the source, where commands go, and what a snapshot contains."""
import datetime

from conftest import FEATURES_ALL, FakeStates

from custom_components.nest_lyric_panel.session import (
    Roles,
    SourceSelector,
    capabilities,
    position_of,
    resolve_roles,
    session_payload,
    volume_of,
)

MA, CAST, WIIM = "media_player.ma", "media_player.cast", "media_player.wiim"


def track(title, artist="Band"):
    return {"media_title": title, "media_artist": artist}


def test_the_hardware_player_decides_between_a_stale_queue_and_the_real_session():
    """The kitchen case: Music Assistant, a Cast session and the amplifier all report "playing"."""
    states = FakeStates()
    states.set(MA, "playing", **track("Old Queue Song", "Other Band"))
    states.set(CAST, "playing", **track("Audible Song"))
    states.set(WIIM, "playing", **track("Audible Song"))
    selector = SourceSelector(WIIM)
    playing = {MA: 1.0, CAST: 2.0, WIIM: 3.0}
    assert selector.select(states.get, playing, 10) == CAST, "the session with a usable position, not the amplifier itself"
    assert selector.select(states.get, {MA: 1.0, WIIM: 3.0}, 11) == WIIM, "only the amplifier matches"
    states.set(WIIM, "playing", **track("Brand New Song"))
    assert selector.select(states.get, playing, 12) == WIIM, "never a conflicting track from another player"


def test_pause_keeps_the_session_even_while_a_stale_queue_plays():
    states = FakeStates()
    states.set(MA, "playing", **track("Old Queue Song"))
    states.set(CAST, "playing", **track("Audible Song"))
    states.set(WIIM, "playing", **track("Audible Song"))
    selector = SourceSelector(WIIM)
    assert selector.select(states.get, {MA: 1.0, CAST: 2.0}, 10) == CAST
    states.set(CAST, "paused", **track("Audible Song"))
    states.set(WIIM, "paused", **track("Audible Song"))
    assert selector.select(states.get, {MA: 1.0}, 500) == CAST


def test_without_hardware_metadata_the_last_session_is_held_briefly_then_dropped():
    states = FakeStates()
    states.set(CAST, "playing", **track("Audible Song"))
    states.set(WIIM, "playing", **track("Audible Song"))
    selector = SourceSelector(WIIM, hold_seconds=8)
    assert selector.select(states.get, {CAST: 1.0}, 10) == CAST
    states.set(WIIM, "idle")
    assert selector.select(states.get, {CAST: 1.0}, 15) == CAST, "a short gap between tracks"
    assert selector.select(states.get, {CAST: 1.0}, 19) is None
    states.set(WIIM, "playing")  # playing, but no title yet
    assert selector.select(states.get, {MA: 1.0}, 20) is None, "a stale queue is never the fallback"


def test_without_a_control_player_the_newest_source_wins_and_pause_keeps_it():
    states = FakeStates()
    states.set(MA, "playing", **track("Song One"))
    states.set(CAST, "playing", **track("Song Two"))
    selector = SourceSelector(None)
    assert selector.select(states.get, {MA: 1.0}, 2) == MA
    assert selector.select(states.get, {MA: 1.0, CAST: 5.0}, 6) == CAST
    states.set(CAST, "paused", **track("Song Two"))
    assert selector.select(states.get, {MA: 1.0}, 7) == CAST, "a source that was already playing does not take over on pause"
    assert selector.select(states.get, {}, 8) == CAST
    assert selector.select(states.get, {MA: 9.0}, 10) == MA, "a source started afterwards does"
    assert SourceSelector(None).select(states.get, {}, 1) is None


def test_roles_youtube_sessions_are_commanded_through_the_amplifier():
    states = FakeStates()
    states.set(CAST, "playing", app_name="YouTube Music", **track("Song"))
    states.set(WIIM, "playing", **track("A Different Title For A Moment"))
    assert resolve_roles(CAST, WIIM, states.get) == Roles(source=CAST, control=WIIM, volume=WIIM, seek=CAST), "titles need not agree"
    states.set(WIIM, "idle")
    assert resolve_roles(CAST, WIIM, states.get).control == CAST
    states.set(MA, "playing", **track("Song"))
    states.set(WIIM, "playing")
    assert resolve_roles(MA, WIIM, states.get) == Roles(MA, MA, MA, MA), "other sources command themselves"
    assert resolve_roles(WIIM, WIIM, states.get) == Roles(WIIM, WIIM, WIIM, WIIM)
    assert resolve_roles(CAST, None, states.get).control == CAST


def test_capabilities_follow_supported_features():
    states = FakeStates()
    states.set(CAST, "playing", supported_features=FEATURES_ALL)
    states.set(WIIM, "playing", supported_features=1 | 16384 | 1024)
    can = capabilities(states.get(WIIM), states.get(CAST))
    assert can == {"play": True, "pause": True, "previous": False, "next": False, "volume_set": False, "volume_step": True, "seek": True}
    states.set(CAST, "idle", supported_features=FEATURES_ALL)
    assert capabilities(states.get(WIIM), states.get(CAST))["seek"] is False, "nothing to seek in"
    states.set(WIIM, "unavailable", supported_features=FEATURES_ALL)
    assert not any(capabilities(states.get(WIIM), None).values())
    assert not any(capabilities(None, None).values())


def test_position_of_a_new_track_ignores_what_was_reported_for_the_previous_one():
    states = FakeStates()
    now = datetime.datetime(2026, 11, 30, 12, 0, 0, tzinfo=datetime.UTC)
    changed = now.timestamp()
    states.set(CAST, "playing", media_position=190.0, media_position_updated_at=now - datetime.timedelta(seconds=2))
    assert position_of(states.get(CAST), changed) == (0.0, changed), "190 s belongs to the previous track"
    assert position_of(states.get(CAST)) == (190.0, changed - 2)
    states.set(CAST, "playing", media_position=1.5, media_position_updated_at=now + datetime.timedelta(seconds=1))
    assert position_of(states.get(CAST), changed) == (1.5, changed + 1), "a report after the change is trusted"
    states.set(CAST, "playing", media_position=0, media_position_updated_at=(now - datetime.timedelta(seconds=30)).isoformat())
    assert position_of(states.get(CAST), changed) == (0.0, changed - 30), "a small old position is the amplifier's own start mark"
    states.set(CAST, "playing", media_position="soon")
    assert position_of(states.get(CAST)) == (None, None)
    states.set(CAST, "playing")
    assert position_of(states.get(CAST)) == (None, None)


def test_volume_is_clamped_and_unknown_values_stay_unknown():
    states = FakeStates()
    states.set(WIIM, "playing", volume_level=1.4, is_volume_muted=True)
    assert volume_of(states.get(WIIM)) == (1.0, True)
    states.set(WIIM, "playing", volume_level=None, is_volume_muted=None)
    assert volume_of(states.get(WIIM)) == (None, None)
    assert volume_of(None) == (None, None)


def test_snapshot_of_a_session():
    states = FakeStates()
    now = datetime.datetime(2026, 11, 30, 12, 0, 0, tzinfo=datetime.UTC)
    states.set(CAST, "playing", app_name="YouTube Music", media_position=12.5, media_position_updated_at=now, media_duration=200.4, supported_features=FEATURES_ALL, volume_level=0.9, **track("Song"))
    states.set(WIIM, "paused", supported_features=FEATURES_ALL, volume_level=0.24, is_volume_muted=False)
    roles = resolve_roles(CAST, WIIM, states.get)
    payload = session_payload(roles, states.get)
    assert payload == {
        "source": CAST,
        "control": WIIM,
        "volume": WIIM,
        "seek": CAST,
        "state": "playing",
        "control_state": "paused",
        "position": 12.5,
        "position_at": now.timestamp(),
        "duration": 200.4,
        "volume_level": 0.24,
        "muted": False,
        "can": {"play": True, "pause": True, "previous": True, "next": True, "volume_set": True, "volume_step": False, "seek": True},
    }
    states.set(CAST, "unavailable")
    assert session_payload(roles, states.get) is None
    assert session_payload(Roles("media_player.gone", WIIM, WIIM, "media_player.gone"), states.get) is None


def test_pause_and_resume_never_hand_the_session_to_the_amplifier():
    """The session pauses first and the amplifier a moment later (and the reverse on resume)."""
    states = FakeStates()
    states.set(MA, "playing", **track("Audible Song"))
    states.set(WIIM, "playing", **track("Audible Song"))
    selector = SourceSelector(WIIM)
    assert selector.select(states.get, {MA: 1.0}, 10) == MA
    states.set(MA, "paused", **track("Audible Song"))
    assert selector.select(states.get, {}, 11) == MA, "the amplifier has not paused yet"
    states.set(WIIM, "paused", **track("Audible Song"))
    assert selector.select(states.get, {}, 12) == MA
    states.set(WIIM, "playing", **track("Audible Song"))
    assert selector.select(states.get, {}, 13) == MA, "resume: the amplifier is first this time"
    states.set(MA, "playing", **track("Audible Song"))
    assert selector.select(states.get, {MA: 14.0}, 14) == MA


def test_players_that_format_the_same_song_differently_still_match():
    states = FakeStates()
    states.set(CAST, "playing", media_title="Blue Lake (Remastered 2011)", media_artist="First Band, Guest")
    states.set(WIIM, "playing", media_title="blue lake", media_artist="First Band")
    assert SourceSelector(WIIM).select(states.get, {CAST: 1.0}, 2) == CAST
