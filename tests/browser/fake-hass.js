/**
 * A stand-in for Home Assistant in browser tests: a connection that lets the
 * test play the server, and a recorder for service calls.
 */
const ICONS = {
  'mdi:play': 'M8 5v14l11-7z',
  'mdi:pause': 'M6 5h4v14H6zM14 5h4v14h-4z',
  'mdi:skip-previous': 'M6 6h2v12H6zM9.5 12l8.5 6V6z',
  'mdi:skip-next': 'M16 6h2v12h-2zM6 18l8.5-6L6 6z',
  'mdi:volume-minus': 'M3 9v6h4l5 5V4L7 9H3zM15 11h7v2h-7z',
  'mdi:volume-plus': 'M3 9v6h4l5 5V4L7 9H3zM17.5 8v3h-3v2h3v3h2v-3h3v-2h-3V8z',
};

if (!customElements.get('ha-icon')) {
  customElements.define(
    'ha-icon',
    class extends HTMLElement {
      static get observedAttributes() {
        return ['icon'];
      }

      attributeChangedCallback() {
        this.innerHTML = `<svg viewBox="0 0 24 24" style="display:block;width:var(--mdc-icon-size,24px);height:var(--mdc-icon-size,24px)"><path fill="currentColor" d="${ICONS[this.getAttribute('icon')] || ''}"/></svg>`;
      }
    },
  );
}

export function createHass({ language = 'en', version } = {}) {
  const connection = {
    subscriptions: [],
    reports: [],
    version,
    subscribeMessage(callback, message) {
      const subscription = { callback, message, closed: false };
      this.subscriptions.push(subscription);
      return Promise.resolve(() => {
        subscription.closed = true;
      });
    },
    sendMessagePromise(message) {
      this.reports.push(message);
      return Promise.resolve({ known: true, version: this.version });
    },
    /** Deliver a server message to every open subscription. */
    push(message) {
      for (const subscription of this.subscriptions) if (!subscription.closed) subscription.callback(message);
    },
  };
  const calls = [];
  const hass = {
    language,
    connection,
    callService: async (domain, service, data) => {
      calls.push({ domain, service, data });
    },
    hassUrl: (path) => path,
  };
  return { hass, connection, calls };
}

export const session = (overrides = {}) => ({
  source: 'media_player.source',
  control: 'media_player.control',
  volume: 'media_player.control',
  seek: 'media_player.source',
  state: 'playing',
  control_state: 'playing',
  position: 0,
  position_at: Date.now() / 1000,
  duration: 240,
  volume_level: 0.24,
  muted: false,
  can: { play: true, pause: true, previous: true, next: true, volume_set: true, volume_step: false, seek: true },
  ...overrides,
});

export const stateMessage = (version, overrides = {}) => ({
  type: 'state',
  version,
  now: Date.now() / 1000,
  session: session(overrides.session),
  track: null,
  next: null,
  settings: { sync_offset: 0, translation: false },
  ...overrides,
  ...(overrides.session ? { session: session(overrides.session) } : {}),
});

/** A flat-colour square with a letter, as an image URL that needs no network. */
export const cover = (letter, color) =>
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="${color}"/><text x="100" y="128" font-size="96" font-family="Arial" font-weight="700" text-anchor="middle" fill="#fff">${letter}</text></svg>`,
  );

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
