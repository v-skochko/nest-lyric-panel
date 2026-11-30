"""Serve the card and keep its dashboard resource up to date.

Delivery is built so that a screen can never run a stale mix of files:

* the real files live under a path that contains the version and never change,
* the stable address is a small module that is never cached: it registers the
  cards at once and loads the versioned files in parallel (frontend/shell.js),
* the dashboard resource is registered and updated by the integration.
"""
from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from aiohttp import web

from homeassistant.components.http import KEY_HASS, HomeAssistantView, StaticPathConfig
from homeassistant.core import HomeAssistant

from .const import ARTWORK_URL, DOMAIN, ENTRY_MODULE, LEGACY_MODULES, URL_BASE, VERSION

_LOGGER = logging.getLogger(__name__)

VERSIONED_BASE = f"{URL_BASE}/v/{VERSION}"
RESOURCE_URL = f"{URL_BASE}/{ENTRY_MODULE}?v={VERSION}"
_OUR_PATHS = {f"{URL_BASE}/{name}" for name in (ENTRY_MODULE, *LEGACY_MODULES)}
_NO_CACHE = {"Cache-Control": "no-cache, no-store, must-revalidate"}
_ROOT = Path(__file__).parent / "frontend"


def shell_module() -> str:
    """The module behind the stable address: the shell with this version's files filled in."""
    files = [ENTRY_MODULE, *sorted(f"src/{path.name}" for path in (_ROOT / "src").glob("*.js"))]
    template = (_ROOT / "shell.js").read_text(encoding="utf-8")
    return template.replace("__BASE__", VERSIONED_BASE).replace("__FILES__", json.dumps(files))


_shell: str | None = None


class EntryModuleView(HomeAssistantView):
    """The stable, never cached address of the card."""

    requires_auth = False
    name = "nest_lyric_panel:entry"
    url = f"{URL_BASE}/{ENTRY_MODULE}"
    extra_urls = [f"{URL_BASE}/{name}" for name in LEGACY_MODULES]

    async def get(self, request: web.Request) -> web.Response:
        body = _shell if _shell is not None else f'import "{VERSIONED_BASE}/{ENTRY_MODULE}";\n'
        return web.Response(text=body, content_type="text/javascript", headers=_NO_CACHE)


class ArtworkView(HomeAssistantView):
    """Covers fetched by the integration, one unguessable address per image."""

    requires_auth = False
    name = "nest_lyric_panel:artwork"
    url = ARTWORK_URL

    async def get(self, request: web.Request, art_id: str) -> web.Response:
        artwork = request.app[KEY_HASS].data[DOMAIN].artwork.get(art_id)
        if artwork is None:
            return web.Response(status=404)
        return web.Response(
            body=artwork.content,
            content_type=artwork.content_type,
            headers={
                "Cache-Control": "private, max-age=86400, immutable",
                "X-Content-Type-Options": "nosniff",
                "Content-Security-Policy": "sandbox; default-src 'none'",
            },
        )


async def async_register_frontend(hass: HomeAssistant) -> None:
    """Register the static files and the views. Called once per Home Assistant run."""
    global _shell
    _shell = await hass.async_add_executor_job(shell_module)
    await hass.http.async_register_static_paths([StaticPathConfig(VERSIONED_BASE, str(_ROOT), True)])
    hass.http.register_view(EntryModuleView())
    hass.http.register_view(ArtworkView())


def _is_ours(item: dict[str, Any]) -> bool:
    return urlsplit(str(item.get("url") or "")).path in _OUR_PATHS


async def async_register_resource(hass: HomeAssistant) -> str:
    """Create or update the dashboard resource. Returns what was done.

    Home Assistant has no public API for this, so the Lovelace resource
    collection is used directly and every failure is survivable: the manual
    resource described in the README keeps working.
    """
    try:
        from homeassistant.components.lovelace.const import LOVELACE_DATA, MODE_STORAGE

        data = hass.data.get(LOVELACE_DATA)
        if data is None:
            return "lovelace_not_loaded"
        if data.resource_mode != MODE_STORAGE:
            return "yaml_mode"
        resources = data.resources
        await resources.async_get_info()  # makes sure the collection is loaded
        ours = [item for item in resources.async_items() if _is_ours(item)]
        entry = next((item for item in ours if urlsplit(item["url"]).path == f"{URL_BASE}/{ENTRY_MODULE}"), None)
        if entry is None and not ours:
            await resources.async_create_item({"res_type": "module", "url": RESOURCE_URL})
            return "created"
        target = entry or ours[0]
        if target["url"] == RESOURCE_URL:
            return "current"
        await resources.async_update_item(target["id"], {"url": RESOURCE_URL})
        return "updated"
    except Exception:  # noqa: BLE001 - internal API; the manual resource is the fallback
        _LOGGER.warning("Could not register the dashboard resource automatically; add %s manually", RESOURCE_URL, exc_info=True)
        return "failed"


async def async_remove_resource(hass: HomeAssistant) -> None:
    """Remove our dashboard resource when the integration is removed."""
    try:
        from homeassistant.components.lovelace.const import LOVELACE_DATA, MODE_STORAGE

        data = hass.data.get(LOVELACE_DATA)
        if data is None or data.resource_mode != MODE_STORAGE:
            return
        await data.resources.async_get_info()
        for item in [item for item in data.resources.async_items() if _is_ours(item)]:
            await data.resources.async_delete_item(item["id"])
    except Exception:  # noqa: BLE001
        _LOGGER.debug("Could not remove the dashboard resource", exc_info=True)
