/**
 * A minimal Chrome DevTools Protocol driver for the browser tests.
 * No dependencies: Node's own WebSocket talks to a headless Chrome.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const CANDIDATES = [
  process.env.CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

export const fixture = (name, query = '') => pathToFileURL(join(HERE, name)).href + (query ? `?${query}` : '');

// What a screen has to press with is pinned for every page, never left to the host: headless Chrome on
// macOS always answers "fine", on a Linux machine with no mouse or touch screen (CI) it answers "none".
// "touch" is Chrome's own touch emulation (any-pointer: coarse, as on a Nest Hub). "none", as on a TV,
// has no protocol switch (Emulation.setEmulatedMedia ignores pointer and hover), so the page's
// matchMedia answers pointer and hover queries itself; CSS media queries still see the host.
const NO_POINTER = `(() => {
  const real = window.matchMedia.bind(window);
  window.matchMedia = (query) => {
    const asked = /^\\s*\\((?:any-)?(?:pointer|hover)\\s*:\\s*([a-z]+)\\s*\\)\\s*$/.exec(String(query));
    if (!asked) return real(query);
    return { matches: asked[1] === 'none', media: String(query), onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false };
  };
})();`;
const POINTERS = ['touch', 'none'];

export async function launch() {
  const profile = mkdtempSync(join(tmpdir(), 'nlp-chrome-'));
  let child = null;
  let endpoint = null;
  for (const binary of CANDIDATES) {
    try {
      child = spawn(binary, [
        '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-sandbox',
        '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', '--autoplay-policy=no-user-gesture-required', 'about:blank',
      ], { stdio: ['ignore', 'ignore', 'pipe'] });
      endpoint = await new Promise((resolve, reject) => {
        let output = '';
        const timer = setTimeout(() => reject(new Error(`Chrome did not start: ${output.slice(-300)}`)), 20000);
        child.stderr.on('data', (chunk) => {
          output += chunk;
          const match = output.match(/DevTools listening on (ws:\/\/\S+)/);
          if (match) {
            clearTimeout(timer);
            resolve(match[1]);
          }
        });
        child.on('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
      });
      break;
    } catch (error) {
      child = null;
    }
  }
  if (!child || !endpoint) throw new Error('Chrome not found; set CHROME to its path');

  const socket = new WebSocket(endpoint);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let nextId = 0;
  const waiting = new Map();
  const listeners = new Set();
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && waiting.has(message.id)) {
      const { resolve, reject } = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) reject(new Error(`${message.error.message}`));
      else resolve(message.result);
    } else if (message.method) {
      for (const listener of listeners) listener(message);
    }
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      waiting.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });

  /**
   * Open a page. `init` is a script that runs in every new document before the page's own code;
   * `userAgent` replaces the browser's; `scale` is the pixel ratio of the screen; `pointer` is what the
   * screen has to press with: "touch" (the default) or "none".
   */
  async function page(url, { width = 1024, height = 600, init = '', userAgent = '', scale = 1, pointer = 'touch' } = {}) {
    if (!POINTERS.includes(pointer)) throw new Error(`pointer must be one of ${POINTERS.join(', ')}: ${pointer}`);
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const problems = [];
    const listener = (message) => {
      if (message.sessionId !== sessionId) return;
      if (message.method === 'Runtime.exceptionThrown') {
        const details = message.params.exceptionDetails;
        problems.push(`${details.text} ${details.exception ? details.exception.description || '' : ''}`.trim());
      }
      if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
        problems.push(message.params.args.map((argument) => argument.value || argument.description || '').join(' '));
      }
    };
    listeners.add(listener);
    const call = (method, params) => send(method, params, sessionId);
    await call('Page.enable');
    await call('Runtime.enable');
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
    const loaded = new Promise((resolve) => {
      const onLoad = (message) => {
        if (message.sessionId === sessionId && message.method === 'Page.loadEventFired') {
          listeners.delete(onLoad);
          resolve();
        }
      };
      listeners.add(onLoad);
    });
    if (userAgent) await call('Emulation.setUserAgentOverride', { userAgent });
    await call('Emulation.setTouchEmulationEnabled', pointer === 'touch' ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
    if (pointer === 'none') await call('Page.addScriptToEvaluateOnNewDocument', { source: NO_POINTER });
    if (init) await call('Page.addScriptToEvaluateOnNewDocument', { source: init });
    await call('Page.navigate', { url });
    await loaded;
    return {
      problems,
      /** Run an expression (it may be async) in the page and return its JSON value. */
      async evaluate(expression) {
        const result = await call('Runtime.evaluate', { expression: `(async () => (${expression}))()`, awaitPromise: true, returnByValue: true });
        if (result.exceptionDetails) {
          const details = result.exceptionDetails;
          throw new Error(`${details.text} ${details.exception ? details.exception.description || '' : ''}`);
        }
        return result.result.value;
      },
      async resize(newWidth, newHeight) {
        await call('Emulation.setDeviceMetricsOverride', { width: newWidth, height: newHeight, deviceScaleFactor: 1, mobile: false });
      },
      async emulateReducedMotion(reduce) {
        await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }] });
      },
      async screenshot(path) {
        const { data } = await call('Page.captureScreenshot', { format: 'png' });
        writeFileSync(path, Buffer.from(data, 'base64'));
        return path;
      },
      async close() {
        listeners.delete(listener);
        await send('Target.closeTarget', { targetId });
      },
    };
  }

  return {
    page,
    async close() {
      try {
        socket.close();
      } catch (error) {
        /* already closed */
      }
      child.kill('SIGKILL');
      await new Promise((resolve) => setTimeout(resolve, 200));
      try {
        rmSync(profile, { recursive: true, force: true });
      } catch (error) {
        /* Chrome may still hold a file for a moment */
      }
    },
  };
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
