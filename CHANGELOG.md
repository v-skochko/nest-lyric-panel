# Changelog

## 0.17.2

### What is new

- **The clock and the weather whenever there are no lyrics.** Searching, *Lyrics not found*, a station that does not name its song, an error: the lyrics section shows the clock, the weather and one quiet line saying which. The screen is built once and only its line changes, so a run of songs without lyrics never blinks.
- **The column card among other cards stays as it was**: the egg with a magnifier or a cross and the status, without the clock and the weather. A station that does not name its song shows the egg sending out waves there.
- **Plain lyrics stay readable.** The text no longer shrinks until it fits: it gets the largest size that shows it whole, never smaller than a readable one. A text that is still too long is laid out in pages of two columns that turn by themselves in the pace of the song, with dots showing the page. A swipe or a tap on a side turns the page by hand; the song takes over again after half a minute.
- **The name of a station stands in the middle** of the space between the logo and the buttons.

### Fixed

- A song on a station no longer shows the badge *Sync unavailable: duration unknown*: a stream never has a length.
- A logo that is opaque but for its corners is shown as wide as the section again, without a frame.

## 0.17.1

### What is new

- **Radio stations get a screen of their own.** The station's name is the only line under the cover. Its logo is always the plain picture as wide as the section, whatever cover style the card uses: whole, with no record behind it. A logo drawn on a transparent picture gets the ground it was made for: a white logo a dark one, a black logo a light one. A station without a logo shows the egg sending out waves instead. The logo never goes under the stack of covers played before. The progress bar is hidden, since a live stream has no length.
- **A clock and the weather instead of lyrics.** While a station does not name its song, the lyrics section shows a large clock whose colon blinks, the weather outside below it and a quiet *Live broadcast* label. The clock shows the time of Home Assistant, in its time zone. With reduced motion the colon does not blink.
- **The weather comes from Home Assistant.** The new setting *Weather under the clock of a station* takes the first weather entity by itself (every Home Assistant gets one for its home when it is set up), or the one you choose, or none. A small widget shows a picture of the sky, the temperature now, the condition, and today's low and high from the entity's forecast on a coloured bar with a dot where the temperature is now.
- **A Cast screen speaks the language of Home Assistant.** The screen signs in as a user of its own whose profile nobody sets, so it used English and a 12-hour clock. It now takes the language and the region of Home Assistant itself. The `language` option of the card still wins.
- **A station that names its song shows the song**, with its lyrics as plain text when they are found. A live stream reports no duration, so they cannot be synchronised.
- A station is recognised when Music Assistant plays it (a `…://radio/…` item) or the player reports the content type `radio` or `channel`. Any other player that shows a title without a performer or a length for three seconds is taken for a station too. A shorter gap between two songs keeps the song on screen.

### Fixed

- **The display no longer plays its start sound when the panel appears.** A display that is off does not report whether it is muted, and the mute was skipped in exactly that case, which is the usual one. It is now muted without waiting for a confirmation that cannot come.
- **The sound comes back only after the panel has loaded**, two seconds after the display reports the view, instead of three seconds after the request. The panel is taken as shown as soon as the display reports it, and a display that was off gets up to ten seconds to start.
- **The display is never left muted.** The unmute is sent even when the cast fails, and once more if the display still reports muted.

### Good to know

- A display that is off cannot say whether somebody muted it. If it was muted before the panel was shown, it is unmuted afterwards. A display that is on and muted stays muted, as before.

## 0.16.1

### What changed

- **A new logo: an egg with a line of lyrics**, the line being sung drawn as a wave. It is the icon on the integration page and in the Marketplace, in the README and in the social preview.
- **"Searching for lyrics" shows a magnifier moving over the egg's lines.** It stands still when the screen asks for reduced motion.
- **"Lyrics not found" shows the egg with faded lines and a cross**, so it no longer looks like the search is still going on.
- The README shows the panel on a Nest Hub and on a TV, and the three cover styles side by side.

## 0.16.0

### What changed

- **A zone has two players instead of four.** *Player: main* is the speaker's player, for example its Music Assistant player. *Player: Cast* is the optional Cast entity of the same speaker, for YouTube Music and other Cast apps. The additional players and the YouTube control player are gone.
- **The session no longer jumps between players.** It is chosen from the two players' states alone: a playing one wins over a paused one, and between two in the same state the Cast entity wins, because it reports the exact position. Titles play no part, so the brief disagreements between players at a track change no longer move the session, and the lyrics no longer step back by the delay of a slower player.
- **A paused Cast session stays on screen** with its track and position, even after the other player has gone idle.
- **Every command goes to the player the session follows**, volume included.
- The state message carries `session.player` instead of `source`, `control`, `volume` and `control_state`.

### Upgrading

Choose *Player: Cast* on each zone's device page if the speaker plays Cast apps. Existing zones keep their main player; the old player settings are ignored.

### Removed

- **Tapping a line no longer jumps to it.** After a tap the screen kept a position of its own for up to four seconds and dropped it at the first report from the player, even when that report still carried the old position. The lyrics could then step back and forward again. The screen now always follows the position the player reports.
- The state message no longer carries `session.seek` and `session.can.seek`.

## 0.15.0

### What is new

- **Playback buttons can be hidden.** A new card option: *Auto* (default), *Always*, *Never*. Auto hides the buttons on a screen with nothing to press with, such as a TV; the progress bar stays and the names take the room.

### What changed

- **The player side is sized by the height of the screen**, for every cover style: a third of the width, but never so wide that a square cover leaves no room below. The plain cover is exactly as wide as the side: it touches the top, the left edge and the dividing line on every screen.
- **Stack on the black theme:** the sleeves behind the cover get a light worn edge, so that dark covers no longer vanish into the background.
- **Faster and calmer start.** The cards are registered by the first small file and the rest loads in parallel, so a slow screen shows the background of its theme instead of an error card while loading.
- **Lighter drawing.** The cover canvas is limited to twice the pixel density and 900 pixels; the worn paper is added in a second pass, after the cover is already visible.
- **Diagnostics** list for every screen its pixel ratio, pointer type, touch points and how long the card took to load.

## 0.14.0

### What changed

- **Plain cover:** the picture is as wide as the player side, flush with the top of the screen, the left edge and the dividing line.
- **Clean sleeve:** the sleeve moved to the left and the record looks 36 px out of it, with grooves and a highlight, so that it reads as a record.
- **Lyrics:** the same small inset on both sides (4 px) on a Nest Hub or TV, instead of 8 px on the left and none on the right.

### Fixed

- **Lyrics no longer flash as plain columns** before turning into synchronized lines. This happened when lyrics were found before the player reported the length of the track. Timed lyrics now wait for the length up to three seconds; a track announced by a queue is synchronized from the first moment.

### Documentation

- The README is shorter: installation in three steps from the Marketplace, no YAML needed to add the card, and places for photos.

## 0.13.0

### What is new

- **Three cover styles**, chosen in the card editor: **Stack** (default), **Plain** and **Clean sleeve**. The stack has its worn paper back: grain, scuffed edges and the ring a record leaves. Plain is the picture alone, flush with the top and left of the screen. The clean sleeve shows the edge of a record and the edges of the two covers before it.
- **Show or remove the panel by hand.** Every zone has two buttons, **Show on the display** and **Remove from the display**, and a switch **Show on the display automatically**. With the switch off, music does not show the panel until the button is pressed. A removed panel stays away until playback starts anew; the screen watchdog leaves it alone.
- **Zone settings in order.** Names start with their group, so the device page lists them as Display, Panel, Player and Startup. Entity IDs are unchanged.

### What changed

- **Nothing jumps on the player side.** The progress bar is always there, with times only when the track has a length; a paused player that stops reporting the length keeps it. The album line always keeps its place. Title and performer have fixed parts of the space and stay close to each other, and the performer is never larger than the title.
- **Black theme:** the player side is a shade lighter than the lyrics side, as it already is in the light theme.
- **Volume indicator:** a louder number rolls in from below, a quieter one from above.
- **Card editor:** the lyric options are on the top level, no expander. Cards that keep them under `lyrics:` still work.
- Sleeves are drawn on one canvas at the real pixels of the screen, and only when a cover changes.

## 0.12.0

A new look for the player side of a Nest Hub or TV screen. Only the card changes; settings, zones and the lyrics-only column card stay as they are.

### What is new

- **Covers as record sleeves.** The cover lies on a small stack: behind it are the covers of the three tracks played before, each a little darker. Until there is a history, plain sleeves lie there.
- **An empty sleeve instead of a note icon** when a track has no cover.
- **Quieter controls.** Previous, play/pause and next sit in one capsule, the volume buttons stand beside it, and the coloured fills are gone.
- **Progress in one row**: elapsed time, the bar, total time.
- **Names on the left, under the cover**, with the album as a third line. Title and performer still take the largest size that fits.
- **The player side scales as a whole** on larger screens, so a TV shows the same layout as a Nest Hub, only bigger.

### What changed

- **No slide when the track changes.** Title, cover and lyrics of a new track appear in place. The lines still scroll smoothly while a song plays.
- The player side is built from fewer elements and has no fading or sliding layers.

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
