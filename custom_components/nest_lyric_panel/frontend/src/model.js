/**
 * What the server has told this screen, in one place.
 * The model only stores and answers questions; it never touches the DOM.
 */
import { ServerClock } from './clock.js';
import { activeIndex, positionAt } from './timeline.js';

const SEEK_HOLD_SECONDS = 4;

export class PanelModel {
  constructor() {
    this.clock = new ServerClock();
    this.version = null;
    this.session = null;
    this.track = null;
    this.next = null;
    this.settings = {};
    /** @type {Map<string, {status: string, synced: boolean, note: object|null, lines: Array, translation: {state: string, lines: Map<number, string>}}>} */
    this.lyrics = new Map();
    this.seek = null;
  }

  /**
   * Take a server message.
   * @returns {'state'|'lyrics'|'translation'|null} the part that changed
   */
  apply(message, localMs) {
    if (!message || typeof message !== 'object') return null;
    if (message.type === 'state') {
      this.clock.sample(message.now, localMs);
      this.version = message.version || null;
      this.session = message.session || null;
      this.track = message.track || null;
      this.next = message.next || null;
      this.settings = message.settings || {};
      if (this.seek && this.session && Number.isFinite(this.session.position_at) && this.session.position_at > this.seek.at) this.seek = null;
      this._prune();
      return 'state';
    }
    if (message.type === 'lyrics' && message.key) {
      const translation = message.translation || { state: 'off', lines: [] };
      this.lyrics.set(message.key, {
        status: message.status,
        synced: Boolean(message.synced),
        note: message.note || null,
        lines: Array.isArray(message.lines) ? message.lines : [],
        translation: { state: translation.state || 'off', lines: new Map(translation.lines || []) },
      });
      this._prune();
      return 'lyrics';
    }
    if (message.type === 'translation' && message.key) {
      const entry = this.lyrics.get(message.key);
      if (!entry) return null;
      entry.translation.state = message.state || entry.translation.state;
      for (const [index, text] of message.lines || []) entry.translation.lines.set(index, text);
      return 'translation';
    }
    return null;
  }

  /** Keep lyrics for the current track only (plus whatever just arrived for it). */
  _prune() {
    const keep = this.track ? this.track.key : null;
    for (const key of [...this.lyrics.keys()]) if (key !== keep && this.lyrics.size > 2) this.lyrics.delete(key);
  }

  lyricsFor(key) {
    return key ? this.lyrics.get(key) || null : null;
  }

  serverNow(localMs) {
    return this.clock.now(localMs);
  }

  /** Playback position in seconds, honouring a seek the user just made. */
  position(localMs) {
    const now = this.serverNow(localMs);
    if (this.seek) {
      if (now - this.seek.at > SEEK_HOLD_SECONDS) this.seek = null;
      else return positionAt({ ...this.session, position: this.seek.position, position_at: this.seek.at }, now);
    }
    return positionAt(this.session, now);
  }

  /** The user jumped to `position`; show it at once, until the player confirms. */
  seekTo(position, localMs) {
    this.seek = { position, at: this.serverNow(localMs) };
  }

  /** Effective lyric offset: the shared setting wins over the card's legacy option. */
  syncOffset(cardOffset) {
    const shared = this.settings ? this.settings.sync_offset : null;
    if (typeof shared === 'number' && Number.isFinite(shared)) return shared;
    const own = Number(cardOffset);
    return Number.isFinite(own) ? own : 0;
  }

  /**
   * Whether everything needed to show `track` is here.
   * @param {(url: string) => boolean} imageSettled true once an image has loaded or failed
   */
  ready(track, localMs, cardOffset, imageSettled) {
    if (!track) return true;
    const artwork = track.artwork || {};
    if (artwork.state === 'pending') return false;
    if (artwork.url && !imageSettled(artwork.url)) return false;
    const lyrics = this.lyricsFor(track.key);
    if (!lyrics || lyrics.status === 'searching') return false;
    if (lyrics.status !== 'found' || lyrics.translation.state !== 'pending') return true;
    // Translation still running: enough when the line being sung is translated.
    if (!lyrics.synced) return lyrics.translation.lines.size > 0;
    const position = this.position(localMs);
    const index = Math.max(0, activeIndex(lyrics.lines, (position || 0) + this.syncOffset(cardOffset)));
    for (let line = index; line < lyrics.lines.length; line++) {
      if (lyrics.lines[line].x) return lyrics.translation.lines.has(line);
    }
    return true;
  }
}
