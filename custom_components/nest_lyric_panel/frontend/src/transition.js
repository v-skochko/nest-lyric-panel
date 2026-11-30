/**
 * Decide when a new track may replace the one on screen.
 *
 * Title, cover and lyrics change together. A new track is held back until all
 * of its parts are ready, but never longer than the deadline; parts that are
 * late arrive on their own afterwards.
 */
export class TrackTransition {
  constructor({ deadlineMs = 1500, firstDeadlineMs = 500 } = {}) {
    this.deadlineMs = deadlineMs;
    this.firstDeadlineMs = firstDeadlineMs;
    this.pendingKey = undefined;
    this.since = 0;
    this.limit = 0;
  }

  /**
   * @param {number} nowMs
   * @param {string|null} shownKey key of the track on screen (null: nothing shown)
   * @param {{key: string|null, ready: boolean}} incoming the track the server reports
   * @returns {{action: 'idle'|'wait'|'commit', waitMs?: number, late?: boolean}}
   */
  update(nowMs, shownKey, incoming) {
    const key = incoming.key === undefined ? null : incoming.key;
    if (key === shownKey) {
      this.pendingKey = undefined;
      return { action: 'idle' };
    }
    if (key === null) {
      // Playback ended: there is nothing to wait for.
      this.pendingKey = undefined;
      return { action: 'commit', late: false };
    }
    if (this.pendingKey !== key) {
      this.pendingKey = key;
      this.since = nowMs;
      this.limit = shownKey === null ? this.firstDeadlineMs : this.deadlineMs;
    }
    const waited = nowMs - this.since;
    if (incoming.ready || waited >= this.limit) {
      this.pendingKey = undefined;
      return { action: 'commit', late: !incoming.ready };
    }
    return { action: 'wait', waitMs: this.limit - waited };
  }
}
