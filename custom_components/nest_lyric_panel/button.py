"""Show or put away the panel of a zone by hand."""
from homeassistant.components.button import ButtonEntity
from homeassistant.helpers.entity import DeviceInfo

from .const import DOMAIN
from .zones import zones


async def async_setup_entry(hass, entry, async_add_entities):
    async_add_entities(
        ZoneButton(subentry, zone, key)
        for subentry in zones(entry)
        if (zone := entry.runtime_data.zones.get(subentry.subentry_id))
        for key in ("show_panel", "hide_panel")
    )


class ZoneButton(ButtonEntity):
    _attr_has_entity_name = True

    def __init__(self, subentry, zone, key):
        self.zone, self.key = zone, key
        identifier = subentry.data.get("legacy_entry_id", subentry.subentry_id)
        self._attr_translation_key = key
        self._attr_unique_id = f"{identifier}_{key}"
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, identifier)}, name=subentry.title, manufacturer="Nest Lyric Panel", model="Cast zone")

    async def async_press(self) -> None:
        await (self.zone.show() if self.key == "show_panel" else self.zone.hide())
