"""Diagnostics: what the integration sees and what every screen reported."""
from __future__ import annotations

from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant

from .const import DOMAIN
from .zones import zones


async def async_get_config_entry_diagnostics(hass: HomeAssistant, entry: ConfigEntry) -> dict[str, Any]:
    """Return diagnostics. Nothing here is secret: lyric text and tokens are not included."""
    hub = hass.data[DOMAIN]
    live = getattr(entry, "runtime_data", None)
    live_zones = live.zones if live is not None else {}
    return {
        "hub": hub.info(),
        "zones": {
            zone.subentry_id: {
                # The running zone knows more than what is stored (the dashboard title, for one).
                "config": dict(live_zones[zone.subentry_id].config) if zone.subentry_id in live_zones else dict(zone.data),
                "status": live_zones[zone.subentry_id].status if zone.subentry_id in live_zones else None,
                "reason": live_zones[zone.subentry_id].reason if zone.subentry_id in live_zones else None,
                "source": live_zones[zone.subentry_id].source if zone.subentry_id in live_zones else None,
                "screen": live_zones[zone.subentry_id].screen if zone.subentry_id in live_zones else None,
                "playing": dict(live_zones[zone.subentry_id].policy.playing) if zone.subentry_id in live_zones else None,
            }
            for zone in zones(entry)
        },
    }
