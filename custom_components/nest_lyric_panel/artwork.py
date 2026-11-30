"""In-memory artwork store.

The integration fetches cover images itself and serves them from one stable,
unguessable address per image. That gives the screen three things: covers that
only exist on plain HTTP still load on an HTTPS Cast page, the cover of the next
track can be loaded in advance, and an image is only ever published for the
track it belongs to.

Pure Python: no Home Assistant imports.
"""
from __future__ import annotations

import hashlib
import secrets
from collections import OrderedDict
from dataclasses import dataclass

MAX_IMAGES = 24
MAX_IMAGE_BYTES = 6 * 1024 * 1024
MAX_LINKS = 256


@dataclass(frozen=True, slots=True)
class Artwork:
    art_id: str
    content: bytes
    content_type: str


class ArtworkStore:
    """A small LRU of images with named links pointing at them."""

    def __init__(self, max_images: int = MAX_IMAGES) -> None:
        self._max_images = max_images
        self._images: OrderedDict[str, Artwork] = OrderedDict()
        self._by_digest: dict[str, str] = {}
        self._links: OrderedDict[str, str] = OrderedDict()

    def put(self, content: bytes | None, content_type: str | None) -> Artwork | None:
        """Store an image; identical bytes keep their existing address."""
        if not content or len(content) > MAX_IMAGE_BYTES:
            return None
        digest = hashlib.sha256(content).hexdigest()
        art_id = self._by_digest.get(digest)
        if art_id and art_id in self._images:
            self._images.move_to_end(art_id)
            return self._images[art_id]
        kind = (content_type or "image/jpeg").split(";")[0].strip().lower() or "image/jpeg"
        if kind not in ("image/jpeg", "image/png", "image/webp", "image/gif"):
            return None
        artwork = Artwork(secrets.token_urlsafe(18), content, kind)
        self._images[artwork.art_id] = artwork
        self._by_digest[digest] = artwork.art_id
        while len(self._images) > self._max_images:
            removed, _ = self._images.popitem(last=False)
            self._by_digest = {key: value for key, value in self._by_digest.items() if value != removed}
            for name in [name for name, value in self._links.items() if value == removed]:
                del self._links[name]
        return artwork

    def get(self, art_id: str | None) -> Artwork | None:
        artwork = self._images.get(art_id or "")
        if artwork:
            self._images.move_to_end(artwork.art_id)
        return artwork

    def link(self, name: str, artwork: Artwork) -> None:
        """Remember that ``name`` (a track or a source picture) shows this image."""
        self._links[name] = artwork.art_id
        self._links.move_to_end(name)
        while len(self._links) > MAX_LINKS:
            self._links.popitem(last=False)

    def linked(self, name: str) -> Artwork | None:
        return self.get(self._links.get(name))

    def clear(self) -> None:
        self._images.clear()
        self._by_digest.clear()
        self._links.clear()

    def info(self) -> dict[str, int]:
        return {"images": len(self._images), "bytes": sum(len(item.content) for item in self._images.values()), "links": len(self._links)}
