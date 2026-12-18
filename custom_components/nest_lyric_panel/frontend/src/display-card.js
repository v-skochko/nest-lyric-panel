/**
 * Nest Lyric Display: cover, controls, names and lyrics for one zone or player.
 *
 * The card renders the snapshot it receives from the integration. Which player
 * is shown, which one takes commands, and what the lyrics are is decided on
 * the server; the card only adds timing and motion.
 */
import { CANVAS_UNITS, HISTORY, drawCover, forgetWaiting, loadTextures } from './cover.js';
import { noteText, translator, wantsTwelveHours } from './i18n.js';
import { logoGround } from './logo.js';
import { LYRICS_CSS, LyricsView, RADIO_ICON } from './lyrics-view.js';
import { PanelModel } from './model.js';
import { SessionClient } from './session-client.js';
import { DISPLAY_CSS, SKELETON } from './styles.js';
import { WEATHER_CSS } from './weather-view.js';
import { formatTime, untilNextLine } from './timeline.js';
import { TrackTransition } from './transition.js';
import { VERSION } from './version.js';
import { VolumeController } from './volume.js';

const LAYOUTS = ['column', 'compact', 'wide'];
const COVERS = ['stack', 'plain', 'sleeve'];
const CONTROLS = ['auto', 'always', 'never'];
const HEIGHT = /^(?:[1-9][0-9]{0,3})(?:px|%|vh)$/;
const SEARCH_DELAY_MS = 600;
const VOLUME_VISIBLE_MS = 2200;
const MAX_COVER_PIXELS = 900;
const RELOAD_KEY = 'nest-lyric-panel-reload';

export const resolveLayout = (mode, width) => (LAYOUTS.includes(mode) ? mode : width < 600 ? 'column' : width <= 1124 ? 'compact' : 'wide');

const isCastReceiver = () => typeof navigator !== 'undefined' && /CrKey/i.test(navigator.userAgent || '');

/** Loads images ahead of time and remembers which ones are usable. */
class ImageLoader {
  constructor(onSettled) {
    this.onSettled = onSettled;
    this.states = new Map();
    this.images = new Map();
  }

  load(url) {
    if (!url || this.states.has(url)) return;
    this.states.set(url, 'loading');
    const image = new Image();
    const settle = (state) => {
      this.states.set(url, state);
      this.onSettled(url);
    };
    image.onload = () => settle('ready');
    image.onerror = () => settle('error');
    image.src = url;
    this.images.set(url, image);
    if (this.states.size > 40) {
      const oldest = this.states.keys().next().value;
      this.states.delete(oldest);
      this.images.delete(oldest);
    }
  }

  settled(url) {
    const state = this.states.get(url);
    return state === 'ready' || state === 'error';
  }

  usable(url) {
    return this.states.get(url) === 'ready';
  }

  /** The loaded picture, or null. */
  image(url) {
    return this.usable(url) ? this.images.get(url) : null;
  }
}

export class NestLyricDisplay extends HTMLElement {
  /** The lyrics-only card overrides this. */
  static get lyricsOnly() {
    return false;
  }

  static getStubConfig(hass, entities) {
    const players = (entities || []).filter((entity) => entity.startsWith('media_player.'));
    return { entity: players[0] || 'media_player.example' };
  }

  static getConfigForm() {
    const frontend = typeof document !== 'undefined' ? document.querySelector('home-assistant') : null;
    const uk = String((frontend && frontend.hass && frontend.hass.language) || '').toLowerCase().startsWith('uk');
    const text = (ukrainian, english) => (uk ? ukrainian : english);
    const lyricsOnly = this.lyricsOnly;
    const lyricFields = [
      {
        name: 'language',
        selector: { select: { mode: 'dropdown', options: [{ value: 'uk', label: 'Українська' }, { value: 'en', label: 'English' }] } },
      },
      { name: 'show_mode', default: true, selector: { boolean: {} } },
    ];
    const covers = [
      { value: 'stack', label: text('Стопка', 'Stack') },
      { value: 'plain', label: text('Проста', 'Plain') },
      { value: 'sleeve', label: text('Чистий конверт', 'Clean sleeve') },
    ];
    const controls = [
      { value: 'auto', label: text('Авто', 'Auto') },
      { value: 'always', label: text('Завжди', 'Always') },
      { value: 'never', label: text('Ніколи', 'Never') },
    ];
    const layouts = [
      { value: 'column', label: text('Колонка', 'Column') },
      { value: 'compact', label: text('Компактний', 'Compact') },
      { value: 'wide', label: text('Широкий', 'Wide') },
    ];
    const labels = {
      entity: text('Плеєр', 'Media player'),
      zone_entity: text('Cast-зона (сенсор стану)', 'Cast zone (status sensor)'),
      display_mode: text('Режим розміщення', 'Display layout'),
      theme: text('Тема', 'Theme'),
      card_height: text('Висота в режимі колонки', 'Column height'),
      cover_style: text('Стиль обкладинки', 'Cover style'),
      controls: text('Кнопки керування', 'Playback buttons'),
      language: text('Мова інтерфейсу', 'Interface language'),
      show_mode: text('Показувати проблеми синхронізації', 'Show synchronisation problems'),
    };
    const helpers = {
      zone_entity: text('Cast-зона має пріоритет над окремим плеєром.', 'A Cast zone takes priority over a single player.'),
      card_height: text('Наприклад 320px, 50vh або 100%.', 'For example 320px, 50vh or 100%.'),
      controls: text('Авто ховає кнопки на екранах без дотику й миші, наприклад на телевізорі.', 'Auto hides them on screens without touch or mouse, such as a TV.'),
      language: text('Порожньо — як у Home Assistant.', 'Empty follows Home Assistant.'),
    };
    return {
      schema: [
        ...(lyricsOnly ? [] : [{ name: 'zone_entity', selector: { entity: { filter: { domain: 'sensor', integration: 'nest_lyric_panel' } } } }]),
        { name: 'entity', selector: { entity: { filter: { domain: 'media_player' } } } },
        {
          type: 'grid',
          name: '',
          schema: [
            {
              name: 'display_mode',
              selector: { select: { mode: 'dropdown', options: lyricsOnly ? layouts : [{ value: 'auto', label: text('Авто', 'Auto') }, ...layouts] } },
            },
            {
              name: 'theme',
              selector: { select: { mode: 'dropdown', options: [{ value: 'light', label: text('Світла', 'Light') }, { value: 'dark', label: text('Чорна', 'Black') }] } },
            },
          ],
        },
        { name: 'card_height', selector: { text: {} } },
        ...(lyricsOnly
          ? []
          : [
              { name: 'cover_style', default: 'stack', selector: { select: { mode: 'dropdown', options: covers } } },
              { name: 'controls', default: 'auto', selector: { select: { mode: 'dropdown', options: controls } } },
            ]),
        ...lyricFields,
      ],
      computeLabel: (schema) => labels[schema.name],
      computeHelper: (schema) => helpers[schema.name],
      assertConfig: (config) => {
        if (config.lyrics !== undefined && (config.lyrics === null || typeof config.lyrics !== 'object' || Array.isArray(config.lyrics))) {
          throw new Error('lyrics must be a mapping');
        }
      },
    };
  }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._config = null;
    this._hass = null;
    this._language = null;
    this._t = translator('en');
    this._layout = null;
    this._shown = undefined; // undefined: nothing rendered yet; null: no track
    this._shownAt = 0;
    this._artUrl = null;
    this._history = []; // covers of the previous tracks, the latest first
    this._duration = null; // {key, seconds}: a paused player may stop reporting it
    this._redraw = () => this._drawCover();
    this._paperReady = false;
    this._paperTimer = null;
    this._unit = 1;
    this._names = '';
    this._frame = 0;
    this._timer = null;
    this._wakeTimer = null;
    this._volumeTimer = null;
    this._volumeHideTimer = null;
    this._volumeSettleTimer = null;
    this._reloadChecked = false;
    this._connected = false;
    this._model = new PanelModel();
    this._transition = new TrackTransition();
    this._images = new ImageLoader(() => this._invalidate());
    this._volume = new VolumeController({
      setLevel: (level) => this._call('volume_set', this._model.session && this._model.session.player, { volume_level: level }),
      stepBy: (direction) => this._call(direction > 0 ? 'volume_up' : 'volume_down', this._model.session && this._model.session.player),
    });
    this._client = new SessionClient({
      onMessage: (message) => this._onMessage(message),
      describe: () => this._describe(),
      shownTrack: () => (this._shown ? this._shown.key : null),
    });
    this._onResize = () => this._scheduleResize();
    this._onError = (event) => {
      const source = String((event && (event.filename || (event.reason && event.reason.stack))) || '');
      if (source.includes('/nest_lyric_panel/')) this._client.noteError((event.message || (event.reason && event.reason.message) || 'error') + ' @ ' + source.slice(0, 200));
    };
  }

  // -- Home Assistant card API --------------------------------------------

  setConfig(config) {
    const lyricsOnly = this.constructor.lyricsOnly;
    if (!config || (!config.entity && !(config.zone_entity && !lyricsOnly))) {
      throw new Error(lyricsOnly ? 'Media player entity is required' : 'Configure a media player or Cast zone');
    }
    // Lyric options live on the top level; cards saved before 0.13 keep them under "lyrics".
    const lyrics = { ...(lyricsOnly ? {} : config.lyrics), ...config };
    const mode = LAYOUTS.includes(config.display_mode) ? config.display_mode : lyricsOnly ? 'column' : 'auto';
    this._config = {
      target: (!lyricsOnly && config.zone_entity) || config.entity,
      mode,
      theme: config.theme === 'dark' ? 'dark' : 'light',
      cover: COVERS.includes(config.cover_style) ? config.cover_style : 'stack',
      controls: CONTROLS.includes(config.controls) ? config.controls : 'auto',
      height: HEIGHT.test(String(config.card_height || '')) ? config.card_height : '320px',
      language: lyrics.language || '',
      showProblems: lyrics.show_mode !== false,
      syncOffset: Number(lyrics.sync_offset) || 0,
      fullScreen: !lyricsOnly && mode !== 'column',
    };
    this._build();
    this._client.setTarget(this._config.target);
  }

  set hass(hass) {
    this._hass = hass;
    this._client.setConnection(hass ? hass.connection : null);
    const language = (this._config && this._config.language) || this._castSetting(hass, 'language') || (hass && hass.language) || 'en';
    if (language !== this._language) {
      this._language = language;
      this._t = translator(language);
      this._relabel();
    }
    this._applyClock();
  }

  /**
   * A Cast screen signs in as a user of its own, whose profile nobody sets: there the language
   * and the region of Home Assistant itself apply. Elsewhere the profile of the user does.
   */
  _castSetting(hass, name) {
    if (!isCastReceiver() || !hass || !hass.config) return '';
    const { language, country } = hass.config;
    if (name === 'language') return language || '';
    return language && country ? `${language}-${country}` : language || '';
  }

  _applyClock() {
    if (!this._view) return;
    const hass = this._hass;
    const language = this._language || 'en';
    const region = this._castSetting(hass, 'region');
    this._view.setClock({
      timeZone: (hass && hass.config && hass.config.time_zone) || '',
      hour12: region ? wantsTwelveHours('language', region) : wantsTwelveHours(hass && hass.locale ? hass.locale.time_format : 'language', language),
      language,
    });
  }

  get hass() {
    return this._hass;
  }

  connectedCallback() {
    this._connected = true;
    if (typeof ResizeObserver !== 'undefined') {
      this._observer = new ResizeObserver(this._onResize);
      this._observer.observe(this);
    }
    window.addEventListener('resize', this._onResize);
    window.addEventListener('error', this._onError);
    window.addEventListener('unhandledrejection', this._onError);
    this._client.start();
    if (this._view) this._view.resume();
    this._scheduleResize();
    this._invalidate();
  }

  disconnectedCallback() {
    this._connected = false;
    if (this._observer) this._observer.disconnect();
    this._observer = null;
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('error', this._onError);
    window.removeEventListener('unhandledrejection', this._onError);
    this._client.stop();
    if (this._view) this._view.pause();
    forgetWaiting(this._redraw);
    clearTimeout(this._paperTimer);
    this._paperTimer = null;
    for (const timer of [this._timer, this._wakeTimer, this._volumeTimer, this._volumeHideTimer, this._volumeSettleTimer]) clearTimeout(timer);
    if (this._frame) cancelAnimationFrame(this._frame);
    if (this._resizeFrame) cancelAnimationFrame(this._resizeFrame);
    this._frame = 0;
    this._resizeFrame = 0;
  }

  getCardSize() {
    return 4;
  }

  getGridOptions() {
    return { columns: 12, rows: 'auto', min_columns: 6 };
  }

  // -- DOM ----------------------------------------------------------------

  _build() {
    const root = this.shadowRoot;
    root.innerHTML = `<style>${DISPLAY_CSS}${LYRICS_CSS}${WEATHER_CSS}</style>${SKELETON}`;
    this._stage = root.querySelector('.stage');
    this._stage.dataset.theme = this._config.theme;
    this._stage.classList.toggle('lyrics-only', this.constructor.lyricsOnly);
    this._nowPlaying = root.querySelector('.now-playing');
    this._stage.dataset.cover = this._config.cover;
    // A screen with nothing to press with, such as a TV, needs no buttons.
    const pointerless = typeof matchMedia === 'function' && matchMedia('(any-pointer: none)').matches;
    this._stage.classList.toggle('no-controls', this._config.controls === 'never' || (this._config.controls === 'auto' && pointerless));
    this._artBox = root.querySelector('.art-box');
    this._art = null;
    this._canvas = null;
    this._artRadio = false;
    // A station logo is always the plain picture, so every card that draws sleeves has both.
    if (this._config.cover === 'plain' || !this.constructor.lyricsOnly) {
      this._art = this._artBox.appendChild(document.createElement('img'));
      this._art.className = 'art';
      this._art.alt = '';
      this._art.hidden = true;
      const station = this._artBox.appendChild(document.createElement('div'));
      station.className = 'station';
      station.innerHTML = RADIO_ICON();
    }
    if (this._config.cover !== 'plain' && !this.constructor.lyricsOnly) {
      this._canvas = this._artBox.appendChild(document.createElement('canvas'));
      this._canvas.className = 'cover';
      loadTextures(this._redraw);
    }
    const model = this._model;
    this._view = new LyricsView(root.querySelector('.lyrics-body'), {
      t: this._t,
      // The screen's own clock may be wrong; the server's is not.
      now: () => (model.clock.ready ? model.serverNow(performance.now()) * 1000 : Date.now()),
    });
    this._applyClock();
    for (const button of root.querySelectorAll('.controls button')) button.addEventListener('click', () => this._pressed(button));
    this._layout = null;
    this._shown = undefined;
    this._artUrl = null;
    this._names = '';
    this._relabel();
    this._scheduleResize();
    this._invalidate();
  }

  _relabel() {
    const root = this.shadowRoot;
    if (!this._stage) return;
    const t = this._t;
    this._view.setTranslator(t);
    this._artBox.setAttribute('aria-label', t('cover'));
    root.querySelector('.progress-track').setAttribute('aria-label', t('progress'));
    const labels = { volume_down: 'volume_down', volume_up: 'volume_up', media_previous_track: 'previous', media_next_track: 'next' };
    for (const button of root.querySelectorAll('.controls button')) {
      const key = labels[button.dataset.command];
      if (key) button.setAttribute('aria-label', t(key));
    }
    this._invalidate();
  }

  _scheduleResize() {
    if (this._resizeFrame || !this._connected) return;
    this._resizeFrame = requestAnimationFrame(() => {
      this._resizeFrame = 0;
      this._resize();
    });
  }

  _resize() {
    const stage = this._stage;
    if (!stage || !this._config) return;
    const width = this.getBoundingClientRect().width;
    if (this._config.mode === 'auto' && !width) return;
    const layout = resolveLayout(this._config.mode, width);
    if (layout !== this._layout) {
      this._layout = layout;
      stage.dataset.layout = layout;
      this._view.setLayout(layout);
    }
    if (this._config.fullScreen && layout !== 'column') {
      // A full-screen panel: fill the viewport below the card's top edge.
      const top = Math.max(0, this.getBoundingClientRect().top);
      const height = Math.max(180, Math.floor(window.innerHeight - top));
      stage.style.height = `${height}px`;
      // The left section is drawn for 348 x 600 and grows with the screen as a whole. It is a
      // third of the width, but never so wide that a square cover leaves no room below it.
      const side = Math.max(130, Math.round(Math.min(width * 0.34, height * 0.58)));
      stage.style.setProperty('--side', `${side}px`);
      this._unit = side / 348;
      stage.style.setProperty('--u', this._unit.toFixed(3));
      this._drawCover();
      this.style.background = this._config.theme === 'dark' ? '#000' : '#fff';
    } else {
      stage.style.height = this._config.height;
      this.style.background = '';
    }
    this._view.fit();
    this._fitNames();
  }

  _describe() {
    const stage = this._stage;
    const gap = stage ? Math.round(window.innerHeight - stage.getBoundingClientRect().bottom) : null;
    const media = (query) => typeof matchMedia === 'function' && matchMedia(query).matches;
    const load = window.nestLyricPanelLoad;
    return {
      ua: navigator.userAgent,
      viewport: [window.innerWidth, window.innerHeight],
      layout: this._layout || '',
      gap,
      // What decides whether buttons make sense here, and how long the card took to arrive.
      pixel_ratio: window.devicePixelRatio || 1,
      pointer: media('(any-pointer: none)') ? 'none' : media('(any-pointer: coarse)') ? 'coarse' : 'fine',
      touch_points: navigator.maxTouchPoints || 0,
      load_ms: load && load.ready !== null ? [load.started, load.ready] : null,
    };
  }

  // -- updates ------------------------------------------------------------

  _onMessage(message) {
    try {
      const part = this._model.apply(message, performance.now());
      if (part === 'state') this._heardState();
      if (part) this._invalidate();
    } catch (error) {
      this._client.noteError(error && error.stack ? error.stack : String(error));
    }
  }

  _invalidate() {
    if (this._frame || !this._connected || !this._stage) return;
    this._frame = requestAnimationFrame(() => {
      this._frame = 0;
      try {
        this._update();
      } catch (error) {
        this._client.noteError(error && error.stack ? error.stack : String(error));
        console.error('Nest Lyric Panel:', error);
      }
    });
  }

  _wake(delayMs) {
    clearTimeout(this._wakeTimer);
    this._wakeTimer = setTimeout(() => this._invalidate(), Math.max(16, delayMs));
  }

  _heardState() {
    const model = this._model;
    if (model.version && model.version !== VERSION) this._versionMismatch(model.version);
    const session = model.session;
    const can = (session && session.can) || {};
    this._volume.configure(session ? session.player : null, { canSet: can.volume_set, canStep: can.volume_step });
    const shown = session ? this._volume.report(session.volume_level, performance.now()) : null;
    if (shown) this._showVolume(shown.sign, shown.percent);
    if (model.next && model.next.artwork_url) this._images.load(this._url(model.next.artwork_url));
    if (this._view) this._view.setWeather(model.weather);
  }

  /** A newer server than this page: a Cast screen reloads itself once. */
  _versionMismatch(serverVersion) {
    if (this._reloadChecked) return;
    if (!this._mismatchNoted) {
      this._mismatchNoted = true;
      this._client.noteError(`Card ${VERSION} is older or newer than the integration ${serverVersion}`);
    }
    if (!isCastReceiver()) return;
    // A reload drops the view from the Cast display, and the zone only shows it again
    // while music plays. So wait for playback rather than strand an idle screen.
    const session = this._model.session;
    if (!session || session.state !== 'playing') return;
    this._reloadChecked = true;
    try {
      if (sessionStorage.getItem(RELOAD_KEY) === serverVersion) return;
      sessionStorage.setItem(RELOAD_KEY, serverVersion);
    } catch (error) {
      /* storage unavailable: reload anyway, the server will show the page again if needed */
    }
    setTimeout(() => location.reload(), 500);
  }

  _url(path) {
    if (!path) return '';
    return path.startsWith('/') && this._hass && typeof this._hass.hassUrl === 'function' ? this._hass.hassUrl(path) : path;
  }

  _artworkUrl(track) {
    const artwork = track && track.artwork;
    return artwork && artwork.state === 'ready' && artwork.url ? this._url(artwork.url) : '';
  }

  _update() {
    const now = performance.now();
    const model = this._model;
    const incoming = model.track;
    const url = this._artworkUrl(incoming);
    if (url) this._images.load(url);
    this._renderControls();

    const shownKey = this._shown === undefined ? null : this._shown ? this._shown.key : null;
    const first = this._shown === undefined;
    const ready = model.ready(incoming, now, this._config.syncOffset, (path) => this._images.settled(this._url(path)));
    const decision = first && !incoming && model.clock.ready
      ? { action: 'commit' }
      : this._transition.update(now, shownKey, { key: incoming ? incoming.key : null, ready });
    if (decision.action === 'commit' && (model.clock.ready || !incoming)) {
      this._commit(incoming, now);
    } else if (decision.action === 'wait') {
      this._wake(decision.waitMs);
    } else {
      this._refresh(now);
    }
    this._tick();
  }

  /** Replace the track on screen: names, cover and lyrics change together, in place. */
  _commit(track, now) {
    this._shown = track ? { key: track.key } : null;
    this._shownAt = now;
    // A live stream has no length to show progress for, and a station logo is no record sleeve.
    const radio = Boolean(track && track.radio);
    this._stage.classList.toggle('radio', radio);
    // A station that does not name its song: its name alone, in the middle of the free space.
    this._stage.classList.toggle('on-air', radio && !track.artist);
    const cover = radio && this._art ? 'plain' : this._config.cover;
    if (this._stage.dataset.cover !== cover) {
      this._stage.dataset.cover = cover;
      this._scheduleResize();
    }
    this._renderNames(track);
    this._renderArt(track);
    this._renderLyrics(now);
  }

  /** Same track as before: bring in whatever arrived late. */
  _refresh(now) {
    if (this._shown === undefined) return;
    const track = this._model.track;
    const shownKey = this._shown ? this._shown.key : null;
    if ((track ? track.key : null) !== shownKey) return; // a change is waiting; keep the old track intact
    this._renderNames(track);
    this._renderArt(track);
    this._renderLyrics(now);
  }

  _renderNames(track) {
    const title = (track && track.title) || '';
    const artist = (track && track.artist) || '';
    const album = (track && track.album) || '';
    const signature = JSON.stringify([title, artist, album]);
    if (signature === this._names) return;
    this._names = signature;
    this.shadowRoot.querySelector('.name-box.song .name-text').textContent = title;
    this.shadowRoot.querySelector('.name-box.performer .name-text').textContent = artist;
    this.shadowRoot.querySelector('.album').textContent = album;
    this._fitNames();
  }

  /** The largest size at which each name fits its part; the performer is never larger than the title. */
  _fitNames() {
    if (!this._stage || this._layout === 'column') return;
    // A station name has the whole space to itself; it would grow into two huge lines without a cap.
    let limit = Math.round((this._stage.classList.contains('on-air') ? 52 : 96) * this._unit);
    for (const box of this.shadowRoot.querySelectorAll('.name-box')) {
      if (box.clientWidth < 1 || box.clientHeight < 1) continue;
      const label = box.querySelector('.name-text');
      let low = 10;
      let high = Math.max(10, limit);
      let best = 10;
      while (low <= high) {
        const size = (low + high) >> 1;
        label.style.fontSize = `${size}px`;
        if (label.scrollHeight <= box.clientHeight + 1 && label.scrollWidth <= box.clientWidth + 1) {
          best = size;
          low = size + 1;
        } else {
          high = size - 1;
        }
      }
      label.style.fontSize = `${best}px`;
      if (label.textContent) limit = Math.floor(best * 0.8);
    }
  }

  /** Show the cover of the shown track, or the empty sleeve. */
  _renderArt(track) {
    let url = this._artworkUrl(track);
    if (url && !this._images.usable(url)) {
      // Not loaded yet (or broken): keep what is there only if it belongs to this track.
      if (!this._images.settled(url)) return this._artFor === (track && track.key) ? undefined : this._setArt('', track);
      url = '';
    }
    this._setArt(url, track);
    return undefined;
  }

  _setArt(url, track) {
    this._artFor = track ? track.key : null;
    if (url === this._artUrl) return;
    // The cover that leaves goes under the stack, unless the sleeve below is the same one.
    // A station logo never does: it was no record.
    const previous = this._artUrl;
    if (previous && !this._artRadio && previous !== this._history[0]) {
      this._history.unshift(previous);
      this._history.length = Math.min(this._history.length, 3);
    }
    this._artUrl = url;
    this._artRadio = Boolean(url && track && track.radio);
    // A station logo gets the ground its drawing was made for.
    this._artBox.dataset.ground = this._artRadio ? logoGround(this._images.image(url)) : '';
    if (this._art) {
      this._art.hidden = !url;
      if (url) this._art.src = url;
      else this._art.removeAttribute('src');
    }
    this._drawCover();
  }

  /** Draw the sleeves at the real pixels of the screen. Cheap to call: it happens on changes only. */
  _drawCover() {
    const canvas = this._canvas;
    if (!canvas || this._layout === 'column' || !this._layout || this._stage.dataset.cover === 'plain') return;
    // Sharp, but bounded: blurred shadows on a canvas of a 4K panel would cost a slow screen dearly.
    const pixels = Math.min(MAX_COVER_PIXELS, Math.round(CANVAS_UNITS * this._unit * Math.min(2, window.devicePixelRatio || 1)));
    if (canvas.width !== pixels) {
      canvas.width = pixels;
      canvas.height = pixels;
    }
    drawCover(canvas, {
      style: this._config.cover,
      theme: this._config.theme,
      cover: this._images.image(this._artUrl),
      history: this._history.slice(0, HISTORY[this._config.cover]).map((url) => this._images.image(url)),
      paper: this._paperReady,
    });
    if (!this._paperReady && !this._paperTimer) {
      // The first picture does not wait for the worn paper; it is added a moment later.
      this._paperTimer = setTimeout(() => {
        this._paperTimer = null;
        this._paperReady = true;
        this._drawCover();
      }, 60);
    }
  }

  _lyricsContent(now) {
    const model = this._model;
    const track = model.track;
    if (!track) return model.session ? { key: null, status: 'no_track' } : null;
    const lyrics = model.lyricsFor(track.key);
    if (!lyrics || lyrics.status === 'searching') {
      // A cached track answers at once; only a real search shows the indicator.
      const waited = now - this._shownAt;
      if (waited < SEARCH_DELAY_MS) {
        this._wake(SEARCH_DELAY_MS - waited);
        return { key: track.key, status: 'empty' };
      }
      return { key: track.key, status: 'searching' };
    }
    if (lyrics.status !== 'found') return { key: track.key, status: lyrics.status };
    return {
      key: track.key,
      status: 'found',
      synced: lyrics.synced,
      lines: lyrics.lines,
      translation: lyrics.translation,
      // Space is kept for translations from the start, so that lines never move when they arrive.
      reserve: lyrics.translation.state === 'pending' || lyrics.translation.state === 'ready',
    };
  }

  _renderLyrics(now) {
    const content = this._lyricsContent(now);
    this._view.show(content);
    const problems = [];
    if (this._config.showProblems && content) {
      const lyrics = content.key ? this._model.lyricsFor(content.key) : null;
      // A song on a station is never synchronised: saying so every time would be noise.
      const stream = this._model.track && this._model.track.radio && lyrics && lyrics.note && lyrics.note.code === 'duration_unknown';
      if (lyrics && lyrics.status === 'found' && !lyrics.synced && !stream) problems.push(noteText(this._t, lyrics.note));
      if (lyrics && lyrics.status === 'error') problems.push(this._t('source_unavailable'));
      if (lyrics && lyrics.translation && lyrics.translation.state === 'error') problems.push(this._t('translation_unavailable'));
    }
    this._view.setBadge(problems);
  }

  _renderControls() {
    const session = this._model.session;
    const can = (session && session.can) || {};
    // A Cast session buffers at every track change; the button must not flicker.
    const playing = Boolean(session && (session.state === 'playing' || session.state === 'buffering'));
    for (const button of this.shadowRoot.querySelectorAll('.controls button')) {
      const command = button.dataset.command;
      let allowed;
      if (command === 'volume_down' || command === 'volume_up') allowed = can.volume_set || can.volume_step;
      else if (command === 'media_previous_track') allowed = can.previous;
      else if (command === 'media_next_track') allowed = can.next;
      else allowed = playing ? can.pause : can.play;
      button.disabled = !session || !allowed;
      if (command === 'media_play_pause') {
        const label = this._t(playing ? 'pause' : 'play');
        if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
        const icon = playing ? 'mdi:pause' : 'mdi:play';
        const element = button.querySelector('ha-icon');
        if (element.getAttribute('icon') !== icon) element.setAttribute('icon', icon);
      }
    }
  }

  /** Position-driven parts: progress bar and the highlighted line. */
  _tick() {
    clearTimeout(this._timer);
    if (!this._connected || this._shown === undefined) return;
    const model = this._model;
    const now = performance.now();
    const settled = this._volume.settle(now);
    if (settled) this._showVolume(settled.sign, settled.percent);
    const track = model.track;
    if ((track ? track.key : null) !== (this._shown ? this._shown.key : null)) return; // frozen during a transition
    const session = model.session;
    const position = session ? model.position(now) : null;
    this._renderProgress(session, position);
    const lyrics = track ? model.lyricsFor(track.key) : null;
    const offset = model.syncOffset(this._config.syncOffset);
    const synced = lyrics && lyrics.status === 'found' && lyrics.synced;
    if (synced) this._view.setPosition(position === null ? null : position + offset);
    else if (lyrics && lyrics.status === 'found') {
      // Plain lyrics turn their pages in the pace of the song. A stream reports no length and its
      // position is the stream's, so there the time since the song appeared has to do.
      const length = session && session.duration > 0 ? session.duration : null;
      const elapsed = length && position !== null ? position : (now - this._shownAt) / 1000;
      const playing = !session || session.state === 'playing' || session.state === 'buffering';
      this._view.setPace({ elapsed, duration: length || lyrics.duration, at: now, playing });
    }
    if (!session || session.state !== 'playing' || position === null) return;
    let wait = 1000 - ((position * 1000) % 1000);
    if (synced) {
      const until = untilNextLine(lyrics.lines, position + offset);
      if (until !== null) wait = Math.min(wait, until * 1000);
    }
    this._timer = setTimeout(() => this._tick(), Math.max(30, Math.min(1000, wait + 15)));
  }

  /** The bar keeps its place in every state; times appear only when a track has a length. */
  _renderProgress(session, position) {
    const box = this.shadowRoot.querySelector('.progress');
    const key = this._shown ? this._shown.key : null;
    let duration = key && session ? session.duration : null;
    if (duration > 0) this._duration = { key, seconds: duration };
    else if (key && this._duration && this._duration.key === key) duration = this._duration.seconds;
    const track = box.querySelector('.progress-track');
    const known = duration > 0 && position !== null;
    const percentage = known ? (Math.min(position, duration) / duration) * 100 : 0;
    track.style.setProperty('--progress', `${percentage}%`);
    if (known) track.setAttribute('aria-valuenow', String(Math.round(percentage)));
    else track.removeAttribute('aria-valuenow');
    box.querySelector('.elapsed').textContent = duration > 0 ? (known ? formatTime(position) : '—:—') : '';
    box.querySelector('.duration').textContent = duration > 0 ? formatTime(duration) : '';
  }

  // -- actions ------------------------------------------------------------

  _call(service, entity, data) {
    if (!this._hass || !entity) return Promise.resolve();
    return Promise.resolve(this._hass.callService('media_player', service, { entity_id: entity, ...(data || {}) })).catch((error) => {
      console.error('Nest Lyric Panel:', error);
    });
  }

  _pressed(button) {
    const session = this._model.session;
    if (!session || button.disabled) return;
    const command = button.dataset.command;
    if (command === 'volume_up' || command === 'volume_down') {
      const now = performance.now();
      const shown = this._volume.press(command === 'volume_up' ? 1 : -1, now);
      if (shown) this._showVolume(shown.sign, shown.percent);
      clearTimeout(this._volumeSettleTimer);
      this._volumeSettleTimer = setTimeout(() => this._tick(), this._volume.holdMs + 50);
      return;
    }
    this._call(command, session.player);
  }

  _showVolume(sign, percent) {
    const box = this.shadowRoot.querySelector('.volume-indicator');
    if (!box) return;
    box.querySelector('.volume-sign').textContent = sign;
    const value = box.querySelector('.volume-value');
    const text = percent === null || percent === undefined ? '—' : String(percent);
    if (text !== value.textContent || box.hidden) {
      value.textContent = text;
      // Louder: the number comes up from below. Quieter: it comes down from above.
      value.style.setProperty('--volume-shift', sign === '+' ? '1em' : '-1em');
      value.classList.remove('changed');
      void value.offsetWidth;
      value.classList.add('changed');
    }
    box.hidden = false;
    clearTimeout(this._volumeTimer);
    clearTimeout(this._volumeHideTimer);
    requestAnimationFrame(() => box.classList.add('visible'));
    this._volumeTimer = setTimeout(() => {
      box.classList.remove('visible');
      this._volumeHideTimer = setTimeout(() => {
        box.hidden = true;
      }, 220);
    }, VOLUME_VISIBLE_MS);
  }
}

/** The lyrics-only card kept for dashboards that already use it. */
export class NestLyricPanelCard extends NestLyricDisplay {
  static get lyricsOnly() {
    return true;
  }
}
