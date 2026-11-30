"""Lyrics parsing, language detection, the sync decision and the LRCLIB lookup."""
import json

import pytest

from custom_components.nest_lyric_panel.lyrics import (
    LRCLIB_GET,
    LRCLIB_SEARCH,
    LyricsMode,
    best_match,
    find_lyrics,
    is_english,
    lrclib_find,
    lyrics_mode,
    parse_lrc,
    plain_lines,
    sync_decision,
)
from custom_components.nest_lyric_panel.track import TrackRef

# Invented placeholder text. Tests never contain lines of real songs.
ENGLISH = "this is the first line of the test\nand you will see that it is plain english\nwe can read all of it"
TIMED = "[00:01.50]first test line\n[00:03]second test line\nline without a time tag\n[00:09.00][00:05.25]repeated test line"


def test_lrc_lines_are_parsed_sorted_and_repeated_tags_expand():
    assert parse_lrc(TIMED) == [
        {"t": 1.5, "x": "first test line"},
        {"t": 3.0, "x": "second test line"},
        {"t": 5.25, "x": "repeated test line"},
        {"t": 9.0, "x": "repeated test line"},
    ]
    assert parse_lrc("[01:02:500]colon fraction")[0]["t"] == 62.5
    assert parse_lrc(None) == [] and parse_lrc("no tags at all") == []


def test_plain_lyrics_keep_blank_lines_as_verse_breaks():
    assert plain_lines("one\r\n\r\ntwo ") == [{"x": "one"}, {"x": ""}, {"x": "two"}]
    assert plain_lines("  \n ") == []


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        (ENGLISH, True),
        (ENGLISH + "\nwe met at the café and you said déjà vu", True),  # a few accents do not switch translation off
        ("ich bin nicht der mann und du bist nicht mit mir wenn ich dich sehe", False),
        ("je ne suis pas dans la rue et tu es avec moi pour la nuit", False),
        ("це перший рядок тесту і він написаний українською мовою", False),
        ("this is it", False),  # too short to tell
        ("la la la la la la la la", False),
        ("", False),
        (None, False),
    ],
)
def test_english_detection(text, expected):
    assert is_english(text) is expected


def test_sync_is_trusted_only_with_timestamps_and_matching_durations():
    assert sync_decision(True, 200, 201.5, 2) == (True, None)
    assert sync_decision(False, 200, 200, 2) == (False, {"code": "no_timestamps"})
    assert sync_decision(True, 0, 200, 2) == (False, {"code": "duration_unknown"})
    assert sync_decision(True, 200, 0, 2) == (False, {"code": "duration_unknown"})
    assert sync_decision(True, 200, 206.24, 2) == (False, {"code": "duration_mismatch", "delta": 6.2})


def test_modes():
    assert lyrics_mode("not_found", True, True, True) is LyricsMode.NOT_FOUND
    assert lyrics_mode("found", True, True, True) is LyricsMode.SYNCED_TRANSLATED
    assert lyrics_mode("found", True, True, False) is LyricsMode.SYNCED_ORIGINAL
    assert lyrics_mode("found", True, False, True) is LyricsMode.UNSYNCED_TRANSLATED
    assert lyrics_mode("found", False, False, True) is LyricsMode.UNSYNCED_ORIGINAL


def entry(title="Blue Lake", artist="First Band", duration=200, synced=True, plain=False):
    return {
        "trackName": title,
        "artistName": artist,
        "duration": duration,
        "syncedLyrics": TIMED if synced else None,
        "plainLyrics": ENGLISH if plain or not synced else None,
    }


def test_best_match_prefers_the_right_duration_then_timed_lyrics():
    track = TrackRef("First Band", "Blue Lake (Remastered 2011)", "Album", 200)
    results = [
        entry(duration=312),
        entry(duration=201, synced=False),
        entry(duration=199),
        entry(title="Another Song", duration=200),
        entry(artist="Somebody Else", duration=200),
        {"trackName": "Blue Lake", "artistName": "First Band", "duration": 200},  # no lyrics at all
        "not a dictionary",
    ]
    assert best_match(results, track, 2) is results[2]
    assert best_match(results[:2], track, 2) is results[1], "inside the tolerance beats timed lyrics of another variant"
    assert best_match(results[3:], track, 2) is None


class Catalogue:
    """A scripted LRCLIB: records every request and answers from a table."""

    def __init__(self, answers):
        self.answers = answers
        self.requests = []

    async def fetch(self, url, params):
        self.requests.append((url, dict(params)))
        for (wanted_url, wanted), body in self.answers:
            if wanted_url == url and all(params.get(key) == value for key, value in wanted.items()):
                return body
        return None if url == LRCLIB_GET else "[]"


async def test_exact_lookup_is_used_when_album_and_duration_are_known():
    catalogue = Catalogue([((LRCLIB_GET, {"track_name": "Blue Lake"}), json.dumps(entry()))])
    found = await lrclib_find(catalogue.fetch, TrackRef("First Band", "Blue Lake", "Album", 200.2))
    assert found["trackName"] == "Blue Lake"
    assert catalogue.requests == [(LRCLIB_GET, {"artist_name": "First Band", "track_name": "Blue Lake", "album_name": "Album", "duration": 200})]


async def test_search_relaxes_step_by_step_for_remasters_and_guest_credits():
    catalogue = Catalogue([((LRCLIB_SEARCH, {"artist_name": "First Band", "track_name": "Blue Lake"}), json.dumps([entry(duration=312), entry()]))])
    track = TrackRef("First Band feat. Guest", "Blue Lake (Remastered 2011)", "", 200)
    found = await lrclib_find(catalogue.fetch, track)
    assert found["duration"] == 200
    assert [params for _url, params in catalogue.requests] == [
        {"artist_name": "First Band feat. Guest", "track_name": "Blue Lake (Remastered 2011)"},
        {"artist_name": "First Band", "track_name": "Blue Lake"},
    ], "no exact lookup without an album; the cleaned query follows the literal one"


async def test_free_text_search_is_the_last_resort_and_plain_titles_are_not_searched_twice():
    catalogue = Catalogue([((LRCLIB_SEARCH, {"q": "First Band Blue Lake"}), json.dumps([entry()]))])
    assert (await lrclib_find(catalogue.fetch, TrackRef("First Band", "Blue Lake")))["trackName"] == "Blue Lake"
    assert [params for _url, params in catalogue.requests] == [
        {"artist_name": "First Band", "track_name": "Blue Lake"},
        {"q": "First Band Blue Lake"},
    ]
    assert await lrclib_find(Catalogue([]).fetch, TrackRef("First Band", "Unknown Song")) is None


async def test_find_lyrics_builds_display_lines():
    timed = await find_lyrics(Catalogue([((LRCLIB_SEARCH, {}), json.dumps([entry()]))]).fetch, TrackRef("First Band", "Blue Lake", "", 200))
    assert (timed.status, timed.timed, timed.duration, timed.source, len(timed.lines)) == ("found", True, 200.0, "LRCLIB", 4)
    plain = await find_lyrics(Catalogue([((LRCLIB_SEARCH, {}), json.dumps([entry(synced=False)]))]).fetch, TrackRef("First Band", "Blue Lake"))
    assert (plain.status, plain.timed, plain.english) == ("found", False, True)
    assert plain.lines[0] == {"x": "this is the first line of the test"}
    missing = await find_lyrics(Catalogue([]).fetch, TrackRef("First Band", "Blue Lake"))
    assert (missing.status, missing.lines) == ("not_found", [])


async def test_a_failing_source_raises_so_that_the_caller_can_retry():
    async def broken(url, params):
        raise TimeoutError

    with pytest.raises(TimeoutError):
        await find_lyrics(broken, TrackRef("First Band", "Blue Lake"))
