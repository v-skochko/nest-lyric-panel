# Technical reference

This page contains advanced card options, API details and development commands. For installation, see the [README](../README.md).

## Options

Shared lyric options are available under **Settings → Devices & services → Nest Lyric Panel → Configure**. Changes trigger a refresh of connected lyrics cards:

| Option | Default | Meaning |
| --- | --- | --- |
| Synchronization offset | 0 seconds | Global adjustment applied to all lyrics cards; positive values advance highlighting. |
| Translation endpoint URL | empty | Optional HTTP(S) URL, without embedded credentials; blank disables translation. |
| Maximum duration difference | 2 seconds | Timed lyrics are treated as unsynchronized if durations differ by more than this. |
| Lyrics and translation cache duration | 60 minutes | Shared in-memory cache; 0 disables effective caching. Partial translations are reused while cached. |

The optional endpoint must accept a POST body like `{"q":["Hello"],"source":"en","format":"text"}` and return `{"translatedText":["Привіт"]}`. Only English-language lyrics are sent for translation; the server determines the target language. Servers requiring a target field need an adapter. Settings changes notify connected cards to re-evaluate the current track.

The universal display card has a visual editor with a Cast zone or a standalone player as its source. Cast zones supply the active player and the optional YouTube control player. Its nested lyrics component is also available as a standalone card. Card options:

| Option | Default | Meaning |
| --- | --- | --- |
| `entity` | required | Media player entity ID. |
| `language` | HA interface language | `en` or `uk`; other languages fall back to English. |
| `card_height` | `320px` | Positive height in `px`, `%`, or `vh`. |
| `display_mode` | `auto` | `auto`, `column`, `compact`, or `wide`; set on the display card. |
| `sync_offset` | legacy | Retained for existing cards until a global synchronization offset is configured. |
| `show_mode` | true | Show the debug mode indicator. |
| `theme` | `light` | Set to `dark` for a black background; independent of the Home Assistant theme. |


In `auto`, a ResizeObserver tracks the card container rather than the viewport: widths below 600 CSS px use `column`, 600–1124 use `compact`, and wider containers use `wide`. Manual selection overrides these thresholds. `column` hides the artwork, player information and controls; the other layouts show them. The resolved layout controls typography, wrapping and spacing. In column layout unsynchronized lyrics use one column; full display layouts use two. These initial thresholds should be checked on actual displays.

`sync_offset`, `language`, and `show_mode` belong under `lyrics` on the universal display card. `card_height` controls column height and defaults to `320px`. Previous `nest_style`, `fit_synced`, `font_size`, and `translation_font_size` settings are no longer used; remove them when migrating. The content-state indicator (synced, translated, etc.) is distinct from the display layout.

## Local translation server

The optional translator uses `Xenova/opus-mt-en-uk`, runs on CPU and unloads the model after 10 idle minutes. The first translation downloads model files into a Docker volume.

```sh
cd translator
docker compose up -d --build
```

The port binds to loopback by default. If Home Assistant runs on another host, set `OPUS_BIND_ADDRESS` to the Docker host's LAN address and use that address with port 5002 in the translation endpoint URL. The server has **no authentication**; restrict it to a trusted network and never expose it to the internet. Model files may remain in the Docker volume after the container is removed.

Language detection is deliberately simple: text containing non-ASCII letters is not sent to the English translator. It may misclassify other languages written without accented characters.

## Modes and WebSocket API

The integration exposes the following Home Assistant WebSocket commands; these are not Home Assistant sensor entities:

- `nest_lyric_panel/lookup`: accepts `artist`, `title`, optional `album` and `duration`; returns `status`, lyrics, source and duration when available. `incomplete` means the source failed, not that lyrics were absent.
- `nest_lyric_panel/mode`: accepts lookup status, text, timestamp presence and durations; returns one integer:
  - `0`: lyrics not found.
  - `1`: synchronized, English, translation configured.
  - `2`: synchronized, original only.
  - `3`: unsynchronized, English, translation configured.
  - `4`: unsynchronized, original only.
- `nest_lyric_panel/translate`: accepts up to four `text` lines and `full_text`; returns translated lines or `skipped`. Translation failures are reported as errors.

Each client derives the mode for its own player and track. There is no single global Home Assistant helper, so two players may have different modes. Modes 1 and 3 describe translation eligibility/configuration, not a guarantee that the external translator is online.

## Development

```sh
python3 -m unittest discover -s tests -v
node --check custom_components/nest_lyric_panel/frontend/nest-lyric-panel.js
CHROME=/path/to/chromium python3 tests/browser_check.py
CHROME=/path/to/chromium python3 tests/display_browser_check.py
```

See [NOTICE.md](../NOTICE.md) and [LICENSE](../LICENSE) for licensing and attribution. Nest Lyric Panel is not affiliated with Home Assistant, Music Assistant, LRCLIB, or the model authors.
