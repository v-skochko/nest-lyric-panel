"""A Cast zone on a real core: the session it follows, showing the panel, and the screen watchdog."""
import pytest
from conftest import player_attributes, settle

from custom_components.nest_lyric_panel import cast_manager
from custom_components.nest_lyric_panel.cast_manager import APP_ID, CastZone

MA, CAST, SCREEN = "media_player.ma", "media_player.cast", "media_player.screen"
SENSOR = "sensor.kitchen_cast_status"


def zone_config(**changes):
    config = {
        "name": "Kitchen",
        "primary_player": MA,
        "cast_player": CAST,
        "display": SCREEN,
        "dashboard_path": "lovelace",
        "dashboard_title": "Overview",
        "view_path": "nest-hub",
        "view_title": "Nest Hub",
        "mute_before_cast": False,
    }
    config.update(changes)
    return config


def panel_showing(hass, shown=True):
    """Set the display's state; like a real display, it keeps its mute setting."""
    current = hass.states.get(SCREEN)
    muted = current.attributes.get("is_volume_muted", False) if current is not None else False
    attributes = {"app_id": APP_ID, "media_title": "Overview: Nest Hub", "is_volume_muted": muted} if shown else {"is_volume_muted": muted}
    hass.states.async_set(SCREEN, "playing" if shown else "idle", attributes)


@pytest.fixture
def services(hass):
    """Record Cast and media player actions; showing a view makes the screen report it."""
    calls = []

    async def show(call):
        calls.append(("show", call.data["entity_id"], call.data["dashboard_path"], call.data["view_path"]))
        panel_showing(hass)

    async def turn_off(call):
        calls.append(("turn_off", call.data["entity_id"]))
        panel_showing(hass, False)

    async def mute(call):
        calls.append(("mute", call.data["is_volume_muted"]))
        state = hass.states.get(SCREEN)
        hass.states.async_set(SCREEN, state.state, {**state.attributes, "is_volume_muted": call.data["is_volume_muted"]})

    hass.services.async_register("cast", "show_lovelace_view", show)
    hass.services.async_register("media_player", "turn_off", turn_off)
    hass.services.async_register("media_player", "volume_mute", mute)
    return calls


@pytest.fixture(autouse=True)
def fast_confirmation(monkeypatch):
    """The waits for the display are not what is tested here."""
    monkeypatch.setattr(cast_manager, "CONFIRM_SECONDS", 0.01)
    monkeypatch.setattr(cast_manager, "MUTE_SETTLE_SECONDS", 0.01)
    monkeypatch.setattr(cast_manager, "UNMUTE_DELAY_SECONDS", 0.01)
    monkeypatch.setattr(cast_manager, "MUTE_CONFIRM_SECONDS", 0.3)


async def started(hass, hub, **changes):
    zone = CastZone(hass, zone_config(**changes), hub)
    zone.start()
    hub.register_zone(SENSOR, zone)
    await settle(0.1)
    return zone


async def test_music_shows_the_panel_and_the_zone_follows_the_cast_session(hass, hub, services):
    panel_showing(hass, False)
    hass.states.async_set(MA, "playing", player_attributes("Song", "Band", position=10))
    zone = await started(hass, hub)
    assert services == [("show", SCREEN, "lovelace", "nest-hub")]
    assert (zone.status, zone.reason) == ("showing", "panel_showing")
    assert zone.source == MA

    hass.states.async_set(CAST, "playing", player_attributes("Song", "Band", position=12, app_name="YouTube Music"))
    await settle(0.1)
    assert zone.source == CAST
    hass.states.async_set(CAST, "buffering", player_attributes("Song", "Band", position=12, app_name="YouTube Music"))
    hass.states.async_set(MA, "playing", player_attributes("Network", "", position=0))
    await settle(0.1)
    assert zone.source == CAST, "a track change never hands the session to the other player"
    hass.states.async_set(CAST, "playing", player_attributes("Song", "Band", position=12, app_name="YouTube Music"))
    await settle(0.1)

    received = []
    hub.tracker_for(SENSOR).subscribe("screen", received.append)
    session = [message for message in received if message["type"] == "state"][-1]["session"]
    assert session["player"] == CAST
    assert not {"source", "control", "volume", "control_state", "seek"} & set(session)
    assert session["position"] == 12
    assert len(services) == 1, "an owned panel is not cast again"


async def test_the_panel_is_closed_some_time_after_the_music_stops_and_never_another_app(hass, hub, services, monkeypatch):
    monkeypatch.setattr(cast_manager.CastPolicy, "decision", lambda self, now, active, available, auto=True: "close" if not self.playing and active else ("showing" if active else "idle"))
    panel_showing(hass)
    zone = await started(hass, hub)
    await zone.evaluate()
    assert services == [("turn_off", SCREEN)]

    services.clear()
    hass.states.async_set(SCREEN, "playing", {"app_id": "CC1AD845", "media_title": "A film"})
    await zone.evaluate()
    assert services == [], "somebody else's app is left alone"


async def test_with_automatic_showing_off_only_the_button_shows_the_panel(hass, hub, services):
    panel_showing(hass, False)
    hass.states.async_set(MA, "playing", player_attributes("Song", "Band"))
    zone = await started(hass, hub, auto_cast=False)
    assert services == [] and (zone.status, zone.reason) == ("idle", "auto_show_off")

    await zone.show()
    assert services == [("show", SCREEN, "lovelace", "nest-hub")]
    assert (zone.status, zone.reason) == ("showing", "panel_showing")
    await zone.evaluate()
    assert len(services) == 1, "a panel shown by hand is not cast again"


async def test_a_panel_removed_by_hand_stays_away_until_playback_starts_anew(hass, hub, services, monkeypatch):
    monkeypatch.setattr(cast_manager, "SCREEN_GRACE_SECONDS", 0)
    monkeypatch.setattr(cast_manager, "SCREEN_SILENCE_SECONDS", 0)
    panel_showing(hass, False)
    hass.states.async_set(MA, "playing", player_attributes("Song", "Band"))
    zone = await started(hass, hub)
    assert zone.status == "showing"

    services.clear()
    await zone.hide()
    assert services == [("turn_off", SCREEN)]
    assert (zone.status, zone.reason) == ("idle", "dismissed")
    for _ in range(3):
        await zone.evaluate()
    assert services == [("turn_off", SCREEN)], "neither the music nor the watchdog brings it back"

    hass.states.async_set(MA, "paused", player_attributes("Song", "Band"))
    await settle(0.05)
    hass.states.async_set(MA, "playing", player_attributes("Next Song", "Band"))
    await settle(0.1)
    assert services[-1] == ("show", SCREEN, "lovelace", "nest-hub") and zone.status == "showing"


async def test_the_button_shows_the_panel_without_music_for_a_while(hass, hub, services):
    panel_showing(hass, False)
    zone = await started(hass, hub)
    assert services == []
    await zone.show()
    assert services == [("show", SCREEN, "lovelace", "nest-hub")] and zone.status == "showing"
    zone.policy.stopped_at -= 1000  # as long as the panel stays after music stops
    await zone.evaluate()
    assert services[-1] == ("turn_off", SCREEN) and zone.policy.manual is False


async def test_mute_before_cast_is_restored_and_an_unknown_mute_state_stops_the_cast(hass, hub, services):
    panel_showing(hass, False)
    hass.states.async_set(MA, "playing", player_attributes("Song", "Band"))
    zone = await started(hass, hub, mute_before_cast=True)
    assert services == [("mute", True), ("show", SCREEN, "lovelace", "nest-hub"), ("mute", False)]
    assert zone.status == "showing"

    services.clear()
    zone.stop()
    hass.states.async_set(SCREEN, "idle", {})  # the display does not say whether it is muted
    second = CastZone(hass, zone_config(mute_before_cast=True), hub)
    second.start()
    await settle(0.1)
    assert services == [] and (second.status, second.reason) == ("error", "mute_unconfirmed")
    second.stop()


async def test_a_display_that_is_off_is_muted_before_the_panel_and_unmuted_after_it_loaded(hass, hub, services, monkeypatch):
    monkeypatch.setattr(cast_manager, "UNMUTE_DELAY_SECONDS", 0.3)
    hass.states.async_set(SCREEN, "off", {})  # off: Home Assistant shows no volume attributes
    hass.states.async_set(MA, "playing", player_attributes("Radio ROKS", None, duration=None))
    zone = await started(hass, hub, mute_before_cast=True)
    assert services == [("mute", True), ("show", SCREEN, "lovelace", "nest-hub")], "muted although the state could not say so"
    assert hass.states.get(SCREEN).attributes["is_volume_muted"] is True, "still muted while the panel plays its start sound"

    await settle(0.4)
    assert services[-1] == ("mute", False)
    assert hass.states.get(SCREEN).attributes["is_volume_muted"] is False
    assert (zone.status, zone.reason) == ("showing", "panel_showing")
    zone.stop()


async def test_a_slow_display_stays_muted_until_it_reports_the_panel(hass, hub, monkeypatch):
    monkeypatch.setattr(cast_manager, "CONFIRM_SECONDS", 2.0)
    calls = []

    async def show(call):
        calls.append("show")

        async def report_later():
            await settle(0.4)  # a display that was off takes a while to load the panel
            calls.append("panel")
            panel_showing(hass)

        hass.async_create_task(report_later())

    async def mute(call):
        calls.append(("mute", call.data["is_volume_muted"]))
        state = hass.states.get(SCREEN)
        hass.states.async_set(SCREEN, state.state, {**state.attributes, "is_volume_muted": call.data["is_volume_muted"]})

    hass.services.async_register("cast", "show_lovelace_view", show)
    hass.services.async_register("media_player", "volume_mute", mute)
    hass.states.async_set(SCREEN, "off", {})
    hass.states.async_set(MA, "playing", player_attributes("Song", "Band"))
    zone = await started(hass, hub, mute_before_cast=True)
    await settle(0.6)
    assert calls == [("mute", True), "show", "panel", ("mute", False)], "the sound comes back only after the panel is there"
    assert (zone.status, zone.reason) == ("showing", "panel_showing")
    zone.stop()


async def test_the_sound_comes_back_when_the_cast_fails_and_an_ignored_unmute_is_sent_again(hass, hub, monkeypatch):
    calls = []
    ignored = {"unmute": 1}

    async def show(call):
        calls.append("show")
        raise RuntimeError("Cast rejected the view")

    async def mute(call):
        wanted = call.data["is_volume_muted"]
        calls.append(("mute", wanted))
        if not wanted and ignored["unmute"]:
            ignored["unmute"] -= 1
            return
        state = hass.states.get(SCREEN)
        hass.states.async_set(SCREEN, state.state, {**state.attributes, "is_volume_muted": wanted})

    hass.services.async_register("cast", "show_lovelace_view", show)
    hass.services.async_register("media_player", "volume_mute", mute)
    hass.states.async_set(SCREEN, "idle", {"is_volume_muted": False})
    hass.states.async_set(MA, "playing", player_attributes("Song", "Band"))
    zone = await started(hass, hub, mute_before_cast=True)
    await settle(0.5)
    assert calls == [("mute", True), "show", ("mute", False), ("mute", False)]
    assert hass.states.get(SCREEN).attributes["is_volume_muted"] is False
    assert (zone.status, zone.reason) == ("error", "cast_request_failed")
    zone.stop()


async def test_a_display_muted_by_somebody_else_stays_muted(hass, hub, services):
    hass.states.async_set(SCREEN, "idle", {"is_volume_muted": True})
    hass.states.async_set(MA, "playing", player_attributes("Song", "Band"))
    zone = await started(hass, hub, mute_before_cast=True)
    assert services == [("show", SCREEN, "lovelace", "nest-hub")]
    assert hass.states.get(SCREEN).attributes["is_volume_muted"] is True
    zone.stop()


async def test_watchdog_shows_the_panel_again_when_its_card_goes_silent(hass, hub, services, monkeypatch):
    for name, value in (("SCREEN_GRACE_SECONDS", 0.05), ("SCREEN_SILENCE_SECONDS", 0.1), ("SCREEN_RECAST_MIN_SECONDS", 0.05), ("SCREEN_RECAST_BACKOFF_SECONDS", 5.0)):
        monkeypatch.setattr(cast_manager, name, value)
    panel_showing(hass)
    hass.states.async_set(MA, "playing", player_attributes("Song", "Band"))
    zone = await started(hass, hub)
    assert services == [] and zone.status == "showing"

    # The card on the Cast screen connects and reports.
    cast_user = type("User", (), {"name": "Home Assistant Cast", "system_generated": True})()
    hub.client_connected(
        "screen-client-1",
        SENSOR,
        cast_user,
        {"version": "0.11.0", "ua": "Mozilla/5.0 (X11; Linux aarch64) CrKey/1.56", "viewport": [1024, 600], "pixel_ratio": 2, "pointer": "none", "touch_points": 0, "load_ms": [812.4, 2950.2], "junk": "x" * 5000},
    )
    await zone.evaluate()
    assert zone.screen == "ok" and hub.screen_version(SENSOR) == "0.11.0"
    told = hub.clients["screen-client-1"].info()
    assert (told["pixel_ratio"], told["pointer"], told["touch_points"], told["load_ms"]) == (2.0, "none", 0, [812, 2950]), "diagnostics say why a screen hides its buttons and how long it loaded"
    assert "junk" not in told
    assert hub.client_report("screen-client-1", {"visible": True, "track": "band|song", "errors": []}) is True

    await settle(0.2)  # ... and then stays silent for longer than allowed
    await zone.evaluate()
    assert services == [("turn_off", SCREEN), ("show", SCREEN, "lovelace", "nest-hub")], "closed and started again, so the page really reloads"
    assert zone.recasts == 1 and zone.screen == "silent" and zone.status == "showing"

    hub.client_report("screen-client-1", {"visible": True})
    assert (zone.screen, zone.recasts, zone.reason) == ("ok", 0, "panel_showing"), "a report ends the alarm"
    await zone.evaluate()
    assert len(services) == 2


async def test_watchdog_can_be_switched_off_and_ignores_ordinary_browsers(hass, hub, services, monkeypatch):
    for name in ("SCREEN_GRACE_SECONDS", "SCREEN_SILENCE_SECONDS", "SCREEN_RECAST_MIN_SECONDS"):
        monkeypatch.setattr(cast_manager, name, 0.02)
    panel_showing(hass)
    hass.states.async_set(MA, "playing", player_attributes("Song", "Band"))
    zone = await started(hass, hub, screen_watchdog=False)
    hub.client_connected("screen-client-1", SENSOR, None, {"version": "0.11.0", "ua": "CrKey/1.56"})
    await settle(0.1)
    await zone.evaluate()
    assert services == [], "switched off for this zone"

    zone.config["screen_watchdog"] = True
    hub._screen_seen.clear()
    hub.client_connected("laptop-client-1", SENSOR, type("User", (), {"name": "Vasyl", "system_generated": False})(), {"version": "0.11.0", "ua": "Mozilla/5.0 Chrome/140"})
    assert hub.screen_silence(SENSOR) is None, "a dashboard opened on a laptop is not the zone's screen"
    assert hub.client_report("unknown-client", {}) is False


async def test_watchdog_gives_up_when_no_card_ever_reports(hass, hub, services, monkeypatch):
    for name in ("SCREEN_GRACE_SECONDS", "SCREEN_SILENCE_SECONDS", "SCREEN_RECAST_MIN_SECONDS"):
        monkeypatch.setattr(cast_manager, name, 0.01)
    monkeypatch.setattr(cast_manager, "SCREEN_RECAST_ATTEMPTS", 2)
    panel_showing(hass)
    hass.states.async_set(MA, "playing", player_attributes("Song", "Band"))
    zone = await started(hass, hub)
    for _ in range(6):
        await settle(0.05)
        await zone.evaluate()
    assert [call[0] for call in services] == ["turn_off", "show", "turn_off", "show"], "a view without a card bound to this zone is not restarted forever"
    assert (zone.status, zone.reason, zone.screen) == ("showing", "screen_not_reporting", "unknown")


async def test_a_stopped_zone_does_nothing(hass, hub, services):
    panel_showing(hass, False)
    zone = await started(hass, hub)
    zone.stop()
    hub.unregister_zone(SENSOR)
    hass.states.async_set(MA, "playing", player_attributes("Song", "Band"))
    await settle(0.1)
    assert services == [] and hub.tracker_for(SENSOR) is None


async def test_a_failing_cast_request_is_logged_once_per_streak(hass, hub, caplog):
    async def refuse(call):
        raise RuntimeError("no HTTPS address for Cast")

    hass.services.async_register("cast", "show_lovelace_view", refuse)
    panel_showing(hass, False)
    zone = CastZone(hass, zone_config(), hub)
    zone.policy.update_source(MA, True, 1.0)
    for _ in range(3):
        await zone._cast(hass.states.get(SCREEN))
    assert (zone.status, zone.reason, zone.cast_failures) == ("error", "cast_request_failed", 3)
    assert len([record for record in caplog.records if record.levelname == "ERROR" and "Cast failed" in record.getMessage()]) == 1
