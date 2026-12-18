/**
 * The lyrics area: synchronised lines, plain text, or the ambient screen.
 *
 * It renders what it is given and nothing else. A new track gets a new "sheet"
 * that replaces the old one in place; within a track only the parts that
 * changed are touched, so nothing flickers or jumps.
 *
 * Whenever there are no lyrics to show (searching, not found, a station, an error)
 * the ambient screen stands in: a clock, the weather and one line of status. It is
 * built once and only its line changes, so a run of tracks without lyrics never blinks.
 */
import { clockParts } from './i18n.js';
import { activeIndex } from './timeline.js';
import { renderWeather } from './weather-view.js';
import { balancedRows, rowLimit } from './wrap.js';

export const LYRICS_CSS = `
.lv{position:relative;height:100%;min-height:0;overflow:hidden;color:var(--nlp-text);--nlp-inset-left:12px;--nlp-inset-right:12px}
.lv[data-layout=compact],.lv[data-layout=wide]{--nlp-inset-left:4px;--nlp-inset-right:4px}
.lv .sheet{position:absolute;top:0;right:0;bottom:0;left:0;overflow:hidden}
.lv .lines{position:absolute;left:var(--nlp-inset-left);right:var(--nlp-inset-right);top:50%;text-align:center;transition:transform .35s ease;will-change:transform}
.lv .line{font:700 22px/1.35 system-ui;opacity:.53;padding:6.24px 0;transition:opacity .25s}
.lv .line.active{opacity:1}
.lv .original{display:block;white-space:normal;overflow-wrap:anywhere;line-height:1.15}
.lv .translation{display:block;font:400 16px/1.3 system-ui;color:var(--nlp-secondary);margin-top:4px;overflow-wrap:anywhere;transition:opacity .35s}
.lv .translation:empty{display:none}
.lv .translation.pending{opacity:0}
.lv .reserve .line:not(.empty) .translation{display:block;min-height:1.3em}
.lv[data-layout=compact] .synced .original,.lv[data-layout=wide] .synced .original{display:flex;flex-direction:column;gap:4px}
.lv .row{display:block;white-space:nowrap;line-height:1}
.lv[data-layout=compact] .synced .translation,.lv[data-layout=wide] .synced .translation{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:20px;line-height:26px}
.lv[data-layout=compact] .synced.reserve .line:not(.empty) .translation,.lv[data-layout=wide] .synced.reserve .line:not(.empty) .translation{height:26px;min-height:0}
.lv .sheet.unsynced{overflow-y:auto;scrollbar-width:thin}
.lv .unsynced .lines{position:static;transform:none!important;padding:0 var(--nlp-inset-right) 0 var(--nlp-inset-left);column-count:2;column-gap:20px;text-align:left}
.lv .sheet.paged{overflow:hidden;touch-action:pan-y}
.lv .paged .lines{position:absolute;top:var(--page-top,12px);bottom:var(--page-bottom,30px);left:var(--nlp-inset-left);right:var(--nlp-inset-right);padding:0;column-fill:auto;column-gap:var(--page-gap,24px);transform:translateX(var(--page-shift,0px))!important;transition:transform .6s ease}
.lv .pager{position:absolute;left:0;right:0;bottom:10px;display:flex;justify-content:center;gap:7px;pointer-events:none}
.lv .pager[hidden]{display:none}
.lv .pager span{width:7px;height:7px;border-radius:50%;background:var(--nlp-text);opacity:.22;transition:opacity .3s}
.lv .pager span.on{opacity:.75}
.lv[data-layout=column] .unsynced .lines{column-count:1;padding-top:6px;padding-bottom:6px}
.lv .unsynced .line{break-inside:avoid;page-break-inside:avoid;font-size:var(--fit-size,15px);line-height:1.35;font-weight:500;padding:2px 0;opacity:1}
.lv .unsynced .line.empty{padding:4px 0}
.lv .unsynced .translation{font-size:calc(var(--fit-size,15px) * .9);margin-top:4px}
.lv .ambient{position:absolute;top:0;right:0;bottom:0;left:0;container-type:size}
.lv .ambient[hidden]{display:none}
.lv .ambient-body{height:100%;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:5cqh;padding:12px;box-sizing:border-box;text-align:center}
.lv .clock{display:flex;align-items:baseline;justify-content:center;color:var(--nlp-text);font:700 min(32cqh,24cqw)/1 system-ui;font-variant-numeric:tabular-nums;letter-spacing:-.02em}
.lv .clock .colon{padding:0 .04em;animation:nlpColon 1s steps(1,end) infinite}
.lv .clock .period{font-size:.3em;font-weight:600;margin-left:.25em;color:var(--nlp-secondary)}
.lv .clock .period:empty{display:none}
@keyframes nlpColon{50%{opacity:.15}}
.lv .ambient .weather{font-size:min(5.4cqh,3.6cqw);font-weight:500}
.lv .caption{min-height:1.2em;font:600 max(11px,min(3.6cqh,2.6cqw))/1.2 system-ui;letter-spacing:.18em;text-transform:uppercase;color:var(--nlp-muted);opacity:.75}
/* Among other cards of a dashboard: the egg and the status, as before there was a clock. */
.lv .ambient .icon{display:none}
.lv[data-layout=column] .ambient .clock,.lv[data-layout=column] .ambient .weather{display:none}
.lv[data-layout=column] .ambient-body{gap:clamp(8px,3vh,22px)}
.lv[data-layout=column] .ambient .icon{display:block;width:min(38%,160px);max-height:40%;color:var(--nlp-secondary)}
.lv[data-layout=column] .ambient .icon:empty{display:none}
.lv .ambient .icon svg{display:block;width:100%;height:auto;max-height:100%;overflow:visible}
.lv .ambient .lens{animation:nlpLens 2.4s ease-in-out infinite}
@keyframes nlpLens{0%,100%{transform:translateX(-13px)}50%{transform:translateX(13px)}}
.lv[data-layout=column] .caption{font:600 clamp(16px,3.2vw,30px)/1.2 system-ui;letter-spacing:0;text-transform:none;color:var(--nlp-secondary);opacity:1}
.wave{animation:nlpWave 2.4s ease-in-out infinite}
.wave.outer{animation-delay:.4s}
@keyframes nlpWave{0%,100%{opacity:.25}40%{opacity:1}}
.lv .dots span{animation:nlpDot 1.2s infinite}
.lv .dots span:nth-child(2){animation-delay:.2s}
.lv .dots span:nth-child(3){animation-delay:.4s}
@keyframes nlpDot{0%,70%,100%{opacity:.25}35%{opacity:1}}
.lv .fade{position:absolute;left:0;right:0;height:9%;min-height:14px;max-height:64px;pointer-events:none;z-index:2}
.lv .fade.top{top:0;background:linear-gradient(to bottom,rgba(var(--nlp-bg-rgb),.9) 0%,rgba(var(--nlp-bg-rgb),.55) 38%,rgba(var(--nlp-bg-rgb),.18) 72%,rgba(var(--nlp-bg-rgb),0) 100%)}
.lv .fade.bottom{bottom:0;background:linear-gradient(to top,rgba(var(--nlp-bg-rgb),.9) 0%,rgba(var(--nlp-bg-rgb),.55) 38%,rgba(var(--nlp-bg-rgb),.18) 72%,rgba(var(--nlp-bg-rgb),0) 100%)}
.lv.plain .fade{display:none}
.lv .badge{position:absolute;right:5px;bottom:5px;z-index:10;max-width:90%;padding:3px 7px;border-radius:6px;background:rgba(32,33,36,.8);color:#fff;font:500 11px/1.3 system-ui;pointer-events:none;text-align:right}
.lv .badge[hidden]{display:none}
@media(prefers-reduced-motion:reduce){
  .lv .lines{transition:none}
  .lv .dots span{animation:none;opacity:1}
  .lv .paged .lines{transition:none}
  .lv .ambient .lens{animation:none}
  .wave{animation:none;opacity:.8}
  .lv .clock .colon{animation:none}
}
`;

const EGG = 'M60 6C88 6 103 48 103 74C103 100 84 114 60 114C36 114 17 100 17 74C17 48 32 6 60 6Z';
const ACCENT = '#ff7a45';
const egg = (transform, inside) =>
  `<g transform="${transform}"><path d="${EGG}" fill="none" stroke="currentColor" stroke-width="6"/>${inside}</g>`;
/** The egg of the logo: a magnifier searches its lines; when nothing was found, the lines fade and a cross appears. */
const STATUS_ICON = (searching) => {
  const body = searching
    ? egg(
        'translate(60 62) scale(.8) translate(-60 -60)',
        `<path d="M41 54h38M43 93h34" stroke="currentColor" stroke-width="8" stroke-linecap="round" opacity=".4"/><path d="M33 75.5q4.5-8 9 0t9 0t9 0t9 0t9 0t9 0" fill="none" stroke="${ACCENT}" stroke-width="7" stroke-linecap="round" opacity=".5"/>`,
      ) +
      `<g class="lens"><circle cx="60" cy="70" r="19" fill="var(--nlp-bg)" stroke="currentColor" stroke-width="5"/><path d="M47 70q3.25-7 6.5 0t6.5 0t6.5 0t6.5 0" fill="none" stroke="${ACCENT}" stroke-width="5" stroke-linecap="round"/><path d="M74 84l15 15" stroke="currentColor" stroke-width="7" stroke-linecap="round"/></g>`
    : egg(
        'translate(54 56) scale(.82) translate(-60 -60)',
        '<path d="M41 54h38M36 75.5h48M43 93h34" stroke="currentColor" stroke-width="8" stroke-linecap="round" opacity=".3"/>',
      ) +
      `<circle cx="88" cy="92" r="21" fill="var(--nlp-bg)"/><circle cx="88" cy="92" r="16" fill="${ACCENT}"/><path d="M81.5 85.5l13 13M94.5 85.5l-13 13" stroke="var(--nlp-bg)" stroke-width="4.5" stroke-linecap="round"/>`;
  return `<svg viewBox="8 4 106 112" aria-hidden="true">${body}</svg>`;
};

/** A station without a logo of its own: the egg sends out waves from a mast. */
export const RADIO_ICON = () =>
  `<svg viewBox="8 4 106 112" aria-hidden="true">${egg(
    'translate(60 62) scale(.8) translate(-60 -60)',
    `<path d="M60 72v24M50 97h20" stroke="currentColor" stroke-width="7" stroke-linecap="round" opacity=".45"/><circle cx="60" cy="64" r="7" fill="${ACCENT}"/>` +
      `<path class="wave" d="M47 52a18 18 0 0 0 0 24M73 52a18 18 0 0 1 0 24" fill="none" stroke="${ACCENT}" stroke-width="6" stroke-linecap="round"/>` +
      `<path class="wave outer" d="M37 44a30 30 0 0 0 0 40M83 44a30 30 0 0 1 0 40" fill="none" stroke="${ACCENT}" stroke-width="6" stroke-linecap="round"/>`,
  )}</svg>`;

const MAX_ROW_PX = 500;
const DEFAULT_SONG_SECONDS = 210;
const MANUAL_PAGE_MS = 30000;
const SWIPE_PX = 40;
const TRANSLATION_PX = 20;
const MIN_TEXT_PX = 10;

const element = (tag, className) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
};

let measureContext = null;
/** Text width in pixels at the given CSS font, without touching layout. */
function textWidth(text, font) {
  if (!measureContext) measureContext = document.createElement('canvas').getContext('2d');
  if (!measureContext) return 0;
  measureContext.font = font;
  return measureContext.measureText(text).width;
}

export class LyricsView {
  /**
   * @param {HTMLElement} root
   * @param {{t: (key: string, values?: object) => string}} options
   */
  constructor(root, { t, now }) {
    this.root = root;
    this.t = t;
    this.now = now || (() => Date.now());
    this.clockOptions = {};
    this.clockTimer = null;
    this.weather = null;
    this.layout = 'column';
    this.pages = 1;
    this.page = 0;
    this.pace = null;
    this.manual = null;
    this.pageTimer = null;
    this.content = null;
    this.signature = '';
    this.sheet = null;
    this.box = null;
    this.centers = [];
    this.active = -2;
    this.fitWidth = 0;
    this.family = 'system-ui';
    root.classList.add('lv');
    root.dataset.layout = this.layout;
    root.append(element('div', 'fade top'), element('div', 'fade bottom'));
    this.ambient = element('div', 'ambient');
    this.ambient.hidden = true;
    this.ambient.innerHTML =
      '<div class="ambient-body"><div class="icon"></div><div class="clock"><span class="hours"></span><span class="colon">:</span><span class="minutes"></span><span class="period"></span></div>' +
      '<div class="weather"></div><div class="caption"></div></div>';
    this.clockBox = this.ambient.querySelector('.clock');
    this.weatherBox = this.ambient.querySelector('.weather');
    this.caption = this.ambient.querySelector('.caption');
    this.icon = this.ambient.querySelector('.icon');
    this.captionKey = null;
    this.badge = element('div', 'badge');
    this.badge.hidden = true;
    root.append(this.ambient, this.badge);
    this._renderWeather();
  }

  setTranslator(t) {
    if (t === this.t) return;
    this.t = t;
    this._renderWeather();
    this._setCaption(this.captionKey, true);
  }

  /** Time zone, 12 or 24 hours and language of the clock on the ambient screen. */
  setClock(options) {
    const next = { timeZone: options.timeZone || '', hour12: Boolean(options.hour12), language: options.language || 'en' };
    if (JSON.stringify(next) === JSON.stringify(this.clockOptions)) return;
    this.clockOptions = next;
    this._tickClock();
  }

  /** The weather outside, shown under the clock; null shows none. */
  setWeather(weather) {
    const next = weather || null;
    if (JSON.stringify(next) === JSON.stringify(this.weather)) return;
    this.weather = next;
    this._renderWeather();
  }

  _renderWeather() {
    renderWeather(this.weatherBox, this.weather, this.t);
  }

  /** The card left the page: no timers while nobody looks. */
  pause() {
    clearTimeout(this.clockTimer);
    this.clockTimer = null;
    clearTimeout(this.pageTimer);
    this.pageTimer = null;
  }

  resume() {
    this._tickClock();
    this._applyPage(false);
  }

  setLayout(layout) {
    if (layout === this.layout) return;
    this.layout = layout;
    this.root.dataset.layout = layout;
    this._rebuild(false);
  }

  /** Problems worth telling the user about; an empty list hides the badge. */
  setBadge(texts) {
    const text = texts.filter(Boolean).join(' · ');
    if (this.badge.textContent !== text) this.badge.textContent = text;
    this.badge.hidden = !text;
  }

  /**
   * Show lyrics or a status.
   * @param {{key: string|null, status: string, synced?: boolean, lines?: Array, translation?: {state: string, lines: Map<number,string>}}|null} content
   */
  show(content) {
    // The text itself is part of the signature: the server may send the same lyrics again
    // (a late duration, a reconnect), and that must not rebuild what is on screen.
    const text = content && content.lines ? content.lines.map((line) => `${line.t === undefined ? '' : line.t}:${line.x}`).join('\n') : '';
    const signature = content ? [content.key, content.status, content.synced ? 1 : 0, content.reserve ? 1 : 0, text].join('|') : '';
    if (signature === this.signature) {
      this.content = content;
      if (content && content.status === 'found') this.applyTranslations();
      return;
    }
    this.content = content;
    this.signature = signature;
    this._rebuild();
  }

  _rebuild() {
    clearTimeout(this.pageTimer);
    this.pageTimer = null;
    this.pages = 1;
    this.page = 0;
    this.manual = null;
    const previous = this.sheet;
    this.sheet = null;
    this.box = null;
    this.centers = [];
    this.active = -2;
    this.fitWidth = 0;
    if (previous) previous.remove();
    const content = this.content;
    const lyrics = Boolean(content && content.status === 'found' && content.lines && content.lines.length);
    if (!lyrics) {
      this.root.classList.remove('plain');
      this._showAmbient(content);
      return;
    }
    this._showAmbient(null);
    const sheet = element('div', 'sheet');
    this._buildLines(sheet, content);
    // Plain text is laid out to fit; the edge shadows are for lines that scroll.
    this.root.classList.toggle('plain', sheet.classList.contains('unsynced'));
    this.root.insertBefore(sheet, this.badge);
    this.sheet = sheet;
    this.fit();
  }

  /**
   * The ambient screen for a content without lyrics. Nothing (playback over) hides it; a new track
   * that has not started its search yet keeps it, without a line, so that it does not blink.
   */
  _showAmbient(content) {
    if (!content) {
      this.ambient.hidden = true;
      this._setCaption(null);
      this._tickClock();
      return;
    }
    if (content.status === 'empty') {
      if (!this.ambient.hidden) this._setCaption(null);
      return;
    }
    this.ambient.hidden = false;
    this._setCaption(content.status);
    this._tickClock();
  }

  _setCaption(status, force) {
    if (status === this.captionKey && !force) return;
    this.captionKey = status;
    const caption = this.caption;
    caption.textContent = '';
    // Shown only in the column card, where there is no clock.
    const icons = { searching: () => STATUS_ICON(true), not_found: () => STATUS_ICON(false), radio: RADIO_ICON };
    this.icon.innerHTML = status && icons[status] ? icons[status]() : '';
    if (!status) return;
    const keys = { radio: 'on_air', error: 'load_failed' };
    caption.textContent = this.t(keys[status] || status);
    if (status === 'searching') {
      const dots = element('span', 'dots');
      dots.innerHTML = '<span>.</span><span>.</span><span>.</span>';
      caption.append(dots);
    }
  }

  /** Show the current minute and come back exactly when the next one starts. */
  _tickClock() {
    clearTimeout(this.clockTimer);
    this.clockTimer = null;
    const box = this.clockBox;
    if (this.ambient.hidden || this.layout === 'column' || !this.root.isConnected) return;
    const now = this.now();
    const parts = clockParts(new Date(now), this.clockOptions);
    for (const name of ['hours', 'minutes', 'period']) {
      const node = box.querySelector(`.${name}`);
      if (node.textContent !== parts[name]) node.textContent = parts[name];
    }
    this.clockTimer = setTimeout(() => this._tickClock(), 60000 - (now % 60000) + 50);
  }

  _fitsRows() {
    return this.layout !== 'column' && Boolean(this.content && this.content.synced);
  }

  _buildLines(sheet, content) {
    sheet.classList.add(content.synced ? 'synced' : 'unsynced');
    if (content.reserve) sheet.classList.add('reserve');
    const box = element('div', 'lines');
    box.style.transition = 'none';
    for (let index = 0; index < content.lines.length; index++) {
      const text = content.lines[index].x || '';
      const line = element('div', text ? 'line' : 'line empty');
      line.dataset.index = String(index);
      const original = element('span', 'original');
      original.textContent = text || ' ';
      const translation = element('span', 'translation');
      line.append(original, translation);
      box.append(line);
    }
    sheet.append(box);
    this.box = box;
    if (!content.synced) this._listenForTurns(sheet);
    this._fillTranslations(true);
  }

  /** Put known translations into their rows; new text fades in where space was kept. */
  _fillTranslations(initial) {
    const content = this.content;
    if (!this.box || !content || !content.translation) return false;
    const known = content.translation.lines;
    let changed = false;
    for (const line of this.box.children) {
      const index = Number(line.dataset.index);
      const row = line.lastElementChild;
      const text = known.get(index) || '';
      if (row.textContent !== text) {
        row.textContent = text;
        row.style.fontSize = '';
        changed = true;
      }
      const waiting = !text && Boolean(content.reserve) && !line.classList.contains('empty');
      if (initial && waiting) row.classList.add('pending');
      else if (text) row.classList.remove('pending');
    }
    return changed;
  }

  applyTranslations() {
    if (!this.box || !this.content) return;
    this.sheet.classList.toggle('reserve', Boolean(this.content.reserve));
    if (!this._fillTranslations(false)) return;
    if (this._fitsRows()) this._fitTranslations(this.box.clientWidth);
    else if (this.content.synced) this._measure();
    else this._fitPlain();
    this._position(this.active, false);
  }

  /** Recompute sizes after the content or the available space changed. */
  fit() {
    if (!this.box || !this.content) return;
    const width = this.box.clientWidth;
    if (!width) return;
    this.family = getComputedStyle(this.box).fontFamily || 'system-ui';
    if (this._fitsRows()) {
      this._fitRows(width);
      this._fitTranslations(width);
    } else if (!this.content.synced) {
      this._fitPlain();
    }
    this.fitWidth = width;
    if (this.content.synced) {
      this._measure();
      const active = this.active;
      this.active = -2;
      this._position(active < -1 ? -1 : active, false);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (this.box) this.box.style.transition = '';
      }));
    }
  }

  /** Each row gets the largest font that fills the width. */
  _fitRows(width) {
    const limit = rowLimit(this.layout, this.root.clientWidth || width);
    const cap = Math.min(MAX_ROW_PX, Math.max(40, this.root.clientHeight * 0.62));
    const rows = [];
    for (const line of this.box.children) {
      const original = line.firstElementChild;
      const text = this.content.lines[Number(line.dataset.index)].x || '';
      const parts = text ? balancedRows(text, limit) : [' '];
      if (original.dataset.rows !== parts.join('\n')) {
        original.dataset.rows = parts.join('\n');
        original.textContent = '';
        for (const part of parts) {
          const row = element('span', 'row');
          row.textContent = part;
          original.append(row);
        }
      }
      for (const row of original.children) {
        const measured = textWidth(row.textContent, `700 100px ${this.family}`);
        const size = measured > 0 ? Math.floor((100 * width) / measured) : 22;
        row.style.fontSize = `${Math.max(MIN_TEXT_PX, Math.min(cap, size))}px`;
        rows.push(row);
      }
    }
    // One layout pass to catch rows the canvas estimate made too wide.
    const overflowing = rows.filter((row) => row.scrollWidth > width + 1).map((row) => [row, row.scrollWidth]);
    for (const [row, actual] of overflowing) {
      row.style.fontSize = `${Math.max(MIN_TEXT_PX, Math.floor((parseFloat(row.style.fontSize) * width) / actual))}px`;
    }
  }

  /** Translations stay on one row: shrink the font when the text is long. */
  _fitTranslations(width) {
    if (!width) return;
    for (const line of this.box.children) {
      const row = line.lastElementChild;
      if (!row.textContent || row.style.fontSize) continue;
      const measured = textWidth(row.textContent, `400 ${TRANSLATION_PX}px ${this.family}`);
      const size = measured > width ? Math.max(MIN_TEXT_PX, Math.floor((TRANSLATION_PX * width) / measured)) : TRANSLATION_PX;
      row.style.fontSize = `${size}px`;
    }
  }

  /**
   * Plain lyrics: the largest readable font that shows the whole text. When even the smallest
   * readable size does not fit, the text is laid out in pages of two columns that turn by themselves
   * in the pace of the song, rather than shrinking until nobody can read it.
   */
  _fitPlain() {
    const sheet = this.sheet;
    if (!sheet || !this.box || this.layout === 'column') return;
    sheet.classList.remove('paged');
    this.box.style.removeProperty('--page-shift');
    const height = sheet.clientHeight;
    const width = sheet.clientWidth;
    if (height < 1 || width < 1) return;
    const smallest = Math.max(16, Math.min(40, Math.round(height * 0.04)));
    const largest = Math.max(smallest, Math.min(72, Math.round(height * 0.065)));
    const fits = (size) => {
      this.box.style.setProperty('--fit-size', `${size}px`);
      return sheet.scrollHeight <= sheet.clientHeight + 1 && sheet.scrollWidth <= sheet.clientWidth + 1;
    };
    if (fits(smallest)) {
      let low = smallest + 1;
      let high = largest;
      let best = smallest;
      while (low <= high) {
        const size = (low + high) >> 1;
        if (fits(size)) {
          best = size;
          low = size + 1;
        } else {
          high = size - 1;
        }
      }
      this.box.style.setProperty('--fit-size', `${best}px`);
      this._setPages(1);
      return;
    }
    this.box.style.setProperty('--fit-size', `${smallest}px`);
    const gap = Math.round(smallest * 1.2);
    sheet.classList.add('paged');
    sheet.style.setProperty('--page-gap', `${gap}px`);
    sheet.style.setProperty('--page-top', `${Math.round(height * 0.04)}px`);
    sheet.style.setProperty('--page-bottom', `${Math.max(26, Math.round(height * 0.07))}px`);
    const stride = this.box.clientWidth + gap;
    this.stride = stride;
    this._setPages(Math.max(1, Math.round((this.box.scrollWidth + gap) / stride)));
  }

  _setPages(count) {
    this.pages = count;
    this.page = Math.min(this.page, count - 1);
    let pager = this.sheet.querySelector('.pager');
    if (count > 1 && !pager) {
      pager = this.sheet.appendChild(element('div', 'pager'));
    }
    if (pager) {
      pager.hidden = count < 2;
      if (pager.children.length !== count) pager.innerHTML = '<span></span>'.repeat(count);
    }
    this._applyPage(false);
  }

  /**
   * How far the song is, for the pages of plain lyrics.
   * @param {{elapsed: number, duration: number|null, at: number, playing: boolean}} pace
   *   elapsed seconds at the moment `at` (performance.now), the length of the song if known
   */
  setPace(pace) {
    this.pace = pace;
    this._applyPage(true);
  }

  _pageFor(now) {
    const pace = this.pace;
    if (this.manual && now < this.manual.until) return this.manual.page;
    this.manual = null;
    if (!pace) return this.page;
    const duration = pace.duration > 0 ? pace.duration : DEFAULT_SONG_SECONDS;
    const elapsed = pace.elapsed + (pace.playing ? (now - pace.at) / 1000 : 0);
    const share = duration / this.pages;
    // A page turns a little before its first line is sung.
    return Math.max(0, Math.min(this.pages - 1, Math.floor((elapsed + share * 0.1) / share)));
  }

  _applyPage(animate) {
    clearTimeout(this.pageTimer);
    this.pageTimer = null;
    if (!this.sheet || !this.box || this.pages < 2) return;
    const now = performance.now();
    const page = this._pageFor(now);
    if (page !== this.page || !animate) {
      if (!animate) this.box.style.transition = 'none';
      this.page = page;
      this.box.style.setProperty('--page-shift', `${-page * this.stride}px`);
      if (!animate) requestAnimationFrame(() => requestAnimationFrame(() => {
        if (this.box) this.box.style.transition = '';
      }));
    }
    const pager = this.sheet.querySelector('.pager');
    if (pager) Array.from(pager.children).forEach((dot, index) => dot.classList.toggle('on', index === page));
    // Come back when the next page is due, or when a page chosen by hand gives way to the song.
    const pace = this.pace;
    let wait = this.manual ? this.manual.until - now : Infinity;
    if (pace && pace.playing && page < this.pages - 1 && !this.manual) {
      const duration = pace.duration > 0 ? pace.duration : DEFAULT_SONG_SECONDS;
      const share = duration / this.pages;
      const elapsed = pace.elapsed + (now - pace.at) / 1000;
      wait = Math.min(wait, ((page + 1) * share - share * 0.1 - elapsed) * 1000);
    }
    if (Number.isFinite(wait) && this.root.isConnected) this.pageTimer = setTimeout(() => this._applyPage(true), Math.max(50, wait + 20));
  }

  /** A swipe or a tap on a side turns the page; the song takes over again after a while. */
  _turnBy(step) {
    if (this.pages < 2) return;
    const page = Math.max(0, Math.min(this.pages - 1, this.page + step));
    this.manual = { page, until: performance.now() + MANUAL_PAGE_MS };
    this._applyPage(true);
  }

  _listenForTurns(sheet) {
    let start = null;
    sheet.addEventListener('pointerdown', (event) => {
      start = { x: event.clientX, y: event.clientY };
    });
    sheet.addEventListener('pointerup', (event) => {
      if (!start || !sheet.classList.contains('paged')) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      start = null;
      if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(dy)) this._turnBy(dx < 0 ? 1 : -1);
      else if (Math.abs(dx) < 10 && Math.abs(dy) < 10) {
        const box = sheet.getBoundingClientRect();
        this._turnBy(event.clientX - box.left > box.width / 2 ? 1 : -1);
      }
    });
  }

  _measure() {
    this.centers = Array.from(this.box.children, (line) => line.offsetTop + line.offsetHeight / 2);
  }

  /**
   * Highlight the line for a playback position (seconds, offset included).
   * Pass null when the position is unknown.
   */
  setPosition(position) {
    if (!this.box || !this.content || !this.content.synced) return;
    const index = position === null || position === undefined ? -1 : activeIndex(this.content.lines, position);
    if (index !== this.active) this._position(index, true);
  }

  _position(index, animate) {
    if (!this.box || !this.content || !this.content.synced) return;
    const lines = this.box.children;
    if (this.active >= 0 && lines[this.active]) lines[this.active].classList.remove('active');
    this.active = index;
    if (index >= 0 && lines[index]) lines[index].classList.add('active');
    const center = this.centers[Math.max(0, index)];
    if (center === undefined) return;
    if (!animate) this.box.style.transition = 'none';
    this.box.style.transform = `translateY(${-center}px)`;
    if (!animate) {
      // Restore the transition after this position has been painted.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (this.box) this.box.style.transition = '';
      }));
    }
  }
}
