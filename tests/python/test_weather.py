"""The weather under the clock of a station: which entity, what is sent, today's low and high."""
import datetime

from conftest import settle

from homeassistant.core import SupportsResponse
from homeassistant.util import dt as dt_util

PLAYER = "media_player.single"


def weather(hass, entity="weather.home", state="cloudy", temperature=-2.6, features=3):
    hass.states.async_set(entity, state, {"temperature": temperature, "temperature_unit": "°C", "supported_features": features})


def forecasts(hass, daily=None, hourly=None):
    asked = []

    async def handler(call):
        asked.append(call.data["type"])
        entries = daily if call.data["type"] == "daily" else hourly
        entities = call.data["entity_id"]
        return {entity: {"forecast": entries or []} for entity in ([entities] if isinstance(entities, str) else entities)}

    hass.services.async_register("weather", "get_forecasts", handler, supports_response=SupportsResponse.ONLY)
    return asked


def at(hours):
    return (dt_util.now().replace(hour=0, minute=0, second=0, microsecond=0) + datetime.timedelta(hours=hours)).isoformat()


async def test_the_first_working_weather_entity_is_sent_with_today_low_and_high(hass, hub):
    forecasts(hass, daily=[{"datetime": at(12), "temperature": -0.6, "templow": -6.4}, {"datetime": at(36), "temperature": 3, "templow": 0}])
    hass.states.async_set("weather.broken", "unavailable", {})
    weather(hass)
    messages = []
    hub.tracker_for(PLAYER).subscribe(object(), messages.append)
    await settle(0.3)
    assert messages[-1]["weather"] == {"entity": "weather.home", "condition": "cloudy", "temperature": -3, "unit": "°C", "low": -6, "high": -1}

    weather(hass, state="snowy", temperature=-4)
    await settle(0.1)
    assert (messages[-1]["weather"]["condition"], messages[-1]["weather"]["temperature"]) == ("snowy", -4), "a new state is sent at once"


async def test_none_sends_no_weather_and_a_chosen_entity_wins_over_auto(hass, hub):
    forecasts(hass, daily=[])
    weather(hass)
    weather(hass, entity="weather.cottage", state="sunny", temperature=20)
    messages = []
    hub.tracker_for(PLAYER).subscribe(object(), messages.append)
    await settle(0.3)
    assert messages[-1]["weather"]["entity"] == "weather.cottage", "auto takes the first by name"

    await hub.async_update_settings({"weather_entity": "weather.home"})
    await settle(0.3)
    assert messages[-1]["weather"]["entity"] == "weather.home"
    assert (messages[-1]["weather"]["low"], messages[-1]["weather"]["high"]) == (None, None), "no forecast: only the weather now"

    await hub.async_update_settings({"weather_entity": "none"})
    await settle(0.1)
    assert messages[-1]["weather"] is None


async def test_without_a_daily_forecast_the_hours_of_today_give_low_and_high(hass, hub):
    asked = forecasts(hass, hourly=[{"datetime": at(23), "temperature": -7}, {"datetime": at(30), "temperature": -12}])
    weather(hass, temperature=1, features=2)
    messages = []
    hub.tracker_for(PLAYER).subscribe(object(), messages.append)
    await settle(0.3)
    assert asked == ["hourly"]
    assert (messages[-1]["weather"]["low"], messages[-1]["weather"]["high"]) == (-7, 1), "tomorrow's hours do not count, the temperature now does"


async def test_no_weather_entity_sends_nothing(hass, hub):
    messages = []
    hub.tracker_for(PLAYER).subscribe(object(), messages.append)
    await settle(0.1)
    assert messages[-1]["weather"] is None
