"""Shared configuration entities for the integration's virtual device."""
from homeassistant.const import EntityCategory
from homeassistant.core import callback

from .const import DOMAIN, EVENT_SETTINGS_CHANGED


class SettingsEntity:
    _attr_has_entity_name = True
    _attr_entity_category = EntityCategory.CONFIG

    def __init__(self, entry, key, name):
        self.entry = entry
        self.key = key
        self._attr_translation_key = key
        self._attr_unique_id = f"{entry.entry_id}_{key}"

    async def async_added_to_hass(self):
        await super().async_added_to_hass()
        self.async_on_remove(self.hass.bus.async_listen(EVENT_SETTINGS_CHANGED, self._settings_changed))

    @callback
    def _settings_changed(self, event):
        self.async_write_ha_state()

    async def update_option(self, value):
        await self.hass.data[DOMAIN].async_update_settings({self.key: value})
