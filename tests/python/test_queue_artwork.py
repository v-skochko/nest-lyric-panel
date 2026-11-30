"""The upcoming-track provider for Music Assistant and the artwork store."""
from custom_components.nest_lyric_panel.artwork import MAX_IMAGE_BYTES, ArtworkStore
from custom_components.nest_lyric_panel.queue import NextTrack, async_next_track, parse_music_assistant_queue
from custom_components.nest_lyric_panel.track import TrackRef

PLAYER = "media_player.kitchen"


def queue(**item):
    """One player's part of a music_assistant.get_queue response, as the live server sends it."""
    media = {
        "media_type": "track",
        "name": "Blue Lake",
        "uri": "library://track/101",
        "artists": [{"name": "First Band"}, {"name": "Guest"}],
        "album": {"name": "Album", "image": "http://192.168.1.2:8095/imageproxy/abc?size=0"},
        "image": None,
    }
    media.update(item.pop("media", {}))
    return {"queue_id": "q", "active": True, "current_index": 3, "items": 20, "next_item": {"name": "First Band - Blue Lake", "duration": 233, "media_item": media, **item}}


def test_next_track_is_read_from_the_queue_with_a_screen_sized_cover():
    assert parse_music_assistant_queue(queue()) == NextTrack(
        TrackRef("First Band, Guest", "Blue Lake", "Album", 233.0),
        "library://track/101",
        "http://192.168.1.2:8095/imageproxy/abc?size=640",
    )
    own_image = parse_music_assistant_queue(queue(media={"image": "https://cdn.test/cover.jpg"}))
    assert own_image.image_url == "https://cdn.test/cover.jpg", "other image hosts are used as they are"
    assert parse_music_assistant_queue(queue(media={"album": None})).track.album == ""
    assert parse_music_assistant_queue(queue(duration="soon")).track.duration == 0.0


def test_things_that_are_not_a_song_are_ignored():
    assert parse_music_assistant_queue(None) is None
    assert parse_music_assistant_queue({"next_item": None}) is None
    assert parse_music_assistant_queue(queue(media={"media_type": "radio"})) is None
    assert parse_music_assistant_queue(queue(media={"artists": []})) is None
    assert parse_music_assistant_queue(queue(media={"name": " "})) is None
    assert parse_music_assistant_queue({"next_item": {"media_item": "library://track/1"}}) is None


async def test_only_players_of_an_integration_with_a_queue_are_asked(hass):
    from homeassistant.core import SupportsResponse
    from homeassistant.helpers import entity_registry as er

    calls = []

    async def get_queue(call):
        calls.append(dict(call.data))
        if call.data["entity_id"] == "media_player.broken":
            raise ValueError("no such queue")
        return {call.data["entity_id"]: queue()}

    hass.services.async_register("music_assistant", "get_queue", get_queue, supports_response=SupportsResponse.ONLY)
    registry = er.async_get(hass)
    registry.async_get_or_create("media_player", "music_assistant", "kitchen-id", suggested_object_id="kitchen")
    registry.async_get_or_create("media_player", "music_assistant", "broken-id", suggested_object_id="broken")
    registry.async_get_or_create("media_player", "cast", "cast-id", suggested_object_id="cast")

    assert (await async_next_track(hass, PLAYER)).track.title == "Blue Lake"
    assert await async_next_track(hass, "media_player.cast") is None, "Cast has no queue we can read"
    assert await async_next_track(hass, "media_player.unknown") is None
    assert await async_next_track(hass, "media_player.broken") is None, "a queue problem never raises"
    assert calls == [{"entity_id": PLAYER}, {"entity_id": "media_player.broken"}]


def test_artwork_store_gives_identical_bytes_one_address_and_forgets_the_oldest():
    store = ArtworkStore(max_images=2)
    first = store.put(b"first image", "image/jpeg; charset=binary")
    assert first.content_type == "image/jpeg" and len(first.art_id) >= 20
    assert store.put(b"first image", "image/png") is first
    store.link("track:a", first)
    second = store.put(b"second image", None)
    assert second.content_type == "image/jpeg" and second.art_id != first.art_id
    assert store.get(first.art_id) is first  # "first" is now the most recently used
    third = store.put(b"third image", "image/webp")
    assert store.get(second.art_id) is None, "the least recently used image is dropped"
    assert store.linked("track:a") is first and store.get(third.art_id) is third
    store.put(b"fourth image", "image/png")
    assert store.linked("track:a") is None, "links to a dropped image go with it"
    assert store.info()["images"] == 2


def test_artwork_store_rejects_empty_and_oversized_images():
    store = ArtworkStore()
    assert store.put(b"", "image/png") is None
    assert store.put(None, "image/png") is None
    assert store.put(b"x" * (MAX_IMAGE_BYTES + 1), "image/png") is None
    assert store.get(None) is None and store.linked("track:missing") is None
    store.link("track:a", store.put(b"image", "image/png"))
    store.clear()
    assert store.info() == {"images": 0, "bytes": 0, "links": 0}
