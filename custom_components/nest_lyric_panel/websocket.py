"""WebSocket API used by the cards."""
from __future__ import annotations

from typing import Any

import probatio as vol

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv

from .const import CLIENT_REPORT_SECONDS, DOMAIN, VERSION

_CLIENT_ID = vol.All(str, vol.Length(min=8, max=64))


@websocket_api.websocket_command(
    {
        vol.Required("type"): "nest_lyric_panel/subscribe",
        vol.Required("target"): cv.entity_id,
        vol.Required("client_id"): _CLIENT_ID,
        vol.Optional("client", default=dict): dict,
    }
)
@callback
def ws_subscribe(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Stream the snapshot of a Cast zone or a media player to one card."""
    hub = hass.data[DOMAIN]
    if hub.tracker_for(msg["target"]) is None:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "Unknown zone or media player")
        return
    client_id = msg["client_id"]
    hub.client_connected(client_id, msg["target"], connection.user, msg["client"])

    @callback
    def send(message: dict[str, Any]) -> None:
        connection.send_message(websocket_api.event_message(msg["id"], message))

    # The result goes first: the frontend only listens for events after it.
    connection.send_result(msg["id"], {"version": VERSION, "report_seconds": CLIENT_REPORT_SECONDS})
    unsubscribe = hub.subscribe(msg["target"], (connection, msg["id"]), send)

    @callback
    def closed() -> None:
        if unsubscribe is not None:
            unsubscribe()
        hub.client_gone(client_id)

    connection.subscriptions[msg["id"]] = closed


@websocket_api.websocket_command(
    {
        vol.Required("type"): "nest_lyric_panel/report",
        vol.Required("client_id"): _CLIENT_ID,
        vol.Optional("visible"): bool,
        vol.Optional("track"): vol.Any(None, vol.All(str, vol.Length(max=400))),
        vol.Optional("errors", default=list): vol.All([vol.All(str, vol.Length(max=600))], vol.Length(max=5)),
    }
)
@callback
def ws_report(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """A screen's heartbeat: proof that the card is alive, plus any errors it saw."""
    known = hass.data[DOMAIN].client_report(msg["client_id"], msg)
    connection.send_result(msg["id"], {"known": known, "version": VERSION})


@callback
def async_register(hass: HomeAssistant) -> None:
    websocket_api.async_register_command(hass, ws_subscribe)
    websocket_api.async_register_command(hass, ws_report)
