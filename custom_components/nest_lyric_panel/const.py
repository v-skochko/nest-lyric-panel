"""Constants shared by the Nest Lyric Panel integration."""
from __future__ import annotations

import json
from pathlib import Path

DOMAIN = "nest_lyric_panel"

# The manifest is the single place where the version is written.
VERSION: str = json.loads((Path(__file__).parent / "manifest.json").read_text(encoding="utf-8"))["version"]

PLATFORMS = ["button", "number", "sensor", "select", "switch"]

EVENT_SETTINGS_CHANGED = "nest_lyric_panel_settings_changed"

DEFAULT_SYNC_TOLERANCE = 2.0
DEFAULT_CACHE_MINUTES = 60

# Frontend delivery
URL_BASE = "/nest_lyric_panel"
ENTRY_MODULE = "nest-lyric-display.js"
LEGACY_MODULES = ("nest-lyric-panel.js", "nest-lyric-editor.js")
ARTWORK_URL = "/api/nest_lyric_panel/artwork/{art_id}"

# Track handling
TRACK_SETTLE_SECONDS = 0.25
DURATION_WAIT_SECONDS = 1.0
# Timed lyrics wait this long for the track's duration before they are shown without sync.
SYNC_WAIT_SECONDS = 3.0
ARTWORK_WAIT_SECONDS = 3.0
# A title without a performer or a length is taken for a radio station once it stays this long.
STATION_SETTLE_SECONDS = 3.0
NEXT_TRACK_REFRESH_SECONDS = 30.0

# Screen watchdog
CLIENT_REPORT_SECONDS = 10
SCREEN_SILENCE_SECONDS = 30
SCREEN_GRACE_SECONDS = 45
SCREEN_RECAST_MIN_SECONDS = 60
SCREEN_RECAST_BACKOFF_SECONDS = 300
SCREEN_RECAST_ATTEMPTS = 3
