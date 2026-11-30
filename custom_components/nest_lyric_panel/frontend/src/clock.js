/**
 * Server time on a screen whose own clock may be wrong.
 *
 * Every message carries the server's wall-clock time. The message was sent a
 * little before it arrived, so "server time minus local monotonic time" is at
 * most the true offset; the largest recent sample is the one with the least
 * network delay and therefore the best estimate.
 */
export class ServerClock {
  constructor(windowSize = 30) {
    this.windowSize = windowSize;
    this.samples = [];
  }

  /** @param {number} serverSeconds @param {number} localMs monotonic milliseconds at receipt */
  sample(serverSeconds, localMs) {
    if (!Number.isFinite(serverSeconds) || !Number.isFinite(localMs)) return;
    this.samples.push(serverSeconds - localMs / 1000);
    if (this.samples.length > this.windowSize) this.samples.shift();
  }

  get ready() {
    return this.samples.length > 0;
  }

  /** Server time in seconds for a local monotonic time in milliseconds. */
  now(localMs) {
    if (!this.samples.length) return NaN;
    return Math.max(...this.samples) + localMs / 1000;
  }
}
