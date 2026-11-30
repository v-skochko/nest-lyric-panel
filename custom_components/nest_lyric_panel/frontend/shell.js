/* Nest Lyric Panel: see LICENSE and NOTICE.md.
 *
 * The stable address of the card serves this file, never cached. It is small on
 * purpose: it registers the cards at once, so that a dashboard never shows
 * "custom element doesn't exist" while a slow screen is still loading, and then
 * fetches the real card, all of its files in parallel.
 *
 * The server replaces the two placeholders below.
 */
const BASE = '__BASE__';
const FILES = __FILES__;

const started = performance.now();
for (const file of FILES) {
  const link = document.createElement('link');
  link.rel = 'modulepreload';
  link.href = `${BASE}/${file}`;
  document.head.append(link);
}
const timing = { started: Math.round(started), ready: null };
window.nestLyricPanelLoad = timing;
const loaded = import(`${BASE}/nest-lyric-display.js`).then((module) => {
  timing.ready = Math.round(performance.now());
  return module;
});

const shell = (view, lyricsOnly) =>
  class extends HTMLElement {
    static getStubConfig(hass, entities) {
      const players = (entities || []).filter((entity) => entity.startsWith('media_player.'));
      return { entity: players[0] || 'media_player.example' };
    }

    /** The editor form of the real card: at once when it has loaded, otherwise as soon as it has. */
    static getConfigForm() {
      const real = customElements.get(view);
      return real ? real.getConfigForm() : loaded.then(() => customElements.get(view).getConfigForm());
    }

    constructor() {
      super();
      this.attachShadow({ mode: 'open' }).innerHTML = '<style>:host{display:block;height:100%}.wait{height:100%}</style><div class="wait"></div>';
      this._card = null;
      this._config = null;
      this._hass = null;
      loaded.then(
        () => this._start(),
        (error) => console.error('Nest Lyric Panel could not load:', error),
      );
    }

    setConfig(config) {
      if (!config || (!config.entity && !(config.zone_entity && !lyricsOnly))) {
        throw new Error(lyricsOnly ? 'Media player entity is required' : 'Configure a media player or Cast zone');
      }
      this._config = config;
      if (this._card) this._card.setConfig(config);
      else this._paint();
    }

    set hass(hass) {
      this._hass = hass;
      if (this._card) this._card.hass = hass;
    }

    get hass() {
      return this._hass;
    }

    connectedCallback() {
      this._paint();
    }

    getCardSize() {
      return 4;
    }

    getGridOptions() {
      return { columns: 12, rows: 'auto', min_columns: 6 };
    }

    /** While the card loads, a full-screen panel shows its own background rather than nothing. */
    _paint() {
      const wait = this.shadowRoot.querySelector('.wait');
      const config = this._config;
      if (!wait || !config || lyricsOnly || config.display_mode === 'column' || !this.isConnected) return;
      const top = Math.max(0, this.getBoundingClientRect().top);
      wait.style.height = `${Math.max(180, Math.floor(window.innerHeight - top))}px`;
      wait.style.background = config.theme === 'dark' ? '#000' : '#fff';
    }

    _start() {
      if (this._card) return;
      const card = document.createElement(view);
      if (this._config) card.setConfig(this._config);
      if (this._hass) card.hass = this._hass;
      this._card = card;
      const wait = this.shadowRoot.querySelector('.wait');
      if (wait) wait.replaceWith(card);
      else this.shadowRoot.append(card);
    }
  };

for (const [tag, view, lyricsOnly] of [
  ['nest-lyric-display', 'nest-lyric-display-view', false],
  ['nest-lyric-panel-card', 'nest-lyric-panel-view', true],
]) {
  if (!customElements.get(tag)) customElements.define(tag, shell(view, lyricsOnly));
}

const DOCUMENTATION = 'https://github.com/v-skochko/nest-lyric-panel';
window.customCards = window.customCards || [];
for (const card of [
  { type: 'nest-lyric-display', name: 'Nest Lyric Display', description: 'Now playing, controls and lyrics for Nest Hub or TV', documentationURL: DOCUMENTATION },
  { type: 'nest-lyric-panel-card', name: 'Nest Lyric Panel', description: 'Synced and plain lyrics for a media player', documentationURL: DOCUMENTATION },
]) {
  if (!window.customCards.some((existing) => existing.type === card.type)) window.customCards.push(card);
}
