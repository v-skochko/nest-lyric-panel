<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
  <img src="assets/logo.svg" alt="Nest Lyric Panel" width="120">
</picture>

# Nest Lyric Panel

**Your music deserves a screen.**

Nest Lyric Panel brings your music to a Nest Hub, TV, or Home Assistant dashboard. See the album cover, follow the lyrics, and control playback — all in one place.

![Nest Lyric Panel on a Nest Hub](assets/photo-nest-hub.jpg)

- 🎵 **Lyrics that follow the music** — synchronized when timed lyrics are available, plain text otherwise.
- 💿 **Covers as record sleeves** — a stack of the covers played before, a clean sleeve with a record, or the plain picture.
- 🎛️ **Playback controls** — previous, play/pause, next and volume for the player that is actually heard.
- ⏭️ **Ready before the next track** — with a queue (Music Assistant), lyrics, translation and cover are prepared in advance.
- 📻 **Radio too** — a station shows its logo and name, and a clock with the weather outside; when it names the song, the song and its lyrics are shown.
- 📺 **On a screen by itself** — the panel appears on a Cast display when music starts, or when you press a button.
- 🌍 **Optional translation** — translate English lyrics using your own translation server.

![Nest Lyric Panel on a TV](assets/photo-tv.jpg)

## Before you start

- **Home Assistant 2026.11 or later.**
- A **media player** that reports the track title and artist. Synchronized lyrics also need the track's duration and position.
- For a Nest Hub or TV: a **Google Cast display** in Home Assistant, and an HTTPS address of Home Assistant that the display can reach.

Lyrics come from [LRCLIB](https://lrclib.net/). Translation is off by default.

## 🚀 Installation

1. Open **Settings → Marketplace**, find **Nest Lyric Panel**, select **Install**, then restart Home Assistant.
2. Open **Settings → Devices & services**, select **Add integration** and choose **Nest Lyric Panel**.
3. On a dashboard choose **Edit dashboard → Add card**, pick **Nest Lyric Display** and select your media player.

That is all: the card is registered and kept up to date by the integration.

![The three cover styles: Stack, Plain and Clean sleeve](assets/cover-styles.jpg)

In the card editor you can choose the theme (light or black), the layout, the **cover style** (*Stack*, *Plain* or *Clean sleeve*) and whether the **playback buttons** are shown. By default they are hidden on screens with nothing to press with, such as a TV. For a full-screen display, put the card alone on a **panel view**. A second card, **Nest Lyric Panel**, shows the lyrics alone among other cards.

<details>
<summary>Manual installation</summary>

Copy `custom_components/nest_lyric_panel` from this repository into the `custom_components` folder of your Home Assistant configuration, restart Home Assistant, then continue with step 2.

</details>

<details>
<summary>Dashboards in YAML resource mode</summary>

Add this address yourself as a **JavaScript module**. It never changes between versions:

```text
/nest_lyric_panel/nest-lyric-display.js
```

</details>

## 📺 Show the panel on a Nest Hub or TV

1. Create a dashboard view for the screen with the **Nest Lyric Display** card on it.
2. Open **Settings → Devices & services → Nest Lyric Panel** and add a **Cast zone**: choose the speaker's player, optionally its Cast entity (needed for YouTube Music and other Cast apps), the Cast display, the dashboard and the view.
3. Edit the card and select the zone's **Cast status** sensor as its source.
4. Start music. The panel appears on the display and closes a while after the music stops.

Every zone is a device with its own page:

- **Show on the display automatically** — switch it off and music no longer shows the panel by itself.
- **Show on the display** and **Remove from the display** — two buttons for dashboards and automations. A removed panel stays away until playback starts anew.
- **Cast status** — what the zone is doing and why.
- Settings, grouped by their first word: **Display**, **Panel** (dashboard and view), **Player** (main and Cast) and **Startup** (mute the display while starting, restart it when it stops responding).

## 🌍 Optional translation

To translate English lyrics, run a compatible translation server and enter its address under **Settings → Devices & services → Nest Lyric Panel → Configure**. Original lyrics work without it.

The repository includes an example English-to-Ukrainian [local translator](translator/compose.yaml) for Docker. Its server has **no authentication**: keep it on a trusted network and never expose it to the internet. Details are in the [technical reference](docs/technical-reference.md).

## 💡 Troubleshooting

- **No lyrics?** Check that the player reports the right artist and title. LRCLIB may not have the song. A radio station that does not name its songs shows a clock and the weather instead.
- **No weather under the clock?** It needs a weather entity in Home Assistant. Choose one, or none, with the Nest Lyric Panel setting *Weather under the clock of a station*.
- **The display still sounds when the panel starts?** Check the zone's switch **Startup: mute the display while starting**. The display is muted before the panel is sent and unmuted a moment after it has loaded.
- **Lyrics do not follow the song?** That needs timed lyrics and a player that reports duration and position. The synchronization offset is in the integration settings.
- **The card is missing?** Reload the browser. Under **Settings → Dashboards → Resources** there should be one entry starting with `/nest_lyric_panel/nest-lyric-display.js`.
- **The panel does not appear by itself?** Check the zone's switch **Show on the display automatically** and the reason shown by its **Cast status** sensor. The display also needs an HTTPS address of Home Assistant it can reach.
- **A screen starts slowly?** Home Assistant loads every dashboard resource on every screen, so remove resources of cards you no longer use (**Settings → Dashboards → Resources**). Diagnostics show how long the card took to load on each screen.
- **A screen behaves oddly?** Download diagnostics from the integration page: they list every connected screen with its card version, browser and errors.
- **No translation?** Check the address of the translation server and that Home Assistant can reach it.

## 🔒 Privacy

Artist, title, album and duration are sent to LRCLIB to find lyrics. With translation enabled, lyrics are sent to the server you configured. Lyrics, translations and covers are kept in Home Assistant's memory for a while. Covers are served from an unguessable address without sign-in, so that Cast screens can load them. The project contains no song lyrics and no translation model.

## Removing the integration

1. Remove the cards from your dashboards.
2. Under **Settings → Devices & services**, delete **Nest Lyric Panel**.
3. Uninstall it in **Marketplace** and restart Home Assistant.

## More information

- [Changelog](CHANGELOG.md)
- [Technical reference](docs/technical-reference.md) — card options, how it works, WebSocket API, development.
- [Issues and feedback](https://github.com/v-skochko/nest-lyric-panel/issues)
- [License](LICENSE) and [notices](NOTICE.md)

Nest Lyric Panel is not affiliated with Home Assistant, Music Assistant, LRCLIB, or the translation model authors.
