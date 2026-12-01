"""Shared fixtures: a real Home Assistant core and small fakes for players."""
from __future__ import annotations

import asyncio
import datetime
from types import SimpleNamespace
from typing import Any

import pytest

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

FEATURES_ALL = 152511  # a Cast player: pause, seek, volume set, previous, next, play ...


class FakeStore:
    """Stands in for the settings store."""

    def __init__(self) -> None:
        self.saved: dict | None = None

    async def async_save(self, data: dict) -> None:
        self.saved = dict(data)


class FakeStates:
    """A dictionary of states for code that only needs ``get``.

    Like Home Assistant, ``last_changed`` moves only when the state itself
    changes; every ``set`` happens one second after the previous one.
    """

    def __init__(self) -> None:
        self.values: dict[str, Any] = {}
        self.seconds = 0

    def get(self, entity_id: str | None) -> Any:
        return self.values.get(entity_id)

    def set(self, entity_id: str, state: str, **attributes: Any) -> None:
        self.seconds += 1
        previous = self.values.get(entity_id)
        if previous is not None and previous.state == state:
            changed = previous.last_changed
        else:
            changed = datetime.datetime.fromtimestamp(self.seconds, datetime.UTC)
        self.values[entity_id] = SimpleNamespace(state=state, attributes=attributes, last_changed=changed)


def player_attributes(
    title: str | None = None,
    artist: str | None = None,
    *,
    album: str = "",
    duration: float | None = 200,
    position: float | None = 0,
    picture: str | None = None,
    updated: datetime.datetime | None = None,
    **extra: Any,
) -> dict[str, Any]:
    """Attributes of a media player as Home Assistant reports them."""
    attributes: dict[str, Any] = {"supported_features": FEATURES_ALL, "volume_level": 0.24, "is_volume_muted": False}
    if title is not None:
        attributes["media_title"] = title
    if artist is not None:
        attributes["media_artist"] = artist
    if album:
        attributes["media_album_name"] = album
    if duration is not None:
        attributes["media_duration"] = duration
    if position is not None:
        attributes["media_position"] = position
        attributes["media_position_updated_at"] = updated or dt_util.utcnow()
    if picture:
        attributes["entity_picture"] = picture
    attributes.update(extra)
    return attributes


@pytest.fixture
async def hass(tmp_path):
    """A Home Assistant core with registries loaded, as during a normal start."""
    from homeassistant import bootstrap, loader
    from homeassistant.config_entries import ConfigEntries

    instance = HomeAssistant(str(tmp_path))
    loader.async_setup(instance)
    instance.config_entries = ConfigEntries(instance, {})
    await instance.config_entries.async_initialize()
    assert await bootstrap.async_load_base_functionality(instance)
    yield instance
    await instance.async_stop(force=True)


@pytest.fixture
async def hub(hass, monkeypatch):
    """The integration's hub with the network replaced by fakes.

    ``hub.fake`` exposes what the fakes saw and lets a test script the answers.
    """
    from custom_components.nest_lyric_panel import hub as hub_module, tracker as tracker_module

    monkeypatch.setattr(tracker_module, "TRACK_SETTLE_SECONDS", 0.03)
    monkeypatch.setattr(tracker_module, "DURATION_WAIT_SECONDS", 0.08)
    monkeypatch.setattr(tracker_module, "SYNC_WAIT_SECONDS", 0.3)
    monkeypatch.setattr(tracker_module, "ARTWORK_WAIT_SECONDS", 0.25)

    instance = hub_module.PanelHub(hass, {"translation_url": "http://translator.test/translate"}, FakeStore())
    fake = SimpleNamespace(lookups=[], posts=[], pictures=[], urls=[], catalogue={}, lookup_error=False, translate_delay=0.01)

    async def lookup(ref):
        from custom_components.nest_lyric_panel.lyrics import LyricsResult

        fake.lookups.append(ref)
        await asyncio.sleep(0.01)
        if fake.lookup_error:
            return LyricsResult("error")
        # Keys may name one catalogue variant ("artist|title|200") or any duration.
        result = fake.catalogue.get(ref.key) or fake.catalogue.get(ref.display_key) or LyricsResult("not_found")
        instance.lyrics._cache[ref.key] = (hub_module.time.monotonic(), result)
        return result

    async def post(url, lines):
        fake.posts.append(list(lines))
        await asyncio.sleep(fake.translate_delay)
        return [f"uk:{line}" for line in lines]

    async def entity_artwork(entity_id, picture):
        fake.pictures.append((entity_id, picture))
        await asyncio.sleep(0.01)
        return instance.artwork.put(f"image of {picture}".encode(), "image/jpeg") if picture else None

    async def url_artwork(url):
        fake.urls.append(url)
        await asyncio.sleep(0.01)
        artwork = instance.artwork.put(f"image at {url}".encode(), "image/png") if url else None
        return artwork

    monkeypatch.setattr(instance.lyrics, "_lookup", lookup)
    monkeypatch.setattr(instance.translation, "_post", post)
    monkeypatch.setattr(instance, "async_fetch_entity_artwork", entity_artwork)
    monkeypatch.setattr(instance, "async_fetch_url_artwork", url_artwork)
    instance.fake = fake
    yield instance
    instance.stop()


async def settle(seconds: float = 0.2) -> None:
    """Let timers and background tasks of the integration run."""
    await asyncio.sleep(seconds)
