/**
 * Volume buttons that answer at once.
 *
 * Each press changes the number immediately. Requests are sent one at a time
 * and always end with the latest value, so quick presses are never lost and
 * never queue up. Home Assistant's own value is ignored for a short hold after
 * the last press and then taken over.
 */
export const VOLUME_STEP = 0.03;

const toPercent = (level) => Math.round(Math.max(0, Math.min(1, level)) * 100);

export class VolumeController {
  /**
   * @param {{step?: number, holdMs?: number, setLevel: (level: number) => Promise<unknown>, stepBy: (direction: 1|-1) => Promise<unknown>}} options
   */
  constructor({ step = VOLUME_STEP, holdMs = 2000, setLevel, stepBy }) {
    this.step = step;
    this.holdMs = holdMs;
    this.setLevel = setLevel;
    this.stepBy = stepBy;
    this.entity = null;
    this.server = null; // level reported by Home Assistant, 0..1
    this.target = null; // level chosen on screen and not yet confirmed
    this.heldUntil = 0;
    this.canSet = false;
    this.canStep = false;
    this.sending = false;
    this.queued = null;
  }

  /** The player that receives volume commands; switching it forgets pending presses. */
  configure(entity, { canSet, canStep }) {
    if (entity !== this.entity) {
      this.entity = entity;
      this.server = null;
      this.target = null;
      this.heldUntil = 0;
      this.queued = null;
    }
    this.canSet = Boolean(canSet);
    this.canStep = Boolean(canStep);
  }

  get enabled() {
    return Boolean(this.entity) && (this.canSet || this.canStep);
  }

  /** Percentage to show, or null when unknown. */
  get percent() {
    const level = this.target !== null ? this.target : this.server;
    return level === null ? null : toPercent(level);
  }

  /**
   * A button press.
   * @returns {{percent: number|null, sign: '+'|'−'}|null} what to show, or null when nothing can be done
   */
  press(direction, nowMs) {
    if (!this.enabled) return null;
    const sign = direction > 0 ? '+' : '−';
    const base = this.target !== null ? this.target : this.server;
    if (!this.canSet || base === null) {
      // Only relative steps are possible: the number follows Home Assistant.
      Promise.resolve(this.stepBy(direction > 0 ? 1 : -1)).catch(() => {});
      return { percent: this.percent, sign };
    }
    const next = Math.max(0, Math.min(100, toPercent(base) + Math.round(this.step * 100) * (direction > 0 ? 1 : -1))) / 100;
    this.target = next;
    this.heldUntil = nowMs + this.holdMs;
    this._send(next);
    return { percent: toPercent(next), sign };
  }

  _send(level) {
    if (this.sending) {
      this.queued = level;
      return;
    }
    this.sending = true;
    const done = () => {
      this.sending = false;
      if (this.queued !== null) {
        const queued = this.queued;
        this.queued = null;
        this._send(queued);
      }
    };
    Promise.resolve(this.setLevel(level)).then(done, done);
  }

  /**
   * Home Assistant reported a volume level.
   * @returns {{percent: number, sign: '+'|'−'}|null} set when the volume was changed elsewhere and should be shown
   */
  report(level, nowMs) {
    if (typeof level !== 'number' || !Number.isFinite(level)) return null;
    const previous = this.server;
    this.server = Math.max(0, Math.min(1, level));
    if (this.target !== null) {
      if (nowMs < this.heldUntil || this.sending) return null;
      // The hold is over: Home Assistant's value is the truth again.
      const shown = toPercent(this.target);
      this.target = null;
      return toPercent(this.server) !== shown ? { percent: toPercent(this.server), sign: this.server * 100 > shown ? '+' : '−' } : null;
    }
    if (previous === null || toPercent(previous) === toPercent(this.server)) return null;
    return { percent: toPercent(this.server), sign: this.server > previous ? '+' : '−' };
  }

  /** Call when the hold may have ended without a new report. */
  settle(nowMs) {
    if (this.target !== null && nowMs >= this.heldUntil && !this.sending && this.server !== null) {
      const shown = toPercent(this.target);
      this.target = null;
      return toPercent(this.server) !== shown ? { percent: toPercent(this.server), sign: this.server * 100 > shown ? '+' : '−' } : null;
    }
    return null;
  }
}
