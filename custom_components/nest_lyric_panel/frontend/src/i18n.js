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
  no_timestamps: ['Синхронізація недоступна: немає таймкодів', 'Sync unavailable: no timestamps'],
  duration_unknown: ['Синхронізація недоступна: тривалість невідома', 'Sync unavailable: duration unknown'],
  duration_mismatch: ['Без синхронізації: різниця {delta} с', 'Unsynced: duration differs by {delta} s'],
  source_unavailable: ['Джерело лірики недоступне', 'Lyrics source unavailable'],
  translation_unavailable: ['Переклад недоступний', 'Translation unavailable'],
  seek_hint: ['Перейти до цього рядка', 'Jump to this line'],
  not_connected: ['Немає зв’язку з Nest Lyric Panel', 'Nest Lyric Panel is not connected'],
};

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
