/**
 * The weather outside as a small widget: a picture of the sky, the temperature now, the condition
 * and today's range from the lowest to the highest temperature, with where it is now on that range.
 *
 * Self-contained so that any screen can show it: put WEATHER_CSS in the same style sheet, give the
 * container a font size (every size inside is in em of it) and call renderWeather.
 */
import { degrees } from './i18n.js';

export const WEATHER_CSS = `
.wx{display:inline-flex;align-items:center;gap:.75em;max-width:100%;box-sizing:border-box;padding:.5em 1.2em .5em .7em;border-radius:1.4em;background:var(--nlp-button);color:var(--nlp-text);font-family:system-ui,Roboto,Arial,sans-serif;line-height:1.15;white-space:nowrap;text-align:left}
.wx[hidden]{display:none}
.wx .wx-icon{flex:none;width:2.9em;height:2.9em;overflow:visible}
.wx .wx-now{flex:none;font-size:2.5em;font-weight:700;letter-spacing:-.03em;font-variant-numeric:tabular-nums}
.wx .wx-side{display:flex;flex-direction:column;gap:.35em;min-width:0}
.wx .wx-condition{overflow:hidden;text-overflow:ellipsis;font-weight:600}
.wx .wx-range{display:flex;align-items:center;gap:.5em;font-size:.82em;color:var(--nlp-muted);font-variant-numeric:tabular-nums}
.wx .wx-range[hidden]{display:none}
.wx .wx-range b{font-weight:700;color:var(--nlp-text)}
.wx .wx-bar{position:relative;flex:none;width:5.5em;height:.36em;border-radius:1em;background:var(--wx-fill)}
.wx .wx-dot{position:absolute;top:50%;left:var(--wx-at);width:.62em;height:.62em;box-sizing:border-box;border:.14em solid var(--nlp-button);border-radius:50%;background:var(--nlp-text);transform:translate(-50%,-50%)}
`;

const SUN = '#ffb21e';
const RAIN = '#3d9df3';
const ICE = '#8cc4f5';
const CLOUD_FILL = '#b9c1cd';
const CLOUD_DARK = '#8c96a5';

const cloud = (dx = 0, dy = 0, fill = CLOUD_FILL) =>
  `<path transform="translate(${dx} ${dy})" d="M19 47h28a11 11 0 0 0 1.5-21.9A15 15 0 0 0 20 22.4 12.3 12.3 0 0 0 19 47z" fill="${fill}"/>`;
const sun = (x, y, r) => {
  let rays = '';
  for (let index = 0; index < 8; index++) {
    const angle = (index * Math.PI) / 4;
    const point = (length) => `${(x + Math.cos(angle) * length).toFixed(1)} ${(y + Math.sin(angle) * length).toFixed(1)}`;
    rays += `M${point(r + 4)}L${point(r + 8.5)}`;
  }
  return `<path d="${rays}" stroke="${SUN}" stroke-width="3.6" stroke-linecap="round"/><circle cx="${x}" cy="${y}" r="${r}" fill="${SUN}"/>`;
};
const MOON = `<path d="M40 10a22 22 0 1 0 15 32A18 18 0 0 1 40 10z" fill="#f3c74e"/>`;
const drops = (xs, top = 46) => `<path d="${xs.map((x, index) => `M${x} ${top + (index % 2) * 3}l-3 8`).join('')}" stroke="${RAIN}" stroke-width="3.6" stroke-linecap="round"/>`;
const flakes = (xs, top = 50) => xs.map((x, index) => `<circle cx="${x}" cy="${top + (index % 2) * 5}" r="2.9" fill="${ICE}"/>`).join('');
const BOLT = `<path d="M33 37l-8 13h7l-3 11 11-15h-7l4-9z" fill="${SUN}"/>`;
const WIND = '<path d="M9 25h29a6 6 0 1 0-6-6M9 35h39a6.5 6.5 0 1 1-6.5 6.5M9 45h20" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" opacity=".75"/>';
const UP = -6;

const PICTURES = {
  sunny: sun(32, 32, 11),
  'clear-night': MOON,
  partlycloudy: sun(25, 24, 9) + cloud(5, 6),
  cloudy: cloud(-6, -5, CLOUD_DARK) + cloud(3, 3),
  fog: cloud(0, UP) + '<path d="M13 49h38M18 56h28" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" opacity=".5"/>',
  rainy: cloud(0, UP) + drops([24, 33, 42]),
  pouring: cloud(0, UP, CLOUD_DARK) + drops([19, 27, 35, 43, 51]),
  snowy: cloud(0, UP) + flakes([23, 32, 41]),
  'snowy-rainy': cloud(0, UP) + drops([24, 42]) + flakes([33]),
  hail: cloud(0, UP) + flakes([21, 29, 37, 45]),
  lightning: cloud(0, UP, CLOUD_DARK) + BOLT,
  'lightning-rainy': cloud(0, UP, CLOUD_DARK) + BOLT + drops([20, 46]),
  windy: WIND,
  'windy-variant': cloud(10, -10) + WIND,
  exceptional: `<path d="M32 9l25 44H7z" fill="${SUN}"/><path d="M32 25v13" stroke="#fff" stroke-width="4.5" stroke-linecap="round"/><circle cx="32" cy="46" r="2.8" fill="#fff"/>`,
};

/** A picture of a weather condition of Home Assistant. */
export const weatherIcon = (condition) =>
  `<svg class="wx-icon" viewBox="4 4 56 56" aria-hidden="true">${PICTURES[condition] || PICTURES.cloudy}</svg>`;

/** A colour for a temperature in °C: blue in frost, yellow when mild, red in heat. */
const STOPS = [
  [-15, [90, 140, 255]],
  [0, [110, 200, 255]],
  [10, [120, 215, 160]],
  [18, [255, 205, 80]],
  [26, [255, 140, 60]],
  [35, [240, 70, 60]],
];
export function temperatureColour(celsius) {
  const value = Math.min(STOPS[STOPS.length - 1][0], Math.max(STOPS[0][0], celsius));
  let index = 1;
  while (index < STOPS.length - 1 && STOPS[index][0] < value) index++;
  const [fromAt, from] = STOPS[index - 1];
  const [toAt, to] = STOPS[index];
  const share = (value - fromAt) / (toAt - fromAt || 1);
  return `rgb(${from.map((channel, at) => Math.round(channel + (to[at] - channel) * share)).join(',')})`;
}

const known = (value) => value !== null && value !== undefined && Number.isFinite(Number(value));
const celsius = (value, unit) => (String(unit || '').includes('F') ? ((Number(value) - 32) * 5) / 9 : Number(value));

/**
 * Show the weather in a container; null hides it. Builds the widget once and changes text in place.
 * @param {HTMLElement} box
 * @param {{condition: string, temperature: number|null, unit?: string, low?: number|null, high?: number|null}|null} weather
 * @param {(key: string) => string} t
 */
export function renderWeather(box, weather, t) {
  box.classList.add('wx');
  box.hidden = !weather;
  if (!weather) return;
  if (!box.querySelector('.wx-now')) {
    box.innerHTML =
      '<svg class="wx-icon"></svg><span class="wx-now"></span><span class="wx-side"><span class="wx-condition"></span>' +
      '<span class="wx-range"><span class="wx-low"></span><span class="wx-bar"><span class="wx-dot"></span></span><span class="wx-high"></span></span></span>';
  }
  const condition = weather.condition || '';
  if (box.dataset.condition !== condition) {
    box.dataset.condition = condition;
    box.querySelector('.wx-icon').outerHTML = weatherIcon(condition);
  }
  box.querySelector('.wx-now').textContent = degrees(weather.temperature);
  box.querySelector('.wx-condition').textContent = t(condition);
  const range = box.querySelector('.wx-range');
  const hasRange = known(weather.low) && known(weather.high);
  range.hidden = !hasRange;
  if (!hasRange) return;
  // The words say which end is which: the bar alone left "6° / 1°" a riddle.
  range.querySelector('.wx-low').innerHTML = `${t('low')} <b></b>`;
  range.querySelector('.wx-low b').textContent = degrees(weather.low);
  range.querySelector('.wx-high').innerHTML = `<b></b> ${t('high')}`;
  range.querySelector('.wx-high b').textContent = degrees(weather.high);
  const low = Math.min(Number(weather.low), Number(weather.high));
  const high = Math.max(Number(weather.low), Number(weather.high));
  const now = known(weather.temperature) ? Number(weather.temperature) : (low + high) / 2;
  const at = high > low ? Math.min(1, Math.max(0, (now - low) / (high - low))) : 0.5;
  const bar = range.querySelector('.wx-bar');
  bar.style.setProperty('--wx-fill', `linear-gradient(90deg,${temperatureColour(celsius(low, weather.unit))},${temperatureColour(celsius(high, weather.unit))})`);
  bar.style.setProperty('--wx-at', `${(at * 100).toFixed(1)}%`);
  bar.title = `${t('low')} ${degrees(weather.low)} · ${t('high')} ${degrees(weather.high)}`;
}
