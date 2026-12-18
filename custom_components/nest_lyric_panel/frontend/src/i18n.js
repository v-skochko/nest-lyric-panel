/** Interface strings. Ukrainian and English; everything else falls back to English. */
const STRINGS = {
  cover: ['Обкладинка альбому', 'Album cover'],
  progress: ['Позиція треку', 'Track position'],
  volume_down: ['Тихіше', 'Volume down'],
  volume_up: ['Гучніше', 'Volume up'],
  previous: ['Попередній трек', 'Previous track'],
  next: ['Наступний трек', 'Next track'],
  play: ['Відтворити', 'Play'],
  pause: ['Пауза', 'Pause'],
  searching: ['Шукаю лірику', 'Searching for lyrics'],
  not_found: ['Лірику не знайдено', 'Lyrics not found'],
  load_failed: ['Не вдалося завантажити текст', 'Could not load lyrics'],
  no_track: ['Немає інформації про трек', 'No track information'],
  on_air: ['Пряма трансляція', 'Live broadcast'],
  low: ['мін', 'low'],
  high: ['макс', 'high'],
  'clear-night': ['Ясно', 'Clear'],
  cloudy: ['Хмарно', 'Cloudy'],
  exceptional: ['Небезпечна погода', 'Severe weather'],
  fog: ['Туман', 'Fog'],
  hail: ['Град', 'Hail'],
  lightning: ['Гроза', 'Thunderstorm'],
  'lightning-rainy': ['Гроза з дощем', 'Thunderstorm with rain'],
  partlycloudy: ['Мінлива хмарність', 'Partly cloudy'],
  pouring: ['Злива', 'Heavy rain'],
  rainy: ['Дощ', 'Rain'],
  snowy: ['Сніг', 'Snow'],
  'snowy-rainy': ['Сніг з дощем', 'Sleet'],
  sunny: ['Сонячно', 'Sunny'],
  windy: ['Вітряно', 'Windy'],
  'windy-variant': ['Вітряно, хмарно', 'Windy and cloudy'],
  no_timestamps: ['Синхронізація недоступна: немає таймкодів', 'Sync unavailable: no timestamps'],
  duration_unknown: ['Синхронізація недоступна: тривалість невідома', 'Sync unavailable: duration unknown'],
  duration_mismatch: ['Без синхронізації: різниця {delta} с', 'Unsynced: duration differs by {delta} s'],
  source_unavailable: ['Джерело лірики недоступне', 'Lyrics source unavailable'],
  translation_unavailable: ['Переклад недоступний', 'Translation unavailable'],
  not_connected: ['Немає зв’язку з Nest Lyric Panel', 'Nest Lyric Panel is not connected'],
};

/**
 * Hours and minutes of a wall clock, as separate parts so that the colon can blink.
 * @param {Date} date
 * @param {{timeZone?: string, hour12?: boolean, language?: string}} options
 * @returns {{hours: string, minutes: string, period: string}}
 */
export function clockParts(date, { timeZone, hour12, language } = {}) {
  const options = { hour: hour12 ? 'numeric' : '2-digit', minute: '2-digit', hourCycle: hour12 ? 'h12' : 'h23' };
  if (timeZone) options.timeZone = timeZone;
  let parts;
  try {
    parts = new Intl.DateTimeFormat(language || 'en', options).formatToParts(date);
  } catch (error) {
    // An unknown time zone or language: the screen's own clock is better than none.
    delete options.timeZone;
    parts = new Intl.DateTimeFormat('en', options).formatToParts(date);
  }
  const part = (type) => (parts.find((item) => item.type === type) || {}).value || '';
  return { hours: part('hour'), minutes: part('minute'), period: hour12 ? part('dayPeriod') : '' };
}

/** A temperature as a screen shows it: rounded, with a real minus sign. */
export function degrees(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '';
  const rounded = Math.round(Number(value));
  return `${rounded < 0 ? '\u2212' : ''}${Math.abs(rounded)}°`;
}

/** Whether a Home Assistant profile wants a 12-hour clock. */
export function wantsTwelveHours(timeFormat, language) {
  if (timeFormat === '12') return true;
  if (timeFormat === '24') return false;
  try {
    const locale = timeFormat === 'system' ? undefined : language || 'en';
    return new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hour12 === true;
  } catch (error) {
    return false;
  }
}

export function isUkrainian(language) {
  return String(language || 'en').toLowerCase().startsWith('uk');
}

/** @returns {(key: string, values?: Record<string, string|number>) => string} */
export function translator(language) {
  const index = isUkrainian(language) ? 0 : 1;
  return (key, values) => {
    let text = (STRINGS[key] || [key, key])[index];
    for (const name of Object.keys(values || {})) text = text.replace(`{${name}}`, String(values[name]));
    return text;
  };
}

/** Text for the note that explains why lyrics are not synchronised. */
export function noteText(t, note) {
  if (!note || !note.code) return '';
  if (note.code === 'duration_mismatch') return t('duration_mismatch', { delta: Number(note.delta || 0).toFixed(1) });
  return t(note.code);
}
