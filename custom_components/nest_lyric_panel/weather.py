"""The weather outside, from a weather entity of Home Assistant, for the clock of a station."""
from __future__ import annotations

import datetime
import logging
from collections.abc import Callable
from typing import Any

from homeassistant.const import EVENT_STATE_CHANGED, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.helpers.event import async_call_later, async_track_time_interval
from homeassistant.util import dt as dt_util

_LOGGER = logging.getLogger(__name__)

AUTO = "auto"
NONE = "none"
SETTING = "weather_entity"
FORECAST_MINUTES = 30
FORECAST_DEBOUNCE_SECONDS = 2.0
# Weather entity features: which forecasts it can give.
FORECAST_DAILY = 1
FORECAST_HOURLY = 2
FORECAST_TWICE_DAILY = 4


def _number(value: Any) -> int | None:
    try:
        return round(float(value))
    except (TypeError, ValueError):
        return None


class WeatherService:
    """Follows one weather entity and today's lowest and highest temperature."""

    def __init__(self, hass: HomeAssistant, settings: Callable[[], dict[str, Any]], changed: Callable[[], None]) -> None:
        self.hass = hass
        self._settings = settings
        self._changed = changed
        self._unsubscribe: list[Callable[[], None]] = []
        self._debounce: Callable[[], None] | None = None
        self._today: tuple[str, int | None, int | None] | None = None
        self._forecast_of: str | None = None
        self._last: dict[str, Any] | None = None

    # -- life --------------------------------------------------------------

    @callback
    def start(self) -> None:
        if self._unsubscribe:
            return
        self._unsubscribe.append(self.hass.bus.async_listen(EVENT_STATE_CHANGED, self._state_changed))
        self._unsubscribe.append(
            async_track_time_interval(self.hass, self._interval, datetime.timedelta(minutes=FORECAST_MINUTES), cancel_on_shutdown=True)
        )
        self._schedule_forecast(0)

    @callback
    def stop(self) -> None:
        for unsubscribe in self._unsubscribe:
            unsubscribe()
        self._unsubscribe.clear()
        if self._debounce:
            self._debounce()
            self._debounce = None

    @callback
    def settings_changed(self) -> None:
        if self._forecast_of != self.entity_id():
            self._today = None
            self._schedule_forecast(0)
        self._publish()

    # -- what is shown -----------------------------------------------------

    def entity_id(self) -> str | None:
        """The entity to show: the one chosen, or with "auto" the first that works."""
        chosen = self._settings().get(SETTING) or AUTO
        if chosen == NONE:
            return None
        if chosen != AUTO:
            return chosen
        states = sorted(self.hass.states.async_all("weather"), key=lambda state: state.entity_id)
        working = [state for state in states if state.state not in (STATE_UNAVAILABLE, STATE_UNKNOWN)]
        return (working or states)[0].entity_id if states else None

    def payload(self) -> dict[str, Any] | None:
        entity_id = self.entity_id()
        state = self.hass.states.get(entity_id) if entity_id else None
        if state is None or state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN):
            return None
        attributes = state.attributes
        temperature = _number(attributes.get("temperature"))
        today = self._today if self._today and self._today[0] == entity_id else None
        return {
            "entity": entity_id,
            "condition": state.state,
            "temperature": temperature,
            "unit": attributes.get("temperature_unit") or self.hass.config.units.temperature_unit,
            "low": today[1] if today else None,
            "high": today[2] if today else None,
        }

    @callback
    def _publish(self) -> None:
        payload = self.payload()
        if payload != self._last:
            self._last = payload
            self._changed()

    # -- events ------------------------------------------------------------

    @callback
    def _state_changed(self, event: Event) -> None:
        entity_id = event.data.get("entity_id", "")
        if not entity_id.startswith("weather."):
            return
        shown = self.entity_id()
        if shown != self._forecast_of:
            self._today = None
            self._schedule_forecast(FORECAST_DEBOUNCE_SECONDS)
        elif entity_id == shown:
            # A weather entity updates its forecast together with its state.
            self._schedule_forecast(FORECAST_DEBOUNCE_SECONDS)
        self._publish()

    @callback
    def _interval(self, _now: Any) -> None:
        self._schedule_forecast(0)

    @callback
    def _schedule_forecast(self, delay: float) -> None:
        if self._debounce:
            self._debounce()

        @callback
        def run(_now: Any) -> None:
            self._debounce = None
            self.hass.async_create_background_task(self._async_forecast(), "nest_lyric_panel weather forecast")

        self._debounce = async_call_later(self.hass, delay, run)

    # -- forecast ----------------------------------------------------------

    async def _async_forecast(self) -> None:
        entity_id = self.entity_id()
        self._forecast_of = entity_id
        if entity_id is None:
            self._today = None
            self._publish()
            return
        state = self.hass.states.get(entity_id)
        features = int(state.attributes.get("supported_features") or 0) if state else 0
        today: tuple[int | None, int | None] | None = None
        try:
            if features & (FORECAST_DAILY | FORECAST_TWICE_DAILY):
                kind = "daily" if features & FORECAST_DAILY else "twice_daily"
                today = self._from_days(await self._forecasts(entity_id, kind))
            if today is None and features & FORECAST_HOURLY:
                today = self._from_hours(await self._forecasts(entity_id, "hourly"), state)
        except Exception:  # noqa: BLE001 - the clock shows the weather without the forecast
            _LOGGER.debug("No forecast from %s", entity_id, exc_info=True)
        if self.entity_id() != entity_id:
            return
        self._today = (entity_id, *today) if today else None
        self._publish()

    async def _forecasts(self, entity_id: str, kind: str) -> list[dict[str, Any]]:
        response = await self.hass.services.async_call(
            "weather", "get_forecasts", {"entity_id": entity_id, "type": kind}, blocking=True, return_response=True
        )
        return list(((response or {}).get(entity_id) or {}).get("forecast") or [])

    def _local_date(self, entry: dict[str, Any]) -> Any:
        moment = dt_util.parse_datetime(str(entry.get("datetime") or ""))
        return dt_util.as_local(moment).date() if moment else None

    def _from_days(self, forecast: list[dict[str, Any]]) -> tuple[int | None, int | None] | None:
        today = dt_util.now().date()
        entries = [entry for entry in forecast if self._local_date(entry) == today] or forecast[:1]
        highs = [value for entry in entries if (value := _number(entry.get("temperature"))) is not None]
        lows = [value for entry in entries if (value := _number(entry.get("templow"))) is not None]
        if not highs or not lows:
            return None
        return min(lows), max(highs)

    def _from_hours(self, forecast: list[dict[str, Any]], state: Any) -> tuple[int | None, int | None] | None:
        today = dt_util.now().date()
        values = [value for entry in forecast if self._local_date(entry) == today and (value := _number(entry.get("temperature"))) is not None]
        if not values:
            return None
        current = _number(state.attributes.get("temperature")) if state else None
        if current is not None:
            values.append(current)
        return min(values), max(values)
