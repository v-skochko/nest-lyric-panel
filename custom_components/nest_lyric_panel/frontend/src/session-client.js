/**
 * The card's connection to the integration: one subscription per card, a
 * heartbeat, and a retry when the server does not know the target yet.
 */
import { VERSION } from './version.js';

const RETRY_MS = 5000;
const MAX_ERRORS = 5;

const randomId = () => {
  const bytes = new Uint8Array(12);
  (globalThis.crypto || { getRandomValues: (array) => array.forEach((_, i) => (array[i] = Math.floor(Math.random() * 256))) }).getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
};

export class SessionClient {
  /**
   * @param {{onMessage: (message: object) => void, onStatus?: (status: string) => void, describe?: () => object, shownTrack?: () => string|null}} hooks
   */
  constructor(hooks) {
    this.hooks = hooks;
    this.clientId = randomId();
    this.connection = null;
    this.target = null;
    this.active = false;
    this.unsubscribe = null;
    this.subscribing = false;
    this.generation = 0;
    this.retryTimer = null;
    this.reportTimer = null;
    this.reportMs = 10000;
    this.errors = [];
    this.serverVersion = null;
  }

  setConnection(connection) {
    if (connection === this.connection) return;
    this.connection = connection || null;
    this._restart();
  }

  setTarget(target) {
    if (target === this.target) return;
    this.target = target || null;
    this._restart();
  }

  start() {
    if (this.active) return;
    this.active = true;
    this._restart();
  }

  stop() {
    this.active = false;
    this._drop();
  }

  /** Queue an error message for the next heartbeat. */
  noteError(message) {
    const text = String(message).slice(0, 500);
    if (this.errors.length < MAX_ERRORS && !this.errors.includes(text)) this.errors.push(text);
  }

  _status(status) {
    if (this.hooks.onStatus) this.hooks.onStatus(status);
  }

  _drop() {
    this.generation++;
    clearTimeout(this.retryTimer);
    clearInterval(this.reportTimer);
    this.retryTimer = null;
    this.reportTimer = null;
    const unsubscribe = this.unsubscribe;
    this.unsubscribe = null;
    if (unsubscribe) {
      try {
        Promise.resolve(unsubscribe()).catch(() => {});
      } catch (error) {
        /* the connection may already be gone */
      }
    }
  }

  _restart() {
    this._drop();
    if (!this.active || !this.connection || !this.target) return;
    const generation = this.generation;
    const describe = this.hooks.describe ? this.hooks.describe() : {};
    let subscription;
    try {
      subscription = this.connection.subscribeMessage(
        (message) => {
          if (generation === this.generation) this.hooks.onMessage(message);
        },
        { type: 'nest_lyric_panel/subscribe', target: this.target, client_id: this.clientId, client: { version: VERSION, ...describe } },
      );
    } catch (error) {
      subscription = Promise.reject(error);
    }
    Promise.resolve(subscription).then(
      (unsubscribe) => {
        if (generation !== this.generation) {
          Promise.resolve(unsubscribe()).catch(() => {});
          return;
        }
        this.unsubscribe = unsubscribe;
        this._status('connected');
        this.reportTimer = setInterval(() => this._report(generation), this.reportMs);
      },
      () => {
        if (generation !== this.generation) return;
        // The integration may still be starting, or the zone is not known yet.
        this._status('waiting');
        this.retryTimer = setTimeout(() => this._restart(), RETRY_MS);
      },
    );
  }

  _report(generation) {
    if (generation !== this.generation || !this.connection) return;
    const errors = this.errors.splice(0);
    const visible = typeof document === 'undefined' ? true : document.visibilityState !== 'hidden';
    const message = { type: 'nest_lyric_panel/report', client_id: this.clientId, visible, track: this.hooks.shownTrack ? this.hooks.shownTrack() : null, errors };
    Promise.resolve(this.connection.sendMessagePromise(message)).then(
      (result) => {
        if (generation !== this.generation || !result) return;
        this.serverVersion = result.version || null;
        // The server restarted and lost this screen: subscribe again.
        if (result.known === false) this._restart();
      },
      () => {
        this.errors.unshift(...errors);
        this.errors.length = Math.min(this.errors.length, MAX_ERRORS);
      },
    );
  }
}
