"""Which of a zone's two players is followed, and what a snapshot contains."""
import datetime

from conftest import FEATURES_ALL, FakeStates

from custom_components.nest_lyric_panel.session import (
    capabilities,
    choose_source,
    position_of,
    session_payload,
    volume_of,
)

MA, CAST = "media_player.ma", "media_player.cast"


def track(title, artist="Band"):
    return {"media_title": title, "media_artist": artist}


def test_the_kitchen_case_a_youtube_cast_session_wins_over_the_mirroring_player():
    """Music Assistant mirrors what the speaker plays, a little late and in whole seconds."""
    states = FakeStates()
    states.set(CAST, "playing", app_name="YouTube Music", **track("Song"))
    states.set(MA, "playing", source="Unknown", **track("Network"))
    assert choose_source(states.get, MA, CAST) == CAST
    states.set(MA, "playing", source="Unknown", **track("Song"))
    assert choose_source(states.get, MA, CAST) == CAST, "titles play no part"
    states.set(CAST, "buffering", app_name="YouTube Music", **track("Song"))
    assert choose_source(states.get, MA, CAST) == CAST, "a track change buffers; the session stays"


def test_pause_keeps_the_cast_session_while_the_player_goes_idle():
    states = FakeStates()
    states.set(CAST, "paused", app_name="YouTube Music", **track("Song"))
    states.set(MA, "paused", **track("Song"))
    assert choose_source(states.get, MA, CAST) == CAST
    states.set(MA, "idle")
    assert choose_source(states.get, MA, CAST) == CAST
    states.set(CAST, "idle", app_name="YouTube Music")
    assert choose_source(states.get, MA, CAST) is None


def test_the_mirroring_player_pausing_a_moment_later_does_not_take_over():
    """Recorded at every pause in the kitchen: Cast pauses first, Music Assistant follows."""
    states = FakeStates()
    states.set(MA, "playing", source="Unknown", **track("Song"))
    states.set(CAST, "playing", app_name="YouTube Music", **track("Song"))
    states.set(CAST, "paused", app_name="YouTube Music", **track("Song"))
    states.set(MA, "playing", source="Unknown", media_position=126, **track("Song"))
    assert choose_source(states.get, MA, CAST) == CAST, "it was playing before the pause"
    states.set(MA, "paused", source="Unknown", **track("Song"))
    assert choose_source(states.get, MA, CAST) == CAST


def test_a_playing_player_wins_over_a_paused_cast_session():
    """YouTube was left paused, then Music Assistant started playing on the same speaker."""
    states = FakeStates()
    states.set(CAST, "paused", app_name="YouTube Music", **track("Old Song"))
    states.set(MA, "playing", source="Music Assistant Queue", **track("New Song"))
    assert choose_source(states.get, MA, CAST) == MA


def test_music_assistant_streaming_through_cast_is_followed_on_its_own_player():
    states = FakeStates()
    states.set(CAST, "playing", app_name="Music Assistant", **track("Song"))
    states.set(MA, "playing", **track("Song"))
    assert choose_source(states.get, MA, CAST) == MA
    states.set(MA, "idle")
    assert choose_source(states.get, MA, CAST) is None, "never the stream on the Cast entity"


def test_one_player_zones_and_missing_entities():
    states = FakeStates()
    states.set(MA, "playing", **track("Song"))
    assert choose_source(states.get, MA) == MA
    assert choose_source(states.get, MA, "media_player.gone") == MA
    states.set(MA, "off")
    assert choose_source(states.get, MA) is None
    assert choose_source(states.get, None) is None


def test_capabilities_follow_supported_features():
    states = FakeStates()
    states.set(CAST, "playing", supported_features=1 | 16384 | 1024)
    can = capabilities(states.get(CAST))
    assert can == {"play": True, "pause": True, "previous": False, "next": False, "volume_set": False, "volume_step": True}
    states.set(CAST, "unavailable", supported_features=FEATURES_ALL)
    assert not any(capabilities(states.get(CAST)).values())
    assert not any(capabilities(None).values())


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
    assert position_of(states.get(CAST), changed) == (0.0, changed - 30), "a small old position is the player's own start mark"
    states.set(CAST, "playing", media_position="soon")
    assert position_of(states.get(CAST)) == (None, None)
    states.set(CAST, "playing")
    assert position_of(states.get(CAST)) == (None, None)


def test_volume_is_clamped_and_unknown_values_stay_unknown():
    states = FakeStates()
    states.set(CAST, "playing", volume_level=1.4, is_volume_muted=True)
    assert volume_of(states.get(CAST)) == (1.0, True)
    states.set(CAST, "playing", volume_level=None, is_volume_muted=None)
    assert volume_of(states.get(CAST)) == (None, None)
    assert volume_of(None) == (None, None)


def test_snapshot_of_a_session_comes_from_one_entity():
    states = FakeStates()
    now = datetime.datetime(2026, 11, 30, 12, 0, 0, tzinfo=datetime.UTC)
    states.set(CAST, "playing", app_name="YouTube Music", media_position=12.5, media_position_updated_at=now, media_duration=200.4, supported_features=FEATURES_ALL, volume_level=0.9, is_volume_muted=False, **track("Song"))
    states.set(MA, "playing", media_position=11, volume_level=0.9, **track("Song"))
    assert session_payload(CAST, states.get) == {
        "player": CAST,
        "state": "playing",
        "position": 12.5,
        "position_at": now.timestamp(),
        "duration": 200.4,
        "volume_level": 0.9,
        "muted": False,
        "can": {"play": True, "pause": True, "previous": True, "next": True, "volume_set": True, "volume_step": False},
    }
    states.set(CAST, "unavailable")
    assert session_payload(CAST, states.get) is None
    assert session_payload("media_player.gone", states.get) is None
