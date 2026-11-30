"""Upcoming-track providers.

A provider answers one question for one media player: which track plays next?
When a player belongs to an integration with a queue, everything for the next
track (lyrics, translation, cover) is prepared before it starts.

Adding a source means adding one parser and one entry in ``PROVIDERS``.
"""
from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from .track import TrackRef

_LOGGER = logging.getLogger(__name__)

ARTWORK_SIZE = 640


@dataclass(frozen=True, slots=True)
class NextTrack:
    track: TrackRef
    content_id: str = ""
    image_url: str = ""


def _sized(url: str) -> str:
    """Ask Music Assistant's image proxy for a screen-sized image, not the original."""
    if "/imageproxy/" not in url:
        return url
    parts = urlsplit(url)
    query = dict(parse_qsl(parts.query, keep_blank_values=True))
    query["size"] = str(ARTWORK_SIZE)
    return urlunsplit(parts._replace(query=urlencode(query)))


def parse_music_assistant_queue(queue: Any) -> NextTrack | None:
    """Read the next track from one player's ``music_assistant.get_queue`` response."""
    if not isinstance(queue, dict):
        return None
    item = queue.get("next_item")
    media = item.get("media_item") if isinstance(item, dict) else None
    if not isinstance(media, dict) or media.get("media_type") not in (None, "track"):
        return None
    title = str(media.get("name") or "").strip()
    artists = [str(artist.get("name") or "").strip() for artist in media.get("artists") or [] if isinstance(artist, dict)]
    artist = ", ".join(name for name in artists if name)
    if not title or not artist:
        return None
    album = media.get("album") if isinstance(media.get("album"), dict) else {}
    try:
        duration = float(item.get("duration") or 0)
    except (TypeError, ValueError):
        duration = 0.0
    image = media.get("image") or album.get("image") or ""
    return NextTrack(
        TrackRef(artist, title, str(album.get("name") or "").strip(), max(0.0, duration)),
        str(media.get("uri") or ""),
        _sized(image) if isinstance(image, str) else "",
    )


async def _music_assistant_next(hass: Any, entity_id: str) -> NextTrack | None:
    response = await hass.services.async_call(
        "music_assistant", "get_queue", {"entity_id": entity_id}, blocking=True, return_response=True
    )
    return parse_music_assistant_queue((response or {}).get(entity_id))


PROVIDERS: dict[str, Callable[[Any, str], Awaitable[NextTrack | None]]] = {
    "music_assistant": _music_assistant_next,
}


def provider_for(hass: Any, entity_id: str) -> Callable[[Any, str], Awaitable[NextTrack | None]] | None:
    """The provider for the integration that owns ``entity_id``, if it has a queue."""
    from homeassistant.helpers import entity_registry as er

    entry = er.async_get(hass).async_get(entity_id)
    return PROVIDERS.get(entry.platform) if entry else None


async def async_next_track(hass: Any, entity_id: str) -> NextTrack | None:
    """The next track of a player, or None when unknown. Never raises."""
    provider = provider_for(hass, entity_id)
    if provider is None:
        return None
    try:
        return await provider(hass, entity_id)
    except Exception as error:  # noqa: BLE001 - a queue problem must never break the current track
        _LOGGER.debug("Could not read the queue of %s: %s", entity_id, error)
        return None
