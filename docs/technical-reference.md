# Technical reference

This page contains advanced card options, how the integration works inside, and development commands. For installation, see the [README](../README.md).

## Shared options

Shared lyric options are available under **Settings → Devices & services → Nest Lyric Panel → Configure**. A change is applied to the track that is playing:

| Option | Default | Meaning |
| --- | --- | --- |
| Synchronization offset | 0 seconds | Adjustment applied to all lyrics cards; positive values advance highlighting. |
| Translation endpoint URL | empty | Optional HTTP(S) URL, without embedded credentials; blank disables translation. |
| Maximum duration difference | 2 seconds | Timed lyrics are treated as unsynchronized if durations differ by more than this. |
| Lyrics and translation cache duration | 60 minutes | Shared in-memory cache; 0 disables effective caching. |

Shared options survive deleting the integration entry. To reset them first, clear the translation URL and restore the defaults in the table above.

The optional endpoint must accept a POST body like `{"q":["Hello"],"source":"en","format":"text"}` and return `{"translatedText":["Привіт"]}`. Only English-language lyrics are sent for translation; the server determines the target language. Servers requiring a target field need an adapter.

## Card options

The display card (`custom:nest-lyric-display`) shows cover, controls and lyrics. Its lyrics part is also available alone (`custom:nest-lyric-panel-card`). Both have a visual editor.

| Option | Default | Meaning |
| --- | --- | --- |
| `zone_entity` | — | Status sensor of a Cast zone. Takes priority over `entity`. Display card only. |
| `entity` | — | Media player entity ID. One of `zone_entity` and `entity` is required. |
| `display_mode` | `auto` | `auto`, `column`, `compact`, or `wide`. The lyrics-only card is always a column. |
| `theme` | `light` | Set to `dark` for a black background; independent of the Home Assistant theme. |
| `card_height` | `320px` | Height in column layout, in `px`, `%`, or `vh`. |
| `cover_style` | `stack` | `stack` (the cover on the covers played before it), `plain` (the picture alone, as wide as the player side) or `sleeve` (a clean sleeve with a record looking out of it). Display card only. |
| `controls` | `auto` | Playback buttons: `auto` hides them on a screen without any pointer (no touch, no mouse), `always` and `never` decide it by hand. The progress bar always stays. Display card only. |
| `language` | HA interface language | `en` or `uk`; other languages fall back to English. |
| `show_mode` | true | Show a small note when lyrics cannot be synchronized or a source is unavailable. |
| `sync_offset` | 0 | Legacy. Used only until a shared synchronization offset is saved. |

Cards saved before 0.13 keep the last three options under `lyrics:`; they are still read from there.

The `stack` and `sleeve` covers are drawn on one canvas at the real pixels of the screen (`frontend/src/cover.js`), and only when a cover, the history or the size changes.

In `auto`, the card follows the width of its container rather than the viewport: below 600 CSS px it uses `column`, 600–1124 `compact`, and wider containers `wide`. `column` shows the lyrics alone as an ordinary card. In `compact` and `wide` the card fills the screen below the header: the player on the left, the lyrics on the right, separated by one line. The player side is 34 % of the width, but at most 58 % of the height, so that a square cover as wide as the side always leaves room for names and buttons; everything on it scales with that width.

## Cast zones

A zone is a device. Its controls are the switch **Show on the display automatically** and the buttons **Show on the display** and **Remove from the display** (`button.press` works in automations). With the switch off, only the button shows the panel. A panel shown by hand closes by the usual rule, two minutes after the music stops; one shown without music stays for the same two minutes. A removed panel stays away until playback starts anew, and the screen watchdog does not bring it back. The **Cast status** sensor has a `reason` attribute; `auto_show_off` and `dismissed` explain an empty display.

## How it works

Everything a screen shows is decided by the integration and sent as one snapshot. A card decides nothing about players; it draws what it is told.

- **Session.** A zone has a player (for example the speaker's Music Assistant player) and optionally the Cast entity of the same speaker. The session follows one of them, chosen from their states alone: a playing one wins over a paused one, and between two in the same state the Cast entity wins, because it reports the exact position of what it plays. Buffering counts as playing, so a track change never moves the session. A Cast entity that only carries Music Assistant's stream is left to the Music Assistant player. The chosen entity supplies the track and the position and receives every command, volume included.
- **Track.** A change of title or artist is held for a quarter of a second so that half-updated attributes are never shown. A large position reported before the change is ignored until the player reports again.
- **Lyrics.** Looked up on [LRCLIB](https://lrclib.net/): first exactly (artist, title, album, duration), then with a cleaned title and the first performer, then as free text. The entry whose duration fits is preferred. When the duration arrives after the title, the lookup waits a second for it; a failing source is retried. Timed lyrics are not shown as plain text while the duration may still come: they wait for it up to three seconds, and a track announced by a queue uses the length the queue gave.
- **Translation.** One background queue translates a whole track in small batches, starting at the line being sung. The current track overtakes tracks that are only being prepared.
- **Next track.** If the source belongs to an integration with a queue (currently Music Assistant, see `queue.py`), lyrics, translation and cover of the next track are prepared while the current one plays.
- **Covers.** The integration fetches cover images and serves them at `/api/nest_lyric_panel/artwork/<id>`. The address is unguessable and needs no sign-in, so a Cast page can load covers that exist only on plain HTTP, and can load the next cover in advance. A cover is published only for the track it belongs to.
- **Delivery.** Card files are served under `/nest_lyric_panel/v/<version>/` and never change. The stable address `/nest_lyric_panel/nest-lyric-display.js` is a small module that is never cached (`frontend/shell.js`): it registers the cards at once, so that a slow screen never shows "custom element doesn't exist", shows the background of the card's theme, and loads the current version with all its files in parallel. A Cast screen that still runs an older card reloads itself once.
- **Screens.** Every card reports to the integration every 10 seconds: its version, browser, visibility, the track it shows and any errors. Diagnostics list all connected screens, with what each said about itself: `viewport`, `pixel_ratio`, `pointer` (`none`, `coarse` or `fine`), `touch_points` and `load_ms` (milliseconds since the page started: when the card's first file ran, and when the card was ready). The zone's status sensor has the attributes `screen` (`ok`, `silent`, `unknown`) and `screen_version`.

## WebSocket API

These commands are meant for the card; they are documented for people building their own screen.

`nest_lyric_panel/subscribe` — fields `target` (a zone's status sensor or a media player), `client_id` (8–64 characters, unique per card instance) and optional `client` (`version`, `ua`, `viewport`). The result is `{"version", "report_seconds"}`; events follow:

- `{"type": "state", "version", "now", "session", "track", "next", "settings"}` — `now` is the server time in seconds. `session` has `player`, `state`, `position`, `position_at`, `duration`, `volume_level`, `muted` and `can` (what the buttons may do). `track` has `key`, `title`, `artist`, `album` and `artwork` (`state` is `pending`, `ready` or `none`). `next` has `key`, `title`, `artist` and `artwork_url`.
- `{"type": "lyrics", "key", "status"}` — `status` is `searching`, `found`, `not_found` or `error`. With `found`: `synced`, `note` (why lyrics are not synchronized), `source`, `lines` (`{"t": seconds, "x": text}`, without `t` when not synchronized) and `translation` (`state` is `off`, `pending`, `ready` or `error`; `lines` are `[index, text]` pairs).
- `{"type": "translation", "key", "state", "lines"}` — more translated lines for the lyrics already sent.

`nest_lyric_panel/report` — fields `client_id` and optional `visible`, `track`, `errors`. The result is `{"known", "version"}`; when `known` is false the server has restarted and the card subscribes again.

## Local translation server

The optional translator uses `Xenova/opus-mt-en-uk`, runs on CPU and unloads the model after 10 idle minutes. The first translation downloads model files into a Docker volume.

```sh
cd translator
docker compose up -d --build
```

To remove the translator, remove its container with your Docker tools; the model volume is separate.

The port binds to loopback by default. If Home Assistant runs on another host, set `OPUS_BIND_ADDRESS` to the Docker host's LAN address and use that address with port 5002 in the translation endpoint URL. The server has **no authentication**; restrict it to a trusted network and never expose it to the internet. Model files may remain in the Docker volume after the container is removed.

## Development

The card is plain JavaScript modules without a build step. Python tests run against a real Home Assistant core; card tests run in Node and in a headless Chrome.

```sh
python -m pip install -r requirements-test.txt
python -m pytest
node --test "tests/js/*.test.mjs"
node --test "tests/browser/*.test.mjs"   # set CHROME to the browser if it is not found
node tests/browser/screenshots.mjs out  # demo screenshots for both themes
```

To release, set the same version in `manifest.json` and `frontend/src/version.js`, add a section to `CHANGELOG.md` and push a tag `vX.Y.Z`. The release workflow publishes the GitHub release.

See [NOTICE.md](../NOTICE.md) and [LICENSE](../LICENSE) for licensing and attribution. Nest Lyric Panel is not affiliated with Home Assistant, Music Assistant, LRCLIB, or the model authors.
