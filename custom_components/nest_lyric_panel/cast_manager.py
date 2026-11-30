"""Lifecycle and Cast controls for configured zones."""
from __future__ import annotations

import asyncio
import logging
import time
from datetime import timedelta
from typing import TYPE_CHECKING, Any

from homeassistant.helpers.event import async_track_state_change_event, async_track_time_interval

from .cast_policy import CastPolicy
from .const import (
    SCREEN_GRACE_SECONDS,
    SCREEN_RECAST_ATTEMPTS,
    SCREEN_RECAST_BACKOFF_SECONDS,
    SCREEN_RECAST_MIN_SECONDS,
    SCREEN_SILENCE_SECONDS,
)
from .session import SourceSelector

if TYPE_CHECKING:
    from .hub import PanelHub

_LOGGER = logging.getLogger(__name__)
APP_ID = "A078F6B0"
# How long a display gets to report the view after Cast accepted the request.
CONFIRM_SECONDS = 3.0
# How long a display gets to close the panel before it is started again.
RELAUNCH_SECONDS = 5.0

_REASONS = {
    "idle": "waiting_for_playback",
    "unavailable": "display_unavailable",
    "cast": "starting_cast",
    "recast": "restarting_screen",
    "waiting_retry": "waiting_to_retry",
    "showing": "panel_showing",
    "close": "closing_panel",
}
_STICKY_FAILURES = ("mute_unconfirmed", "cast_request_failed", "cast_not_confirmed")


class CastZone:
    """One room: its sources, its screen and the session shown on it."""

    def __init__(self, hass: Any, config: dict, hub: PanelHub | None = None) -> None:
        self.hass = hass
        self.config = config
        self.hub = hub
        self.display = config["display"]
        self.policy = CastPolicy(tuple(dict.fromkeys([config["primary_player"], *config.get("additional_players", [])])))
        self.selector = SourceSelector(config.get("control_player"))
        self.source: str | None = None
        self.target: str | None = None  # entity_id of the status sensor, set by the hub
        self.lock = asyncio.Lock()
        self.unsubscribers: list = []
        self.status = "idle"
        self.reason = "waiting_for_playback"
        self.listeners: set = set()
        # Screen watchdog
        self.screen = "unknown"  # "ok", "silent" or "unknown"
        self.showing_since: float | None = None
        self.last_cast_at = 0.0
        self.last_recast_at = 0.0
        self.recasts = 0
        self.cast_failures = 0

    @property
    def active_source(self) -> str | None:
        """The source chosen at the last state change; reading it has no side effects."""
        return self.source

    def select_source(self, now: float | None = None) -> str | None:
        """Re-evaluate which player the zone follows."""
        self.source = self.selector.select(self.hass.states.get, self.policy.playing, time.monotonic() if now is None else now)
        return self.source

    def start(self) -> None:
        now = time.monotonic()
        for entity in self.policy.sources:
            state = self.hass.states.get(entity)
            if state and state.state == "playing":
                self.policy.update_source(entity, True, now)
        self.select_source(now)
        control = self.config.get("control_player")
        watched = list(dict.fromkeys([*self.policy.sources, self.display, *([control] if control else [])]))
        self.unsubscribers.append(async_track_state_change_event(self.hass, watched, self.changed))
        self.unsubscribers.append(async_track_time_interval(self.hass, self.tick, timedelta(seconds=5)))
        self.hass.async_create_task(self.evaluate())

    def stop(self) -> None:
        self.config["enabled"] = False
        for unsubscribe in self.unsubscribers:
            unsubscribe()
        self.unsubscribers.clear()

    def apply(self, event: Any) -> None:
        """Take a state change into account. Synchronous, so listeners hear about it at once."""
        entity = event.data["entity_id"]
        if entity in self.policy.sources:
            state = event.data.get("new_state")
            # A track transition often briefly reports buffering; keep the
            # current session rather than falling back to a stale source.
            playing = bool(state and (state.state == "playing" or (state.state == "buffering" and entity in self.policy.playing)))
            self.policy.update_source(entity, playing, time.monotonic())
        self.select_source()
        self.notify()

    async def changed(self, event: Any) -> None:
        self.apply(event)
        await self.evaluate()
        self.notify()

    def notify(self) -> None:
        for listener in tuple(self.listeners):
            listener()

    async def tick(self, _now: Any) -> None:
        self.select_source()
        await self.evaluate()
        self.notify()

    @property
    def auto(self) -> bool:
        """Whether music shows the panel without being asked."""
        return bool(self.config.get("auto_cast", True))

    async def show(self) -> None:
        """Show the panel now, whatever the automatic setting says."""
        self.policy.show(time.monotonic())
        await self.evaluate()
        self.notify()

    async def hide(self) -> None:
        """Put the panel away until playback starts anew."""
        self.policy.hide()
        await self.evaluate()
        if self.status == "close":
            await self.evaluate()  # closed: say why the display is empty now
        self.notify()

    def owned(self, state: Any) -> bool:
        if not state or state.state != "playing" or state.attributes.get("app_id") != APP_ID:
            return False
        title = str(state.attributes.get("media_title") or "")
        dashboard_title = self.config.get("dashboard_title")
        if dashboard_title:
            return title == f"{dashboard_title}: {self.config['view_title']}"
        return title.endswith(": " + self.config["view_title"])

    # -- screen watchdog ---------------------------------------------------

    def screen_reported(self) -> None:
        """The card on this zone's screen proved it is alive."""
        self.recasts = 0
        if self.status != "showing":
            # A card may be open on a Cast device while the zone is not showing
            # its panel; "screen" describes the panel the zone itself shows.
            return
        changed = self.screen != "ok" or self.reason in ("restarting_screen", "screen_not_reporting")
        self.screen = "ok"
        if self.reason in ("restarting_screen", "screen_not_reporting"):
            self.reason = "panel_showing"
        if changed:
            self.notify()

    def _screen_needs_restart(self, now: float) -> bool:
        """Whether the panel is "showing" according to Cast while its card stays silent."""
        if not self.config.get("screen_watchdog", True) or self.hub is None or self.target is None:
            return False
        if not self.policy.playing or not self.policy.wants(now, self.auto):
            return False
        silence = self.hub.screen_silence(self.target)
        since_shown = now - max(self.last_cast_at, self.showing_since or now)
        if silence is None:
            # No card has ever reported for this zone. Try a few restarts, then
            # stop: the view may simply not contain a card bound to this zone.
            self.screen = "unknown"
            if since_shown < SCREEN_GRACE_SECONDS + SCREEN_SILENCE_SECONDS:
                return False
            if self.recasts >= SCREEN_RECAST_ATTEMPTS:
                self.reason = "screen_not_reporting"
                return False
            return now - self.last_recast_at >= SCREEN_RECAST_MIN_SECONDS
        if silence <= SCREEN_SILENCE_SECONDS:
            self.screen = "ok"
            self.recasts = 0
            return False
        self.screen = "silent"
        if since_shown < SCREEN_GRACE_SECONDS:
            return False
        interval = SCREEN_RECAST_MIN_SECONDS if self.recasts < SCREEN_RECAST_ATTEMPTS else SCREEN_RECAST_BACKOFF_SECONDS
        return now - self.last_recast_at >= interval

    # -- decisions ---------------------------------------------------------

    async def evaluate(self) -> None:
        if not self.config.get("enabled", True) or self.lock.locked():
            return
        async with self.lock:
            state = self.hass.states.get(self.display)
            now = time.monotonic()
            available = bool(state and state.state not in ("unknown", "unavailable"))
            decision = self.policy.decision(now, self.owned(state), available, self.auto)
            previous_reason = self.reason
            self.status = decision
            self.reason = _REASONS.get(decision, decision)
            if decision == "idle" and self.policy.dismissed:
                self.reason = "dismissed"
            elif decision == "idle" and not self.auto:
                self.reason = "auto_show_off"
            if decision == "waiting_retry" and previous_reason in _STICKY_FAILURES:
                self.reason = previous_reason
            if decision == "showing":
                if self.showing_since is None:
                    self.showing_since = now
                if self._screen_needs_restart(now):
                    decision = "recast"
                    self.recasts += 1
                    self.last_recast_at = now
                    self.status, self.reason = "cast", _REASONS["recast"]
                    _LOGGER.warning("The screen of zone %s stopped reporting; showing the panel again", self.config.get("name"))
            else:
                self.showing_since = None
                self.screen = "unknown"
            if decision == "cast":
                self.policy.attempted(now)
            if decision in ("cast", "recast"):
                await self._cast(state, relaunch=decision == "recast")
            elif decision == "close":
                # Recheck immediately before stopping: never stop another app.
                if self.owned(self.hass.states.get(self.display)):
                    try:
                        await self.hass.services.async_call("media_player", "turn_off", {"entity_id": self.display}, blocking=True)
                    except Exception:  # noqa: BLE001
                        self.status = "error"
                        self.reason = "close_failed"
                        _LOGGER.exception("Could not stop Cast zone %s", self.config["name"])

    async def _cast(self, state: Any, relaunch: bool = False) -> None:
        """Show the dashboard view on the display, muting the Cast chime if asked to.

        With ``relaunch`` the panel is closed first. Sending the view again to a
        page that is already open would not reload it, so a card that hangs or
        still runs an older version would stay as it is.
        """
        self.last_cast_at = time.monotonic()
        was_muted = state.attributes.get("is_volume_muted")
        muted_by_us = False
        try:
            if self.config.get("mute_before_cast", True):
                if was_muted is None and state.state != "off":
                    self.status, self.reason = "error", "mute_unconfirmed"
                    return
                if was_muted is False:
                    muted_by_us = True
                    await self.hass.services.async_call("media_player", "volume_mute", {"entity_id": self.display, "is_volume_muted": True}, blocking=True)
                    for _ in range(30):
                        current = self.hass.states.get(self.display)
                        if current and current.attributes.get("is_volume_muted") is True:
                            break
                        await asyncio.sleep(0.1)
                    else:
                        self.status, self.reason = "error", "mute_unconfirmed"
                        return
            if not self.config.get("enabled", True) or not self.policy.wants(time.monotonic(), self.auto):
                return
            if relaunch and self.owned(self.hass.states.get(self.display)):
                await self.hass.services.async_call("media_player", "turn_off", {"entity_id": self.display}, blocking=True)
                for _ in range(int(RELAUNCH_SECONDS / 0.1)):
                    if not self.owned(self.hass.states.get(self.display)):
                        break
                    await asyncio.sleep(0.1)
            await self.hass.services.async_call(
                "cast",
                "show_lovelace_view",
                {"entity_id": self.display, "dashboard_path": self.config["dashboard_path"], "view_path": self.config["view_path"]},
                blocking=True,
            )
            await asyncio.sleep(CONFIRM_SECONDS)
            if self.owned(self.hass.states.get(self.display)):
                self.status = "showing"
                self.reason = "panel_showing"
                self.showing_since = time.monotonic()
                self.cast_failures = 0
            else:
                self.status, self.reason = "error", "cast_not_confirmed"
        except Exception:  # noqa: BLE001
            self.status = "error"
            self.reason = "cast_request_failed"
            self.cast_failures += 1
            # The request is retried every half minute; one traceback per streak is enough.
            if self.cast_failures == 1:
                _LOGGER.exception("Cast failed for zone %s", self.config["name"])
            else:
                _LOGGER.debug("Cast failed again for zone %s (%d in a row)", self.config["name"], self.cast_failures)
        finally:
            current = self.hass.states.get(self.display)
            if muted_by_us and current and current.attributes.get("is_volume_muted") is True:
                try:
                    await self.hass.services.async_call("media_player", "volume_mute", {"entity_id": self.display, "is_volume_muted": False}, blocking=True)
                except Exception:  # noqa: BLE001
                    _LOGGER.exception("Could not restore display mute state")
