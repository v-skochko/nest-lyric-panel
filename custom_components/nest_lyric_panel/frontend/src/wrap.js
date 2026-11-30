/**
 * Split a lyric line into rows of similar length.
 * Minimises the squared slack of every row, so rows come out balanced rather
 * than "one long, one short".
 */
export function rowLimit(layout, width) {
  return layout === 'wide'
    ? Math.max(26, Math.min(40, Math.round(width / 24)))
    : Math.max(18, Math.min(26, Math.round(width / 19)));
}

export function balancedRows(text, limit) {
  const words = String(text).trim().split(/\s+/).filter(Boolean);
  const count = words.length;
  if (!count) return [];
  const cost = new Array(count + 1).fill(Infinity);
  const next = new Array(count + 1).fill(count);
  cost[count] = 0;
  for (let start = count - 1; start >= 0; start--) {
    let length = 0;
    for (let end = start; end < count; end++) {
      length += words[end].length + (end > start ? 1 : 0);
      if (length > limit && end > start) break;
      const total = (limit - Math.min(length, limit)) ** 2 + cost[end + 1];
      if (total < cost[start]) {
        cost[start] = total;
        next[start] = end + 1;
      }
    }
  }
  const rows = [];
  for (let start = 0; start < count; start = next[start]) rows.push(words.slice(start, next[start]).join(' '));
  return rows;
}
