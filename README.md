<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
  <img src="assets/logo.svg" alt="Nest Lyric Panel" width="200">
</picture>

# Nest Lyric Panel

**Your music deserves a screen.**

Nest Lyric Panel brings your music to a Nest Hub, TV, or Home Assistant dashboard. See the album artwork, follow the lyrics, and control playback — all in one place.

![Nest Lyric Panel displayed on a Nest Hub](assets/nest-hub-preview.png)

- 🎵 **Lyrics that follow the music** — synchronized when matching timed lyrics are available, or scrollable otherwise.
- 🖼️ **Artwork and playback controls** — see what's playing and control supported media players.
- 🌍 **Optional translation** — translate English lyrics using your own translation server.
- 📺 **Flexible screens** — use a dashboard card or show the panel on a Cast display.

> This project is an early preview. Features may behave differently across players and displays.

## Before you start

You'll need:

- **Home Assistant 2026.11 or later**, with access to Marketplace and dashboard resources.
- A **media player in Home Assistant** that provides the track title and artist. For synchronized lyrics it should also provide the track duration and playback position.
- For automatic display on a Nest Hub or TV, a **Google Cast display** connected to Home Assistant. Home Assistant Cast also needs an HTTPS URL that the display can reach.

Lyrics are looked up from [LRCLIB](https://lrclib.net/). Translation is optional and is off by default.

## 🚀 Installation

### 1. Add the integration to Marketplace

1. In Home Assistant, open **Settings → Marketplace**.
2. Add `https://github.com/v-skochko/nest-lyric-panel` as a **custom repository**, choosing **Integration** as its type. A GitHub connection may be needed.
3. Find **Nest Lyric Panel** in Marketplace and install it.
4. Restart Home Assistant.

### 2. Add Nest Lyric Panel

1. Go to **Settings → Devices & services**.
2. Select **Add integration**, search for **Nest Lyric Panel**, and complete the setup.

### 3. Add the dashboard resource

1. Open **Settings → Dashboards → Resources**.
2. Add the following URL as a **JavaScript module**:

   ```text
   /nest_lyric_panel/nest-lyric-display.js?v=0.10.7
   ```

3. Reload your browser. After an update, change the version in this URL to match the new release and reload the dashboard or restart the Cast view.

### 4. Add the card to a dashboard

1. Open a dashboard and choose **Edit dashboard → Add card**.
2. Find **Nest Lyric Display** in the card picker.
3. Choose a media player in the visual editor and save the card.

You can also add a card using YAML. Replace the example entity with your own player:

```yaml
type: custom:nest-lyric-display
entity: media_player.living_room
```

For a full-screen display, add the card to a **panel view** with a single card. For a standalone lyrics-only layout, choose the column layout in the editor.

<details>
<summary>Manual installation</summary>

Copy `custom_components/nest_lyric_panel` from this repository into the `custom_components` folder of your Home Assistant configuration. Restart Home Assistant, then follow steps 2–4 above. The dashboard resource is required for manual installations too.

</details>

## 📺 Show the panel on a Nest Hub or TV

1. Create a dashboard view for the screen and add the **Nest Lyric Display** card to it. A panel view works well for a full-screen display.
2. Go to **Settings → Devices & services → Nest Lyric Panel** and add a **Cast zone**.
3. Choose the main music player, Cast display, dashboard, and view. Add other sources if the room uses them.
4. Edit the display card and select the zone's **Cast status sensor** as its source. Save the dashboard.
5. Start music on a configured player. The zone can show the dashboard on the screen and close its own view after playback stops.

If YouTube Music uses a different entity for playback controls, set the zone's YouTube control player. Keep any existing Cast automation until the new zone has been verified with your own devices.

## 🌍 Optional translation

Translation is off by default. To enable translation of English lyrics, run a compatible translation server and enter its URL in **Settings → Devices & services → Nest Lyric Panel → Configure**. Original lyrics work without it.

The repository includes an optional English-to-Ukrainian example [local translator](translator/compose.yaml). It runs separately in Docker and downloads model files on first use. Its server has **no authentication**: keep it on a trusted network, restrict access, and do not expose it to the internet. See the [technical reference](docs/technical-reference.md) for endpoint details.

## 💡 Troubleshooting

- **No lyrics?** Check that the player exposes the correct artist and track title. LRCLIB may not have a match.
- **Lyrics don't follow the song?** Timed lyrics and an accurate duration and playback position are required. You can adjust the synchronization offset in the integration settings.
- **The card is missing?** Check that the integration is loaded, the resource URL is registered as a JavaScript module, and the browser or Cast view has been reloaded.
- **The screen doesn't start?** Check the zone's display, dashboard and view, and confirm Home Assistant has an HTTPS URL accessible to the Cast display. The zone's Cast status sensor can help identify the issue.
- **Translation is missing?** Verify the translation server URL and check that the separate server is reachable from Home Assistant.

## 🔒 Privacy

Artist, title, album, and duration are sent to LRCLIB to find lyrics. If translation is enabled, selected lyrics are sent to your configured translation endpoint. Lyrics and translations are temporarily cached in Home Assistant memory. The project does not include song lyrics or translation model weights.

## Removing the integration

1. Remove the Nest Lyric Panel cards from your dashboards and remove its resource under **Settings → Dashboards → Resources**.
2. Under **Settings → Devices & services**, open **Nest Lyric Panel** and delete the integration.
3. Uninstall it from Marketplace (or remove its manually installed folder) and restart Home Assistant.
4. If you no longer need the optional translator, remove its separate container using your Docker tools. Its model volume is separate.

Shared settings are retained after deleting the integration entry. To reset them before removal, open **Configure**, clear the translation URL, and restore the defaults: synchronization offset **0**, maximum duration difference **2 seconds**, and cache duration **60 minutes**.

## More information

- [Technical reference](docs/technical-reference.md) — advanced card settings, WebSocket API and development.
- [Issues and feedback](https://github.com/v-skochko/nest-lyric-panel/issues)
- [License](LICENSE) and [attributions](NOTICE.md)

Nest Lyric Panel is not affiliated with Home Assistant, Music Assistant, LRCLIB, or the translation model authors.
