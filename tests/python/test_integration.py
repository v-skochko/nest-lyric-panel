"""The parts that talk to Home Assistant: WebSocket commands, card delivery, clean-up and the zone flow."""
from types import MappingProxyType, SimpleNamespace

import pytest
from conftest import player_attributes, settle
from test_tracker import play

from homeassistant.config_entries import SOURCE_USER, ConfigEntry
from homeassistant.helpers import entity_registry as er

from custom_components.nest_lyric_panel import _remove_orphaned_entities, frontend, websocket
from custom_components.nest_lyric_panel.config_flow import CastZoneFlow, _valid_url
from custom_components.nest_lyric_panel.const import DOMAIN, VERSION

PLAYER = "media_player.single"
CLIENT = "0123456789abcdef01234567"


class Connection:
    """What a WebSocket handler needs from a connection."""

    def __init__(self, user=None):
        self.user = user
        self.results, self.errors, self.events, self.subscriptions = [], [], [], {}

    def send_result(self, message_id, result=None):
        self.results.append((message_id, result))

    def send_error(self, message_id, code, text):
        self.errors.append((message_id, code))

    def send_message(self, message):
        self.events.append(message["event"])


def subscribe(hass, connection, message_id=5, **changes):
    message = {"id": message_id, "type": "nest_lyric_panel/subscribe", "target": PLAYER, "client_id": CLIENT, "client": {"version": VERSION, "ua": "Mozilla/5.0 CrKey/1.56", "viewport": [1024, 600]}}
    message.update(changes)
    websocket.ws_subscribe(hass, connection, websocket.ws_subscribe._ws_schema(message))


def report(hass, connection, **fields):
    message = {"id": 9, "type": "nest_lyric_panel/report", "client_id": CLIENT, **fields}
    websocket.ws_report(hass, connection, websocket.ws_report._ws_schema(message))
    return connection.results[-1][1]


async def test_subscribe_streams_the_snapshot_and_report_keeps_the_screen_known(hass, hub):
    hass.data[DOMAIN] = hub
    play(hass, "Blue Lake")
    connection = Connection(SimpleNamespace(name="Vasyl", system_generated=False))
    subscribe(hass, connection)
    assert connection.results == [(5, {"version": VERSION, "report_seconds": 10})], "the result comes before any event"
    assert [event["type"] for event in connection.events] == ["lyrics", "state"]
    assert connection.events[1]["version"] == VERSION

    client = hub.clients[CLIENT]
    assert (client.target, client.version, client.cast, client.viewport, client.user) == (PLAYER, VERSION, True, [1024, 600], "Vasyl")
    assert report(hass, connection, visible=True, track="first band|blue lake", errors=["Something failed in the card"]) == {"known": True, "version": VERSION}
    info = hub.info()["screens"][CLIENT]
    assert (info["visible"], info["track"], info["reports"], info["errors"]) == (True, "first band|blue lake", 1, ["Something failed in the card"])

    connection.subscriptions[5]()  # the card went away
    assert CLIENT not in hub.clients
    assert report(hass, connection) == {"known": False, "version": VERSION}, "an unknown screen is told to subscribe again"
    play(hass, "Green Hill")
    await settle()
    assert not any(event.get("track") and event["track"]["title"] == "Green Hill" for event in connection.events if event["type"] == "state")


async def test_subscribe_rejects_unknown_targets_and_malformed_messages(hass, hub):
    hass.data[DOMAIN] = hub
    connection = Connection()
    subscribe(hass, connection, target="sensor.no_such_zone")
    assert connection.errors == [(5, "not_found")] and connection.events == [] and hub.clients == {}
    for broken in ({"target": "not an entity"}, {"client_id": "short"}, {"client": "browser"}):
        with pytest.raises(Exception):  # noqa: B017, PT011 - any schema error will do
            subscribe(hass, Connection(), **broken)
    with pytest.raises(Exception):  # noqa: B017, PT011
        report(hass, Connection(), errors=["x"] * 6)


class Resources:
    """The Lovelace resource collection, reduced to what the integration uses."""

    def __init__(self, *urls):
        self.items = [{"id": f"id{index}", "type": "module", "url": url} for index, url in enumerate(urls)]
        self.fail = False

    async def async_get_info(self):
        if self.fail:
            raise RuntimeError("collection is broken")
        return {"resources": len(self.items)}

    def async_items(self):
        return list(self.items)

    async def async_create_item(self, data):
        self.items.append({"id": f"id{len(self.items)}", "type": data["res_type"], "url": data["url"]})

    async def async_update_item(self, item_id, updates):
        next(item for item in self.items if item["id"] == item_id).update(updates)

    async def async_delete_item(self, item_id):
        self.items = [item for item in self.items if item["id"] != item_id]

    @property
    def urls(self):
        return [item["url"] for item in self.items]


def lovelace(hass, resources, mode="storage"):
    from homeassistant.components.lovelace.const import LOVELACE_DATA

    hass.data[LOVELACE_DATA] = SimpleNamespace(resource_mode=mode, resources=resources, dashboards={})


async def test_the_dashboard_resource_is_created_updated_and_removed_by_the_integration(hass):
    current = f"/nest_lyric_panel/nest-lyric-display.js?v={VERSION}"
    other = "/local/some-other-card.js?v=2"
    assert await frontend.async_register_resource(hass) == "lovelace_not_loaded"

    fresh = Resources(other)
    lovelace(hass, fresh)
    assert await frontend.async_register_resource(hass) == "created"
    assert fresh.urls == [other, current]
    assert await frontend.async_register_resource(hass) == "current"

    old = Resources(other, "/nest_lyric_panel/nest-lyric-display.js?v=0.10.8-20261129")
    lovelace(hass, old)
    assert await frontend.async_register_resource(hass) == "updated"
    assert old.urls == [other, current], "the hand-made resource of an older version is taken over, not duplicated"

    legacy = Resources("/nest_lyric_panel/nest-lyric-panel.js?v=0.9.0")
    lovelace(hass, legacy)
    assert await frontend.async_register_resource(hass) == "updated" and legacy.urls == [current]

    lovelace(hass, old, mode="yaml")
    assert await frontend.async_register_resource(hass) == "yaml_mode"

    broken = Resources()
    broken.fail = True
    lovelace(hass, broken)
    assert await frontend.async_register_resource(hass) == "failed", "the manual resource stays the fallback"

    lovelace(hass, old)
    await frontend.async_remove_resource(hass)
    assert old.urls == [other]


async def test_the_stable_address_registers_the_cards_and_loads_the_versioned_files_in_parallel(hass, hub):
    from homeassistant.components.http import KEY_HASS

    response = await frontend.EntryModuleView().get(SimpleNamespace())
    assert response.text == f'import "/nest_lyric_panel/v/{VERSION}/nest-lyric-display.js";\n', "before setup: the plain import"

    frontend._shell = frontend.shell_module()
    response = await frontend.EntryModuleView().get(SimpleNamespace())
    body = response.text
    assert f"const BASE = '/nest_lyric_panel/v/{VERSION}';" in body and "__" not in body.split("const started")[0].split("*/")[1]
    assert '"nest-lyric-display.js", "src/clock.js"' in body and '"src/display-card.js"' in body, "every file is listed for parallel loading"
    assert "customElements.define(tag, shell(view, lyricsOnly))" in body and "'nest-lyric-panel-card'" in body
    assert response.content_type == "text/javascript" and "no-store" in response.headers["Cache-Control"]
    assert frontend.EntryModuleView.extra_urls == ["/nest_lyric_panel/nest-lyric-panel.js", "/nest_lyric_panel/nest-lyric-editor.js"], "addresses cached by old screens still load the current card"

    hass.data[DOMAIN] = hub
    request = SimpleNamespace(app={KEY_HASS: hass})
    artwork = hub.artwork.put(b"cover bytes", "image/png")
    found = await frontend.ArtworkView().get(request, artwork.art_id)
    assert (found.status, found.body, found.content_type) == (200, b"cover bytes", "image/png")
    assert (await frontend.ArtworkView().get(request, "unknown")).status == 404


def config_entry(**data):
    return ConfigEntry(
        data=data,
        discovery_keys=MappingProxyType({}),
        domain=DOMAIN,
        minor_version=1,
        options={},
        source=SOURCE_USER,
        subentries_data=None,
        title="Nest Lyric Panel",
        unique_id=DOMAIN,
        version=1,
    )


async def test_entities_of_removed_platforms_are_cleaned_up(hass):
    entry = config_entry()
    hass.config_entries._entries[entry.entry_id] = entry
    registry = er.async_get(hass)
    stale = registry.async_get_or_create("text", DOMAIN, "translation_url", config_entry=entry)
    kept = registry.async_get_or_create("number", DOMAIN, "sync_offset", config_entry=entry)
    foreign = registry.async_get_or_create("text", "other_integration", "something")
    _remove_orphaned_entities(hass, entry)
    assert registry.async_get(stale.entity_id) is None
    assert registry.async_get(kept.entity_id) is not None and registry.async_get(foreign.entity_id) is not None


class Dashboard:
    config = {"title": "Overview"}

    def __init__(self, views):
        self.views = views

    async def async_load(self, force):
        return {"views": self.views}


def zone_flow(hass, entry, views=({"path": "nest-hub", "title": "Nest Hub"}, {"title": "No path"})):
    from homeassistant.components.lovelace.const import LOVELACE_DATA

    hass.data[LOVELACE_DATA] = SimpleNamespace(dashboards={"lovelace": Dashboard(list(views))}, resource_mode="storage", resources=Resources())
    hass.config_entries._entries[entry.entry_id] = entry
    flow = CastZoneFlow()
    flow.hass = hass
    flow.handler = (entry.entry_id, "cast_zone")
    flow.flow_id = "test-flow"
    flow.context = {"source": SOURCE_USER}
    return flow


ZONE = {"name": "Kitchen", "primary_player": "media_player.ma", "display": "media_player.screen", "dashboard_path": "lovelace"}


async def test_zone_flow_creates_a_zone_and_keeps_the_two_extra_player_slots(hass):
    flow = zone_flow(hass, config_entry())
    assert (await flow.async_step_user())["type"] == "form"
    step = await flow.async_step_user({**ZONE, "additional_player_2": "media_player.cast"})
    assert step["step_id"] == "view"
    result = await flow.async_step_view({"view_path": "nest-hub"})
    assert (result["type"], result["title"], result["unique_id"]) == ("create_entry", "Kitchen", "media_player.screen")
    assert result["data"]["view_title"] == "Nest Hub"
    assert result["data"]["additional_player_slots"] == [None, "media_player.cast"]
    assert result["data"]["additional_players"] == ["media_player.cast"]


async def test_zone_flow_rejects_conflicting_players_and_missing_views(hass):
    taken = config_entry(zones={"z1": {"name": "TV", "display": "media_player.screen"}})
    flow = zone_flow(hass, taken)
    assert (await flow.async_step_user(dict(ZONE)))["errors"] == {"display": "display_in_use"}

    flow = zone_flow(hass, config_entry())
    assert (await flow.async_step_user({**ZONE, "additional_player_1": "media_player.ma"}))["errors"] == {"base": "duplicate_player"}
    assert (await flow.async_step_user({**ZONE, "additional_player_1": "media_player.screen"}))["errors"] == {"display": "source_is_display"}
    await flow.async_step_user(dict(ZONE))
    assert (await flow.async_step_view({"view_path": "gone"}))["errors"] == {"base": "invalid_view"}

    flow = zone_flow(hass, config_entry(), views=({"title": "No path"},))
    await flow.async_step_user(dict(ZONE))
    assert (await flow.async_step_view())["reason"] == "no_views"


def test_translation_endpoint_addresses():
    assert _valid_url("") and _valid_url("http://192.168.1.2:5002/translate") and _valid_url("https://translator.test/api")
    for bad in ("ftp://host/x", "http://user:secret@host/x", "http://host/x#part", "host/translate", "http://"):
        assert not _valid_url(bad), bad


async def test_zone_snapshot_uses_the_roles_of_the_zone(hass, hub):
    """A Cast zone hands the same snapshot to every screen that names its status sensor."""
    from custom_components.nest_lyric_panel.cast_manager import CastZone

    hass.data[DOMAIN] = hub
    hass.states.async_set("media_player.wiim", "playing", player_attributes("Audible Song", "Band"))
    hass.states.async_set("media_player.cast", "playing", player_attributes("Audible Song", "Band", app_name="YouTube Music", position=7))
    zone = CastZone(hass, {"name": "Kitchen", "primary_player": "media_player.ma", "additional_players": ["media_player.cast"], "control_player": "media_player.wiim", "display": "media_player.screen", "dashboard_path": "lovelace", "view_path": "nest-hub", "view_title": "Nest Hub", "enabled": False}, hub)
    zone.policy.update_source("media_player.cast", True, 1.0)
    zone.select_source(2.0)
    hub.register_zone("sensor.kitchen_cast_status", zone)
    connection = Connection()
    subscribe(hass, connection, target="sensor.kitchen_cast_status")
    session = connection.events[-1]["session"]
    assert (session["source"], session["control"], session["seek"], session["position"]) == ("media_player.cast", "media_player.wiim", "media_player.cast", 7)


async def test_screens_of_a_zone_survive_its_reload(hass, hub):
    """Changing any zone setting reloads the entry: a new zone object and a new tracker appear."""
    from custom_components.nest_lyric_panel.cast_manager import CastZone

    config = {"name": "Kitchen", "primary_player": "media_player.ma", "display": "media_player.screen", "dashboard_path": "lovelace", "view_path": "nest-hub", "view_title": "Nest Hub", "enabled": False}
    target = "sensor.kitchen_cast_status"
    hass.data[DOMAIN] = hub
    hass.states.async_set("media_player.ma", "playing", player_attributes("Blue Lake", "First Band"))

    def zone():
        created = CastZone(hass, dict(config), hub)
        created.policy.update_source("media_player.ma", True, 1.0)
        created.select_source(2.0)
        return created

    hub.register_zone(target, zone())
    connection = Connection()
    subscribe(hass, connection, target=target)
    before = len(connection.events)
    assert connection.events[-1]["track"]["title"] == "Blue Lake"

    hub.unregister_zone(target)
    hass.states.async_set("media_player.ma", "playing", player_attributes("Green Hill", "First Band"))
    hub.register_zone(target, zone())
    await settle()
    assert len(connection.events) > before, "the screen is handed to the new tracker"
    assert [event for event in connection.events if event["type"] == "state"][-1]["track"]["title"] == "Green Hill"

    connection.subscriptions[5]()
    seen = len(connection.events)
    hass.states.async_set("media_player.ma", "playing", player_attributes("Third Song", "First Band"))
    hub.zones[target].notify()
    await settle()
    assert len(connection.events) == seen and hub.trackers[target].subscriber_count == 0 and hub._subscriptions == {}
