/* Nest Lyric Panel: see LICENSE and NOTICE.md.
 *
 * The real cards. Dashboards reach them through shell.js, which registers the
 * public names at once and creates these "-view" elements when this file has
 * loaded. Loaded on its own (tests, the demo page), it registers the public
 * names itself.
 */
import { NestLyricDisplay, NestLyricPanelCard } from './src/display-card.js';
import { VERSION } from './src/version.js';

const define = (tag, element) => {
  if (!customElements.get(tag)) customElements.define(tag, element);
};
define('nest-lyric-display-view', class extends NestLyricDisplay {});
define('nest-lyric-panel-view', class extends NestLyricPanelCard {});
define('nest-lyric-display', NestLyricDisplay);
define('nest-lyric-panel-card', NestLyricPanelCard);

console.info(`%c NEST-LYRIC-PANEL %c ${VERSION} `, 'background:#1db954;color:#fff;font-weight:700', 'background:#202124;color:#fff');
