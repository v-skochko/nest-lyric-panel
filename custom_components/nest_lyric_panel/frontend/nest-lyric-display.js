/* Nest Lyric Panel: see LICENSE and NOTICE.md. */
import { NestLyricDisplay, NestLyricPanelCard } from './src/display-card.js';
import { VERSION } from './src/version.js';

const define = (tag, element) => {
  if (!customElements.get(tag)) customElements.define(tag, element);
};
define('nest-lyric-display', NestLyricDisplay);
define('nest-lyric-panel-card', NestLyricPanelCard);

const DOCUMENTATION = 'https://github.com/v-skochko/nest-lyric-panel';
window.customCards = window.customCards || [];
for (const card of [
  { type: 'nest-lyric-display', name: 'Nest Lyric Display', description: 'Now playing, controls and lyrics for Nest Hub or TV', documentationURL: DOCUMENTATION },
  { type: 'nest-lyric-panel-card', name: 'Nest Lyric Panel', description: 'Synced and plain lyrics for a media player', documentationURL: DOCUMENTATION },
]) {
  if (!window.customCards.some((existing) => existing.type === card.type)) window.customCards.push(card);
}

console.info(`%c NEST-LYRIC-PANEL %c ${VERSION} `, 'background:#1db954;color:#fff;font-weight:700', 'background:#202124;color:#fff');
