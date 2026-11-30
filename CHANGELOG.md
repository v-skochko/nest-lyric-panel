# Changelog

## 0.11.0

The integration now decides everything a screen shows in one place, and the card only draws it. Existing dashboards and zones keep working without changes.

### What is new

- **One playback session.** Title, cover, position, lyrics and the buttons always belong to the same player. Rooms where several players report "playing" at once (a Music Assistant queue, a Cast session and the amplifier) no longer mix them up.
- **Track changes happen at once.** Title, cover and lyrics switch together and the new lyrics slide in from below. The old cover is never shown under a new title, and "searching" appears only when a search really takes time.
- **Next track prepared in advance.** When the player has a queue (Music Assistant), lyrics, translation and cover of the next track are ready before it starts.
- **Lyrics without a card.** On a Nest Hub or TV the lyrics use the whole right side of the screen. A single line separates it from the player, with a soft shadow at the top and bottom.
- **Translation without jumps.** Room for the translation is reserved, so lines do not move when it arrives. Translation runs in the background for the whole track, starting at the line being sung.
- **Volume answers immediately.** Each press changes the number by 3 % at once; quick presses are never lost.
- **Tap a line to jump to it** when lyrics are synchronised and the player supports seeking.
- **Better lyric search.** Remasters, live notes, "feat." credits and several performers still find their lyrics. One accented word no longer switches translation off for a whole song.
- **Synchronisation independent of the screen's clock.** The position is computed from Home Assistant's time.
- **Screen watchdog.** If music plays and the card on the Cast screen stops responding for 30 seconds, the panel is shown again. Each zone has a switch for this.
- **No more stale versions on screens.** The dashboard resource is registered and updated by the integration, files are served from a versioned address, and a Cast screen that still runs an old card reloads itself.
- **Diagnostics.** Download diagnostics from the integration page to see the current session of every zone and what each screen reported (version, browser, errors).

### Changed

- The card is configured with Home Assistant's standard form.
- The WebSocket commands `nest_lyric_panel/lookup`, `mode`, `translate` and `settings` are replaced by `nest_lyric_panel/subscribe` and `nest_lyric_panel/report`.
- The unused "translation server URL" text entity left over from an earlier version is removed. The address is set under **Configure**, as before.

### Upgrading

Update, restart Home Assistant and reload open dashboards once. The manually added dashboard resource is taken over automatically; nothing has to be edited.
