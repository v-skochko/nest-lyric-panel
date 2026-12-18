"""Zone configuration controls on the Home Assistant device page."""
from homeassistant.components.select import SelectEntity
from homeassistant.components.lovelace.const import LOVELACE_DATA
from homeassistant.const import EntityCategory, EVENT_STATE_CHANGED, EVENT_LOVELACE_UPDATED
from homeassistant.core import callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.entity import DeviceInfo
from homeassistant.helpers import entity_registry as er
from .const import DOMAIN
from .entity import SettingsEntity
from .weather import AUTO, NONE as NO_WEATHER, SETTING as WEATHER_SETTING
from .zones import zones, update_zone

NONE = '—'
PLAYER_KEYS = ('primary_player', 'cast_player', 'display')


async def load_views(hass):
    dashboards = hass.data.get(LOVELACE_DATA)
    views = {}
    if dashboards:
        for path, dashboard in dashboards.dashboards.items():
            key = path or 'lovelace'
            if path is None and 'lovelace' in dashboards.dashboards:
                continue
            try:
                config = await dashboard.async_load(False)
            except HomeAssistantError:
                continue
            views[key] = {v['path']: v.get('title') or v['path'] for v in config.get('views', []) if v.get('path')}
    return views


async def async_setup_entry(hass, entry, async_add_entities):
    async_add_entities([WeatherSelect(entry)])
    views = await load_views(hass)
    for sub in zones(entry):
        keys = ['primary_player', 'cast_player', 'display', 'dashboard_path', 'view_path']
        async_add_entities([ZoneSelect(entry, sub, key, views) for key in keys])


class ZoneSelect(SelectEntity):
    _attr_has_entity_name = True
    _attr_entity_category = EntityCategory.CONFIG

    def __init__(self, entry, sub, key, views):
        self.entry, self.sub, self.key, self.views = entry, sub, key, views
        self._attr_translation_key = key
        identifier = sub.data.get('legacy_entry_id', sub.subentry_id)
        self._attr_unique_id = f'{identifier}_{key}'
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, identifier)}, name=sub.title, manufacturer='Nest Lyric Panel', model='Cast zone')

    async def async_added_to_hass(self):
        await super().async_added_to_hass()
        if self.key in PLAYER_KEYS:
            self.async_on_remove(self.hass.bus.async_listen(EVENT_STATE_CHANGED, self._players_changed))
        if self.key in ('dashboard_path', 'view_path'):
            self.async_on_remove(self.hass.bus.async_listen(EVENT_LOVELACE_UPDATED, self._views_changed))

    async def _views_changed(self, _event):
        self.views = await load_views(self.hass)
        self.async_write_ha_state()

    @callback
    def _players_changed(self, event):
        if event.data.get('entity_id', '').startswith('media_player.') and (event.data.get('old_state') is None or event.data.get('new_state') is None):
            self.async_write_ha_state()

    @property
    def options(self):
        data = self.sub.data
        if self.key == 'dashboard_path':
            return sorted(self.views)
        if self.key == 'view_path':
            return sorted(self.views.get(data.get('dashboard_path'), {}))
        players = {s.entity_id for s in self.hass.states.async_all('media_player')}
        if self.key in ('display', 'cast_player'):
            registry = er.async_get(self.hass)
            players = {x for x in players if (entity := registry.async_get(x)) and entity.platform == 'cast'}
        current = self.current_option
        if current and current != NONE:
            players.add(current)
        if self.key == 'cast_player':
            players -= {data.get('display'), data.get('primary_player')}
            return [NONE, *sorted(players)]
        return sorted(players)

    @property
    def current_option(self):
        if self.key == 'cast_player':
            return self.sub.data.get('cast_player') or NONE
        return self.sub.data.get(self.key)

    async def async_select_option(self, option):
        data = dict(self.sub.data)
        if self.key == 'dashboard_path':
            available = self.views.get(option, {})
            if not available:
                raise HomeAssistantError('Dashboard has no selectable views')
            data.update(dashboard_path=option, view_path=next(iter(available)), view_title=next(iter(available.values())))
        elif self.key == 'view_path':
            data.update(view_path=option, view_title=self.views[data['dashboard_path']][option])
        elif self.key == 'cast_player':
            data['cast_player'] = None if option == NONE else option
        else:
            data[self.key] = option
        if data['display'] in (data['primary_player'], data.get('cast_player')):
            raise HomeAssistantError('Display and player must be different entities')
        if data['primary_player'] == data.get('cast_player'):
            raise HomeAssistantError('The player and the Cast player must be different entities')
        if any(other.subentry_id != self.sub.subentry_id and other.data.get('display') == data['display'] for other in zones(self.entry)):
            raise HomeAssistantError('Display already belongs to another zone')
        update_zone(self.hass, self.entry, self.sub.subentry_id, data)


class WeatherSelect(SettingsEntity, SelectEntity):
    """The weather shown under the clock of a station: automatic, none, or one weather entity."""

    _attr_icon = 'mdi:weather-partly-cloudy'

    def __init__(self, entry):
        super().__init__(entry, WEATHER_SETTING, 'Weather')

    async def async_added_to_hass(self):
        await super().async_added_to_hass()
        self.async_on_remove(self.hass.bus.async_listen(EVENT_STATE_CHANGED, self._weather_changed))

    @callback
    def _weather_changed(self, event):
        if event.data.get('entity_id', '').startswith('weather.') and (event.data.get('old_state') is None or event.data.get('new_state') is None):
            self.async_write_ha_state()

    @property
    def options(self):
        entities = {state.entity_id for state in self.hass.states.async_all('weather')}
        current = self.current_option
        if current not in (AUTO, NO_WEATHER):
            entities.add(current)
        return [AUTO, NO_WEATHER, *sorted(entities)]

    @property
    def current_option(self):
        return self.hass.data[DOMAIN].settings.get(WEATHER_SETTING) or AUTO

    async def async_select_option(self, option):
        await self.update_option(option)
