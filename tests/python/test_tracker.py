"""The session tracker on a real Home Assistant core: what a screen is told, and when."""
import datetime

from conftest import player_attributes, settle

from homeassistant.util import dt as dt_util

from custom_components.nest_lyric_panel.lyrics import LyricsResult

PLAYER = "media_player.single"

# Invented placeholder lines; never text of real songs.
TEXT = ["this is the first line of the test", "and you will see that it is plain english", "", "we can read all of it"]


def timed(duration=200.0, english=True):
    return LyricsResult("found", [{"t": 1.0 + 4 * index, "x": text} for index, text in enumerate(TEXT)], True, duration, english, "LRCLIB")


def plain(duration=200.0):
    return LyricsResult("found", [{"x": text} for text in TEXT], False, duration, True, "LRCLIB")


def play(hass, title, artist="First Band", state="playing", entity=PLAYER, **options):
    hass.states.async_set(entity, state, player_attributes(title, artist, **options))


class Screen:
    """A subscribed card that remembers every message."""

    def __init__(self, tracker):
        self.messages = []
        self.unsubscribe = tracker.subscribe(object(), self.messages.append)

    def of(self, kind):
        return [message for message in self.messages if message["type"] == kind]

    @property
    def state(self):
        return self.of("state")[-1]

    @property
    def lyrics(self):
        return self.of("lyrics")[-1]

    def clear(self):
        self.messages.clear()


async def test_a_new_screen_gets_lyrics_first_and_then_the_whole_state(hass, hub):
    hub.fake.catalogue["first band|blue lake"] = timed()
    play(hass, "Blue Lake", album="Album", position=3, picture="/pic/a")
    screen = Screen(hub.tracker_for(PLAYER))
    assert [message["type"] for message in screen.messages] == ["lyrics", "state"]
    assert screen.lyrics["status"] == "searching"
    await settle()

    state = screen.state
    assert state["version"] and abs(state["now"] - dt_util.utcnow().timestamp()) < 2
    assert state["track"] == {"key": "first band|blue lake", "title": "Blue Lake", "artist": "First Band", "album": "Album", "radio": False, "artwork": state["track"]["artwork"]}
    assert state["track"]["artwork"]["state"] == "ready" and state["track"]["artwork"]["url"].startswith("/api/nest_lyric_panel/artwork/")
    assert state["session"]["player"] == PLAYER
    assert (state["session"]["position"], state["session"]["duration"], state["session"]["volume_level"]) == (3, 200, 0.24)
    assert state["settings"] == {"sync_offset": None, "translation": True}
    assert state["weather"] is None

    lyrics = screen.lyrics
    assert (lyrics["key"], lyrics["status"], lyrics["synced"], lyrics["note"]) == ("first band|blue lake", "found", True, None)
    assert lyrics["duration"] == 200, "plain lyrics turn their pages in the pace of the song"
    assert lyrics["lines"][0] == {"t": 1.0, "x": TEXT[0]}
    assert lyrics["translation"]["state"] in ("pending", "ready")
    translated = {}
    for message in [lyrics, *screen.of("translation")]:
        translated.update(dict((message.get("translation") or message)["lines"]))
    assert translated == {0: f"uk:{TEXT[0]}", 1: f"uk:{TEXT[1]}", 3: f"uk:{TEXT[3]}"}
    assert screen.of("translation")[-1]["state"] == "ready"

    late = Screen(hub.tracker_for(PLAYER))
    assert late.lyrics["translation"] == {"state": "ready", "lines": [[0, f"uk:{TEXT[0]}"], [1, f"uk:{TEXT[1]}"], [3, f"uk:{TEXT[3]}"]]}, "a screen that joins later gets everything at once"


async def test_a_track_change_is_published_whole_with_a_fresh_position_and_no_old_cover(hass, hub):
    hub.fake.catalogue["first band|blue lake"] = timed()
    hub.fake.catalogue["first band|green hill"] = timed(180.0)
    play(hass, "Blue Lake", album="Album One", position=3, picture="/pic/a")
    screen = Screen(hub.tracker_for(PLAYER))
    await settle()
    screen.clear()

    # The player announces the new title while position and picture still belong to the old track.
    stale = dt_util.utcnow() - datetime.timedelta(seconds=2)
    play(hass, "Green Hill", album="Album Two", duration=180, position=190, picture="/pic/a", updated=stale)
    assert screen.messages == [], "nothing is sent while the change settles"
    await settle(0.12)

    state = screen.state
    assert state["track"]["title"] == "Green Hill"
    assert state["track"]["artwork"] == {"state": "pending", "url": None}, "the previous cover is not published for the new track"
    assert state["session"]["position"] == 0.0 and abs(state["now"] - state["session"]["position_at"]) < 1, "190 s was the previous track"
    assert not any(message["track"]["title"] == "Blue Lake" for message in screen.of("state"))
    assert screen.lyrics["key"] == "first band|green hill"

    play(hass, "Green Hill", album="Album Two", duration=180, position=4, picture="/pic/b")
    await settle()
    assert screen.state["track"]["artwork"]["state"] == "ready"
    assert screen.state["session"]["position"] == 4
    assert hub.fake.pictures[-1] == (PLAYER, "/pic/b")


async def test_a_cover_that_never_changes_becomes_no_cover_rather_than_the_wrong_one(hass, hub):
    play(hass, "Blue Lake", album="Album One", picture="/pic/a")
    screen = Screen(hub.tracker_for(PLAYER))
    await settle()
    first_url = screen.state["track"]["artwork"]["url"]
    play(hass, "Green Hill", album="Album Two", picture="/pic/a")
    await settle(0.5)
    assert screen.state["track"]["artwork"] == {"state": "none", "url": None}
    assert first_url not in [message["track"]["artwork"]["url"] for message in screen.of("state") if message["track"]["title"] == "Green Hill"]

    # Two tracks of one album legitimately share the picture.
    play(hass, "Blue Lake", album="Album One", picture="/pic/a")
    await settle()
    play(hass, "Second Song", album="Album One", picture="/pic/a")
    await settle()
    assert screen.state["track"]["artwork"] == {"state": "ready", "url": first_url}


async def test_a_flicker_back_to_the_same_track_changes_nothing(hass, hub):
    hub.fake.catalogue["first band|blue lake"] = timed()
    play(hass, "Blue Lake")
    screen = Screen(hub.tracker_for(PLAYER))
    await settle()
    screen.clear()
    lookups = len(hub.fake.lookups)
    play(hass, "Green Hill")
    play(hass, "Blue Lake")
    await settle()
    assert [message["track"]["title"] for message in screen.of("state")] in ([], ["Blue Lake"])
    assert screen.of("lyrics") == [] and len(hub.fake.lookups) == lookups


async def test_lyrics_are_looked_up_again_when_the_duration_arrives_late(hass, hub):
    hub.fake.catalogue["first band|blue lake|0"] = timed(312.0)
    hub.fake.catalogue["first band|blue lake|200"] = timed(200.0)
    play(hass, "Blue Lake", duration=None)
    screen = Screen(hub.tracker_for(PLAYER))
    await settle(0.05)
    assert hub.fake.lookups == [], "the lookup waits a moment for the duration"
    play(hass, "Blue Lake", duration=200)
    await settle()
    assert [ref.key for ref in hub.fake.lookups] == ["first band|blue lake|200"]
    assert (screen.lyrics["synced"], screen.lyrics["note"]) == (True, None)

    # A player that never reports a duration still gets lyrics, shown without sync.
    play(hass, "Green Hill", duration=None)
    hub.fake.catalogue["first band|green hill"] = timed(180.0)
    await settle(0.6)
    assert (screen.lyrics["status"], screen.lyrics["synced"], screen.lyrics["note"]) == ("found", False, {"code": "duration_unknown"})
    assert "t" not in screen.lyrics["lines"][0]


async def test_timed_lyrics_are_never_shown_as_plain_text_while_the_duration_may_still_come(hass, hub):
    hub.fake.catalogue["first band|blue lake"] = timed(200.0)
    play(hass, "Blue Lake", duration=None)
    screen = Screen(hub.tracker_for(PLAYER))
    await settle(0.2)
    assert len(hub.fake.lookups) == 1, "the lyrics are already found"
    assert all(message["status"] == "searching" for message in screen.of("lyrics")), "but not shown without sync yet"

    play(hass, "Blue Lake", duration=200)
    await settle(0.2)
    shown = [message for message in screen.of("lyrics") if message["status"] == "found"]
    assert [message["synced"] for message in shown] == [True], "the first thing shown is synchronised"

    # Lyrics that have no timestamps at all do not wait for anything.
    hub.fake.catalogue["first band|green hill"] = plain()
    screen.clear()
    play(hass, "Green Hill", duration=None)
    await settle(0.2)
    assert (screen.lyrics["status"], screen.lyrics["synced"]) == ("found", False)


async def test_a_duration_outside_the_tolerance_turns_sync_off_with_a_reason(hass, hub):
    hub.fake.catalogue["first band|blue lake"] = timed(206.2)
    play(hass, "Blue Lake", duration=200)
    screen = Screen(hub.tracker_for(PLAYER))
    await settle()
    assert (screen.lyrics["synced"], screen.lyrics["note"]) == (False, {"code": "duration_mismatch", "delta": 6.2})
    await hub.async_update_settings({"sync_tolerance": 10})
    await settle()
    assert (screen.lyrics["synced"], screen.lyrics["note"]) == (True, None), "changed settings are applied to the track on screen"


async def test_a_source_failure_is_reported_and_retried(hass, hub, monkeypatch):
    from custom_components.nest_lyric_panel import tracker as tracker_module

    monkeypatch.setattr(tracker_module, "LYRICS_RETRY_SECONDS", (0.05, 0.05))
    hub.fake.lookup_error = True
    play(hass, "Blue Lake")
    screen = Screen(hub.tracker_for(PLAYER))
    await settle(0.04)
    assert screen.lyrics["status"] == "error"
    hub.fake.lookup_error = False
    hub.fake.catalogue["first band|blue lake"] = timed()
    await settle(0.3)
    assert screen.lyrics["status"] == "found"


async def test_other_languages_and_missing_lyrics_are_not_translated(hass, hub):
    hub.fake.catalogue["first band|blue lake"] = timed(english=False)
    play(hass, "Blue Lake")
    screen = Screen(hub.tracker_for(PLAYER))
    await settle()
    assert screen.lyrics["translation"] == {"state": "off", "lines": []} and hub.fake.posts == []
    play(hass, "Unknown Song")
    await settle()
    assert screen.lyrics == {"type": "lyrics", "key": "first band|unknown song", "status": "not_found"}


async def test_stopping_clears_the_screen_and_an_unsubscribed_screen_hears_nothing(hass, hub):
    play(hass, "Blue Lake")
    tracker = hub.tracker_for(PLAYER)
    screen, other = Screen(tracker), Screen(tracker)
    await settle()
    other.unsubscribe()
    other.clear()
    hass.states.async_set(PLAYER, "idle", {})
    await settle()
    assert screen.state["track"] is None and screen.state["session"]["state"] == "idle"
    assert other.messages == []
    hass.states.async_set(PLAYER, "unavailable", {})
    await settle()
    assert screen.state["session"] is None


async def test_the_next_track_of_a_queue_is_prepared_before_it_starts(hass, hub):
    from homeassistant.core import SupportsResponse
    from homeassistant.helpers import entity_registry as er

    er.async_get(hass).async_get_or_create("media_player", "music_assistant", "single-id", suggested_object_id="single")
    upcoming = {"name": "Green Hill", "uri": "library://track/2", "artists": [{"name": "First Band"}], "album": {"name": "Album Two"}, "image": "http://ma.test/imageproxy/next?size=0"}

    async def get_queue(call):
        return {PLAYER: {"next_item": {"duration": 180, "media_item": upcoming}}}

    hass.services.async_register("music_assistant", "get_queue", get_queue, supports_response=SupportsResponse.ONLY)
    hub.fake.catalogue["first band|blue lake"] = timed()
    hub.fake.catalogue["first band|green hill"] = timed(180.0)
    hub.fake.translate_delay = 0.0
    play(hass, "Blue Lake", album="Album One", picture="/pic/a")
    screen = Screen(hub.tracker_for(PLAYER))
    await settle(1.5)  # the queue is read one second after a track starts

    announced = screen.state["next"]
    assert (announced["key"], announced["title"], announced["artist"]) == ("first band|green hill", "Green Hill", "First Band")
    assert announced["artwork_url"].startswith("/api/nest_lyric_panel/artwork/"), "the screen can load the next cover in advance"
    assert hub.fake.urls == ["http://ma.test/imageproxy/next?size=640"]
    assert [ref.key for ref in hub.fake.lookups] == ["first band|blue lake|200", "first band|green hill|180"]
    assert hub.translation.state("first band|green hill|180") == "ready"

    # The announced track starts. Its title is all the player reports at first.
    posts, lookups = len(hub.fake.posts), len(hub.fake.lookups)
    screen.clear()
    play(hass, "Green Hill", album="Album Two", duration=None, picture="/pic/a", media_content_id="library://track/2")
    await settle(0.15)
    assert screen.state["track"]["artwork"] == {"state": "ready", "url": announced["artwork_url"]}, "the prepared cover, not the stale picture"
    assert screen.lyrics["status"] == "found"
    assert screen.lyrics["translation"]["state"] == "ready" and len(screen.lyrics["translation"]["lines"]) == 3
    assert (len(hub.fake.posts), len(hub.fake.lookups)) == (posts, lookups), "nothing had to be fetched again"
    assert screen.of("lyrics")[0]["status"] == "found", "no searching state for a prepared track"
    assert screen.of("lyrics")[0]["synced"] is True, "the queue told the length, so the lyrics are synchronised from the first moment"


async def test_a_standalone_player_is_followed_only_while_a_screen_watches(hass, hub, monkeypatch):
    from custom_components.nest_lyric_panel import hub as hub_module

    monkeypatch.setattr(hub_module, "STANDALONE_LINGER_SECONDS", 0.05)
    play(hass, "Blue Lake")
    assert hub.tracker_for("sensor.unknown_zone") is None
    tracker = hub.tracker_for(PLAYER)
    screen = Screen(tracker)
    screen.unsubscribe()
    assert hub.tracker_for(PLAYER) is tracker, "a quick reconnect keeps the tracker"
    Screen(tracker).unsubscribe()
    await settle(0.15)
    assert PLAYER not in hub.trackers
    assert hub.info()["trackers"] == {}


async def test_the_sync_offset_changes_nothing_but_the_offset(hass, hub):
    hub.fake.catalogue["first band|blue lake"] = timed()
    play(hass, "Blue Lake")
    screen = Screen(hub.tracker_for(PLAYER))
    await settle()
    screen.clear()
    lookups, posts = len(hub.fake.lookups), len(hub.fake.posts)
    await hub.async_update_settings({"sync_offset": 0.5})
    await settle()
    assert screen.state["settings"]["sync_offset"] == 0.5
    assert screen.of("lyrics") == [] and (len(hub.fake.lookups), len(hub.fake.posts)) == (lookups, posts), "no new search, no new translation"


async def test_a_station_logo_stays_while_a_different_album_waits_for_its_cover(hass, hub):
    play(hass, "Blue Lake", picture="/pic/logo")
    screen = Screen(hub.tracker_for(PLAYER))
    await settle()
    url = screen.state["track"]["artwork"]["url"]
    play(hass, "Green Hill", picture="/pic/logo")
    await settle()
    assert screen.state["track"]["artwork"] == {"state": "ready", "url": url}, "without album names an unchanged picture is not suspicious"

async def test_a_music_assistant_station_shows_its_name_and_logo_and_looks_nothing_up(hass, hub):
    hass.states.async_set(PLAYER, "playing", player_attributes("Radio ROKS", None, duration=None, picture="/pic/roks", media_content_id="library://radio/15"))
    screen = Screen(hub.tracker_for(PLAYER))
    await settle()
    track = screen.state["track"]
    assert (track["key"], track["title"], track["artist"], track["radio"]) == ("radio|radio roks", "Radio ROKS", "", True)
    assert track["artwork"]["state"] == "ready", "the station logo is the cover"
    assert screen.lyrics == {"type": "lyrics", "key": "radio|radio roks", "status": "radio"}
    assert hub.fake.lookups == [] and hub.fake.posts == []

    hass.states.async_set(PLAYER, "playing", player_attributes("Blue Lake", "First Band", duration=None, picture="/pic/roks", media_content_id="library://radio/15"))
    await settle()
    track = screen.state["track"]
    assert (track["key"], track["radio"]) == ("first band|blue lake", True), "a station that names its song shows the song"
    assert [ref.title for ref in hub.fake.lookups] == ["Blue Lake"]


async def test_a_player_that_does_not_say_radio_gets_its_station_once_the_bare_title_stays(hass, hub, monkeypatch):
    from custom_components.nest_lyric_panel import tracker

    monkeypatch.setattr(tracker, "STATION_SETTLE_SECONDS", 0.3)
    screen = Screen(hub.tracker_for(PLAYER))
    hass.states.async_set(PLAYER, "playing", player_attributes("Network", "", duration=0))
    await settle(0.1)
    hass.states.async_set(PLAYER, "playing", player_attributes("Blue Lake", "First Band"))
    await settle(0.4)
    assert screen.state["track"]["key"] == "first band|blue lake", "a bare title between two songs is not a station"

    hass.states.async_set(PLAYER, "playing", player_attributes("Radio ROKS", "", duration=0, picture="/pic/roks"))
    await settle(0.1)
    assert screen.state["track"]["key"] == "first band|blue lake"
    await settle(0.4)
    track = screen.state["track"]
    assert (track["key"], track["title"], track["radio"]) == ("radio|radio roks", "Radio ROKS", True)
    assert screen.lyrics["status"] == "radio"

    hass.states.async_set(PLAYER, "idle", player_attributes("Radio ROKS", "", duration=0))
    await settle(0.4)
    assert screen.state["track"] is None, "an idle player with a leftover title shows nothing"
