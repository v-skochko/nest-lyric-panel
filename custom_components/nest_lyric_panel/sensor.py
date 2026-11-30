"""State and active player for a Cast zone."""
from homeassistant.components.sensor import SensorDeviceClass, SensorEntity
from homeassistant.helpers.entity import DeviceInfo

from .const import DOMAIN
from .zones import zones


async def async_setup_entry(hass, entry, async_add_entities):
    for subentry in zones(entry):
        zone = entry.runtime_data.zones.get(subentry.subentry_id)
        if zone:
            async_add_entities([ZoneSensor(entry, subentry, zone)])


class ZoneSensor(SensorEntity):
    """Cast status of a zone. Cards use this entity as the zone's address."""

    _attr_has_entity_name = True
    _attr_translation_key = "cast_status"
    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options = ["idle", "cast", "showing", "waiting_retry", "unavailable", "error", "disabled", "close"]
    _attr_should_poll = False

    def __init__(self, entry, subentry, zone):
        self.zone = zone
        self._attr_unique_id = f'{subentry.data.get("legacy_entry_id", subentry.subentry_id)}_cast_status'
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, subentry.data.get("legacy_entry_id", subentry.subentry_id))},
            name=subentry.title,
            manufacturer="Nest Lyric Panel",
            model="Cast zone",
        )

    @property
    def native_value(self):
        return self.zone.status if self.zone.config.get("enabled", True) else "disabled"

    @property
    def extra_state_attributes(self):
        hub = self.zone.hub
        return {
            "active_player": self.zone.source or "",
            "control_player": self.zone.config.get("control_player") or self.zone.config["primary_player"],
            "display": self.zone.display,
            "reason": self.zone.reason,
            "screen": self.zone.screen,
            "screen_version": hub.screen_version(self.zone.target) if hub is not None else None,
        }

    async def async_added_to_hass(self):
        await super().async_added_to_hass()
        self.zone.listeners.add(self.async_write_ha_state)
        if self.zone.hub is not None:
            self.zone.hub.register_zone(self.entity_id, self.zone)

    async def async_will_remove_from_hass(self):
        if self.zone.hub is not None:
            self.zone.hub.unregister_zone(self.entity_id)
        self.zone.listeners.discard(self.async_write_ha_state)
        await super().async_will_remove_from_hass()
