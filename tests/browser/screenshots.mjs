/** Render the demo page at screen sizes and save PNGs: node tests/browser/screenshots.mjs <output dir> */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fixture, launch, sleep } from './harness.mjs';

const output = process.argv[2] || 'screenshots';
mkdirSync(output, { recursive: true });
const SHOTS = [
  ['hub-dark', 1024, 600, 'theme=dark&paused=1'],
  ['hub-light', 1024, 600, 'theme=light&paused=1'],
  ['tv-dark', 1920, 1080, 'theme=dark&paused=1'],
  ['tv-light', 1920, 1080, 'theme=light&paused=1'],
  ['hub-dark-plain', 1024, 600, 'theme=dark&scene=plain&paused=1'],
  ['hub-dark-notfound', 1024, 600, 'theme=dark&scene=notfound&paused=1'],
  ['hub-dark-untranslated', 1024, 600, 'theme=dark&scene=untranslated&paused=1'],
  ['hub-dark-radio', 1024, 600, 'theme=dark&scene=radio'],
  ['hub-light-radio', 1024, 600, 'theme=light&scene=radio&logo=white'],
  ['tv-dark-radio', 1920, 1080, 'theme=dark&scene=radio'],
  ['hub-light-radio-nologo', 1024, 600, 'theme=light&scene=radio&logo=none&weather=none'],
  ['hub-light-notfound', 1024, 600, 'theme=light&scene=notfound'],
  ['hub-light-plain-long', 1024, 600, 'theme=light&scene=plain&long=1'],
  ['tv-dark-plain-long', 1920, 1080, 'theme=dark&scene=plain&long=1'],
  ['column-dark-notfound', 620, 420, 'theme=dark&mode=column&scene=notfound'],
  ['column-dark', 520, 420, 'theme=dark&mode=column&width=420&paused=1'],
  ['column-light', 520, 420, 'theme=light&mode=column&width=420&paused=1'],
];
const chrome = await launch();
try {
  for (const [name, width, height, query] of SHOTS.filter(([name]) => !process.argv[3] || name.includes(process.argv[3]))) {
    const page = await chrome.page(fixture('demo.html', query), { width, height });
    await sleep(1600);
    await page.screenshot(join(output, `${name}.png`));
    if (page.problems.length) console.log(name, 'problems:', page.problems);
    await page.close();
    console.log('saved', name);
  }
} finally {
  await chrome.close();
}
