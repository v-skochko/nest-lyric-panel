"""Track identity and the text matching used to find lyrics."""
import pytest

from custom_components.nest_lyric_panel.track import (
    TrackRef,
    artist_matches,
    artist_names,
    bare_title,
    clean_title,
    loose,
    radio_signal,
    title_matches,
    track_from_attributes,
)


@pytest.mark.parametrize(
    ("title", "expected"),
    [
        ("Blue Lake (Remastered 2011)", "Blue Lake"),
        ("Blue Lake [2011 Remaster]", "Blue Lake"),
        ("Blue Lake - Live at the Hall", "Blue Lake"),
        ("Blue Lake - 2011 Remaster", "Blue Lake"),
        ("Blue Lake (feat. Second Singer)", "Blue Lake"),
        ("Blue Lake feat. Second Singer", "Blue Lake"),
        ("Blue Lake (Radio Edit) [Explicit]", "Blue Lake"),
        ("Blue Lake (Part Two)", "Blue Lake (Part Two)"),
        ("Blue - Lake", "Blue - Lake"),
        ("(Live)", "(Live)"),
        ("", ""),
    ],
)
def test_version_notes_are_removed_and_real_titles_are_kept(title, expected):
    assert clean_title(title) == expected


def test_artist_credits_are_split_into_performers():
    assert artist_names("First Band, Second Band & Third Band") == ["First Band, Second Band & Third Band", "First Band", "Second Band", "Third Band"]
    assert artist_names("First Band feat. Guest") == ["First Band feat. Guest", "First Band", "Guest"]
    assert artist_names("First Band - Topic") == ["First Band"]
    assert artist_names("") == []


@pytest.mark.parametrize(
    ("ours", "theirs", "expected"),
    [
        ("First Band", "First Band", True),
        ("First Band, Second Band", "Second Band", True),
        ("First Band", "First Band & City Orchestra", True),
        ("First Band & City Orchestra", "First Band", True),
        ("Zoé Band", "Zoe Band", True),
        ("First Band", "Second Band", False),
        ("First", "First Band", True),
        ("First Band", "", False),
    ],
)
def test_artist_matching(ours, theirs, expected):
    assert artist_matches(ours, theirs) is expected


def test_titles_match_across_version_notes_but_not_across_songs():
    assert title_matches("Blue Lake (Remastered 2011)", "Blue Lake")
    assert title_matches("Blue Lake", "Blue Lake - Live")
    assert title_matches("Blue  LAKE", "blue lake")
    assert not title_matches("Blue Lake", "Blue Lakes")
    assert not title_matches("", "")


def test_loose_ignores_case_punctuation_and_accents():
    assert loose("  Déjà-Vu!  ") == "deja vu"


def test_keys_separate_the_song_from_its_catalogue_variant():
    studio = TrackRef("First Band", "Blue Lake", "Album", 200.4)
    live = TrackRef("First Band", "Blue Lake", "Live Album", 312)
    assert studio.display_key == live.display_key == "first band|blue lake"
    assert studio.key == "first band|blue lake|200"
    assert studio.key != live.key
    assert not TrackRef("", "Blue Lake")


def test_track_from_player_attributes():
    assert track_from_attributes({"media_title": "Blue Lake"}) is None
    assert track_from_attributes(None) is None
    track = track_from_attributes({"media_title": " Blue Lake ", "media_artist": "First Band", "media_album_name": "Album", "media_duration": "200.5"})
    assert track == TrackRef("First Band", "Blue Lake", "Album", 200.5)
    for broken in (float("nan"), -5, "soon", None):
        assert track_from_attributes({"media_title": "Blue Lake", "media_artist": "First Band", "media_duration": broken}).duration == 0.0


def test_radio_stations_from_player_attributes():
    station = track_from_attributes({"media_title": "Radio ROKS", "media_content_id": "library://radio/15", "media_duration": 0})
    assert station == TrackRef("", "Radio ROKS", radio=True) and station.station and bool(station)
    assert station.display_key == "radio|radio roks"
    assert track_from_attributes({"media_title": "Radio ROKS", "media_content_type": "channel"}).station
    assert track_from_attributes({"media_title": "Radio ROKS"}) is None, "a bare title alone is not proof of a station"
    assert track_from_attributes({"media_title": "Radio ROKS"}, assume_radio=True).station
    assert track_from_attributes({"media_title": "Long Mix", "media_content_type": "radio", "media_duration": 300}) is None

    song = track_from_attributes({"media_title": "Blue Lake", "media_artist": "First Band", "media_content_id": "radiobrowser://radio/abc"})
    assert song.radio and not song.station and song.display_key == "first band|blue lake"
    assert not track_from_attributes({"media_title": "Blue Lake", "media_artist": "First Band", "media_content_id": "library://track/7"}).radio


def test_radio_signal_and_bare_title():
    assert radio_signal({"media_content_id": "tunein://radio/s1"}) and radio_signal({"media_content_type": "Radio"})
    assert not radio_signal({"media_content_id": "http://host/radio/stream.mp3", "media_content_type": "music"})
    assert bare_title({"media_title": " Radio ROKS ", "media_artist": "", "media_duration": 0}) == "Radio ROKS"
    assert bare_title({"media_title": "Blue Lake", "media_artist": "First Band"}) == ""
    assert bare_title({"media_title": "Blue Lake", "media_duration": 200}) == ""
