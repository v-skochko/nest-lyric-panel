"""Nest Lyric Panel: lyrics, artwork and playback on a Nest Hub, TV or dashboard."""
from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv, entity_registry as er
from homeassistant.helpers.storage import Store

from .const import DOMAIN, PLATFORMS

if TYPE_CHECKING:
    from .cast_manager import CastZone

_LOGGER = logging.getLogger(__name__)

__all__ = ["DOMAIN", "PanelConfigEntry", "PanelRuntimeData"]


@dataclass
class PanelRuntimeData:
    """Objects owned by one loaded configuration entry."""

    zones: dict[str, CastZone] = field(default_factory=dict)


type PanelConfigEntry = ConfigEntry[PanelRuntimeData]
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)


async def async_setup(hass: HomeAssistant, config: dict) -> bool:
    """Create the shared runtime, the WebSocket API and the card delivery."""
    from . import websocket
    from .frontend import async_register_frontend
    from .hub import PanelHub

    store: Store = Store(hass, 1, "nest_lyric_panel.shared_settings")
    hass.data[DOMAIN] = PanelHub(hass, await store.async_load(), store)
    await async_register_frontend(hass)
    websocket.async_register(hass)
    return True


def _remove_orphaned_entities(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Remove entities of platforms this integration no longer provides."""
    registry = er.async_get(hass)
    for entity in er.async_entries_for_config_entry(registry, entry.entry_id):
        if entity.platform == DOMAIN and entity.domain not in PLATFORMS:
            _LOGGER.info("Removing obsolete entity %s", entity.entity_id)
            registry.async_remove(entity.entity_id)


async def async_setup_entry(hass: HomeAssistant, entry: PanelConfigEntry) -> bool:
    from .cast_manager import CastZone
    from .frontend import async_register_resource

    hub = hass.data[DOMAIN]
    entry.runtime_data = PanelRuntimeData()
    if not hub.settings_initialized:
        legacy = next((item for item in hass.config_entries.async_entries(DOMAIN) if item.unique_id == DOMAIN), entry)
        await hub.async_update_settings(dict(legacy.options), replace=True)
    if entry.unique_id != DOMAIN:
        # Legacy zone entries are migrated only after the parent is ready.
        return True

    from homeassistant.components.lovelace.const import LOVELACE_DATA

    from .migration import flatten_zones
    from .zones import zones

    flatten_zones(hass, entry)
    _remove_orphaned_entities(hass, entry)
    dashboards = hass.data.get(LOVELACE_DATA)
    for subentry in zones(entry):
        zone_config = dict(subentry.data)
        if dashboards:
            path = zone_config.get("dashboard_path")
            dashboard = dashboards.dashboards.get(path) or (dashboards.dashboards.get(None) if path == "lovelace" else None)
            title = (dashboard.config or {}).get("title") if dashboard else None
            if title:
                zone_config["dashboard_title"] = title
        zone = CastZone(hass, zone_config, hub)
        entry.runtime_data.zones[subentry.subentry_id] = zone
        zone.start()
    entry.async_on_unload(entry.add_update_listener(_reload_zones))
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    outcome = await async_register_resource(hass)
    _LOGGER.debug("Dashboard resource: %s", outcome)
    return True


async def _reload_zones(hass: HomeAssistant, entry: ConfigEntry) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: PanelConfigEntry) -> bool:
    if entry.unique_id != DOMAIN:
        return True
    if not await hass.config_entries.async_unload_platforms(entry, PLATFORMS):
        return False
    live_zones = entry.runtime_data.zones
    for zone in live_zones.values():
        zone.stop()
    live_zones.clear()
    return True


async def async_remove_entry(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """The integration was deleted: take our dashboard resource with it."""
    if entry.unique_id == DOMAIN:
        from .frontend import async_remove_resource

        await async_remove_resource(hass)


async def async_remove_config_entry_device(hass: HomeAssistant, entry: ConfigEntry, device_entry) -> bool:
    """Remove a Cast zone when its device is removed in Home Assistant."""
    all_zones = dict(entry.data.get("zones", {}))
    for zone_id, data in all_zones.items():
        if (DOMAIN, data.get("legacy_entry_id", zone_id)) in device_entry.identifiers:
            del all_zones[zone_id]
            hass.config_entries.async_update_entry(entry, data={**entry.data, "zones": all_zones})
            return True
    return False
