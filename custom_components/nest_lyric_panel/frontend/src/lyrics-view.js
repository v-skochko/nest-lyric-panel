/**
 * The lyrics area: synchronised lines, plain text, or a status message.
 *
 * It renders what it is given and nothing else. A new track gets a new "sheet"
 * that slides in from below while the old one leaves; within a track only the
 * parts that changed are touched, so nothing flickers or jumps.
 */
import { activeIndex } from './timeline.js';
import { balancedRows, rowLimit } from './wrap.js';

export const LYRICS_CSS = `
.lv{position:relative;height:100%;min-height:0;overflow:hidden;color:var(--nlp-text);--nlp-inset-left:12px;--nlp-inset-right:12px}
.lv[data-layout=compact],.lv[data-layout=wide]{--nlp-inset-left:8px;--nlp-inset-right:0px}
.lv .sheet{position:absolute;top:0;right:0;bottom:0;left:0;overflow:hidden}
.lv .sheet.enter{animation:nlpSheetIn .45s cubic-bezier(.2,.75,.25,1) both}
.lv .sheet.exit{animation:nlpSheetOut .2s ease-in both;pointer-events:none}
@keyframes nlpSheetIn{from{opacity:0;transform:translateY(56px)}to{opacity:1;transform:none}}
@keyframes nlpSheetOut{from{opacity:1;transform:none}to{opacity:0;transform:translateY(-28px)}}
.lv .lines{position:absolute;left:var(--nlp-inset-left);right:var(--nlp-inset-right);top:50%;text-align:center;transition:transform .35s ease;will-change:transform}
.lv .line{font:700 22px/1.35 system-ui;opacity:.53;padding:6.24px 0;transition:opacity .25s}
.lv .line.active{opacity:1}
.lv .seekable .line:not(.empty){cursor:pointer}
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
.lv[data-layout=column] .unsynced .lines{column-count:1;padding-top:6px;padding-bottom:6px}
.lv .unsynced .line{break-inside:avoid;page-break-inside:avoid;font-size:var(--fit-size,15px);line-height:1.35;font-weight:500;padding:2px 0;opacity:1}
.lv .unsynced .line.empty{padding:4px 0}
.lv .unsynced .translation{font-size:calc(var(--fit-size,15px) * .9);margin-top:4px}
.lv .status{height:100%;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:clamp(8px,3vh,22px);text-align:center;color:var(--nlp-secondary);padding:12px;box-sizing:border-box;font:600 clamp(16px,3.2vw,30px)/1.2 system-ui}
.lv .status svg{width:min(38%,160px);max-height:40%;overflow:visible}
.lv .status .accent{stroke:#d99230}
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
  .lv .sheet.enter,.lv .sheet.exit{animation-duration:.01s}
  .lv .lines{transition:none}
  .lv .dots span{animation:none;opacity:1}
}
`;

const SEARCH_ICON = (searching) => `<svg viewBox="0 0 130 130" aria-hidden="true"><path d="M20 12h60l24 24v68H20z M80 12v24h24 M35 51q15 -9 30 0t17 0 M35 73q15 -8 30 0" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="101" cy="87" r="21" fill="var(--nlp-bg)" stroke="currentColor" stroke-width="6"/><path d="M116 102l13 13" stroke="currentColor" stroke-width="7" stroke-linecap="round"/><path class="accent" d="M92 87q9 -5 18 0" fill="none" stroke-width="4" stroke-linecap="round"/>${searching ? '<path class="accent" d="M119 51q8 3 10 12" fill="none" stroke-width="4" stroke-linecap="round"/>' : ''}</svg>`;

const EXIT_MS = 220;
const MAX_ROW_PX = 500;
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
   * @param {{t: (key: string, values?: object) => string, onSeek?: (seconds: number, index: number) => void}} options
   */
  constructor(root, { t, onSeek }) {
    this.root = root;
    this.t = t;
    this.onSeek = onSeek;
    this.layout = 'column';
    this.content = null;
    this.signature = '';
    this.sheet = null;
    this.box = null;
    this.centers = [];
    this.active = -2;
    this.canSeek = false;
    this.fitWidth = 0;
    this.family = 'system-ui';
    root.classList.add('lv');
    root.dataset.layout = this.layout;
    root.append(element('div', 'fade top'), element('div', 'fade bottom'));
    this.badge = element('div', 'badge');
    this.badge.hidden = true;
    root.append(this.badge);
    root.addEventListener('click', (event) => this._clicked(event));
  }

  setTranslator(t) {
    this.t = t;
  }

  setLayout(layout) {
    if (layout === this.layout) return;
    this.layout = layout;
    this.root.dataset.layout = layout;
    this._rebuild(false);
  }

  setCanSeek(flag) {
    this.canSeek = Boolean(flag);
    if (this.sheet) this.sheet.classList.toggle('seekable', this.canSeek && Boolean(this.content && this.content.synced));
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
   * @param {boolean} animate slide the new content in from below
   */
  show(content, animate) {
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
    this._rebuild(animate);
  }

  _rebuild(animate) {
    const previous = this.sheet;
    this.sheet = null;
    this.box = null;
    this.centers = [];
    this.active = -2;
    this.fitWidth = 0;
    if (previous) {
      if (animate) {
        previous.classList.remove('enter');
        previous.classList.add('exit');
        setTimeout(() => previous.remove(), EXIT_MS);
      } else {
        previous.remove();
      }
    }
    const content = this.content;
    if (!content || content.status === 'empty') return;
    const sheet = element('div', 'sheet');
    if (content.status === 'found' && content.lines && content.lines.length) this._buildLines(sheet, content);
    else this._buildStatus(sheet, content.status);
    if (animate) sheet.classList.add('enter');
    // Plain text is laid out to fit; the edge shadows are for lines that scroll.
    this.root.classList.toggle('plain', sheet.classList.contains('unsynced'));
    this.root.insertBefore(sheet, this.badge);
    this.sheet = sheet;
    this.setCanSeek(this.canSeek);
    this.fit();
  }

  _buildStatus(sheet, status) {
    const block = element('div', 'status');
    if (status === 'searching' || status === 'not_found') {
      block.innerHTML = SEARCH_ICON(status === 'searching');
      const label = element('span');
      label.textContent = this.t(status);
      if (status === 'searching') {
        const dots = element('span', 'dots');
        dots.innerHTML = '<span>.</span><span>.</span><span>.</span>';
        label.append(dots);
      }
      block.append(label);
    } else {
      block.textContent = this.t(status === 'error' ? 'load_failed' : status);
    }
    sheet.append(block);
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

  /** Plain lyrics on a compact screen: the largest font that shows the whole text. */
  _fitPlain() {
    if (this.layout !== 'compact' || !this.sheet || !this.box) return;
    const sheet = this.sheet;
    if (sheet.clientHeight < 1 || sheet.clientWidth < 1) return;
    let low = 12;
    let high = 30;
    let best = 12;
    while (low <= high) {
      const size = (low + high) >> 1;
      this.box.style.setProperty('--fit-size', `${size}px`);
      if (sheet.scrollHeight <= sheet.clientHeight + 1 && sheet.scrollWidth <= sheet.clientWidth + 1) {
        best = size;
        low = size + 1;
      } else {
        high = size - 1;
      }
    }
    this.box.style.setProperty('--fit-size', `${best}px`);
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

  _clicked(event) {
    if (!this.canSeek || !this.onSeek || !this.content || !this.content.synced || !this.box) return;
    const line = event.target && event.target.closest ? event.target.closest('.line') : null;
    if (!line || !this.box.contains(line) || line.classList.contains('empty')) return;
    const index = Number(line.dataset.index);
    const entry = this.content.lines[index];
    if (!entry || !Number.isFinite(entry.t)) return;
    this._position(index, true);
    this.onSeek(entry.t, index);
  }
}
