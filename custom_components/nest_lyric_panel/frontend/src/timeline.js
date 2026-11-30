/** Timing helpers for synchronised lyrics. Lines are sorted by `t` (seconds). */

/** Index of the line being sung at `position`, or -1 before the first line. */
export function activeIndex(lines, position) {
  if (!Array.isArray(lines) || !Number.isFinite(position)) return -1;
  let low = 0;
  let high = lines.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (lines[middle].t <= position) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/** Seconds until the highlighted line changes, or null after the last line. */
export function untilNextLine(lines, position) {
  const next = activeIndex(lines, position) + 1;
  if (!Array.isArray(lines) || next >= lines.length || !Number.isFinite(position)) return null;
  return Math.max(0, lines[next].t - position);
}

/**
 * Current playback position in seconds.
 * @param {{state?: string, position?: number|null, position_at?: number|null, duration?: number|null}|null} session
 * @param {number} serverNow server time in seconds
 */
export function positionAt(session, serverNow) {
  if (!session || session.position === null || session.position === undefined || !Number.isFinite(session.position)) return null;
  let position = session.position;
  if (session.state === 'playing' && Number.isFinite(session.position_at) && Number.isFinite(serverNow)) {
    position += Math.max(0, serverNow - session.position_at);
  }
  if (Number.isFinite(session.duration) && session.duration > 0) position = Math.min(position, session.duration);
  return Math.max(0, position);
}

/** m:ss or h:mm:ss */
export function formatTime(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}
