import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { ServerClock } from '../../custom_components/nest_lyric_panel/frontend/src/clock.js';
import { clockParts, degrees, noteText, translator, wantsTwelveHours } from '../../custom_components/nest_lyric_panel/frontend/src/i18n.js';
import { groundOf } from '../../custom_components/nest_lyric_panel/frontend/src/logo.js';
import { PanelModel } from '../../custom_components/nest_lyric_panel/frontend/src/model.js';
import { activeIndex, formatTime, positionAt, untilNextLine } from '../../custom_components/nest_lyric_panel/frontend/src/timeline.js';
import { TrackTransition } from '../../custom_components/nest_lyric_panel/frontend/src/transition.js';
import { VERSION } from '../../custom_components/nest_lyric_panel/frontend/src/version.js';
import { VolumeController } from '../../custom_components/nest_lyric_panel/frontend/src/volume.js';
import { balancedRows, rowLimit } from '../../custom_components/nest_lyric_panel/frontend/src/wrap.js';

const LINES = [{ t: 1, x: 'one' }, { t: 5, x: 'two' }, { t: 9, x: '' }, { t: 12, x: 'three' }];

test('the card and the integration carry the same version', () => {
  const manifest = JSON.parse(readFileSync(new URL('../../custom_components/nest_lyric_panel/manifest.json', import.meta.url)));
  assert.equal(VERSION, manifest.version);
});

test('server clock ignores the screen clock and prefers the least delayed sample', () => {
  const clock = new ServerClock();
  assert.ok(Number.isNaN(clock.now(0)));
  clock.sample(1000.0, 5000); // arrived late: 0.4 s of delay hidden in this sample
  clock.sample(1010.4, 15000); // arrived promptly
  // offset is server - local; the larger one (995.4) is closer to the truth
  assert.equal(clock.now(20000).toFixed(3), '1015.400');
});

test('active line and time to the next one', () => {
  assert.equal(activeIndex(LINES, 0), -1);
  assert.equal(activeIndex(LINES, 1), 0);
  assert.equal(activeIndex(LINES, 8.99), 1);
  assert.equal(activeIndex(LINES, 500), 3);
  assert.equal(untilNextLine(LINES, 0), 1);
  assert.equal(untilNextLine(LINES, 6), 3);
  assert.equal(untilNextLine(LINES, 13), null);
  assert.equal(activeIndex(null, 3), -1);
});

test('position advances only while playing and never passes the duration', () => {
  const session = { state: 'playing', position: 10, position_at: 100, duration: 60 };
  assert.equal(positionAt(session, 105), 15);
  assert.equal(positionAt({ ...session, state: 'paused' }, 105), 10);
  assert.equal(positionAt({ ...session, state: 'buffering' }, 105), 10);
  assert.equal(positionAt(session, 1000), 60);
  assert.equal(positionAt({ ...session, position: null }, 105), null);
  assert.equal(positionAt(null, 105), null);
  assert.equal(formatTime(75), '1:15');
  assert.equal(formatTime(3725), '1:02:05');
});

test('a new track is committed when ready, or at the deadline', () => {
  const transition = new TrackTransition({ deadlineMs: 1500, firstDeadlineMs: 500 });
  assert.equal(transition.update(0, 'a', { key: 'a', ready: false }).action, 'idle');
  const waiting = transition.update(100, 'a', { key: 'b', ready: false });
  assert.deepEqual(waiting, { action: 'wait', waitMs: 1500 });
  assert.equal(transition.update(900, 'a', { key: 'b', ready: false }).waitMs, 700);
  assert.deepEqual(transition.update(1000, 'a', { key: 'b', ready: true }), { action: 'commit', late: false });
  // not ready in time: commit anyway and report it as late
  transition.update(2000, 'b', { key: 'c', ready: false });
  assert.deepEqual(transition.update(3500, 'b', { key: 'c', ready: false }), { action: 'commit', late: true });
});

test('transition: first paint waits less, a skip restarts the wait, stop is immediate', () => {
  const transition = new TrackTransition({ deadlineMs: 1500, firstDeadlineMs: 500 });
  assert.equal(transition.update(0, null, { key: 'a', ready: false }).waitMs, 500);
  assert.equal(transition.update(500, null, { key: 'a', ready: false }).action, 'commit');
  transition.update(1000, 'a', { key: 'b', ready: false });
  assert.equal(transition.update(2000, 'a', { key: 'c', ready: false }).waitMs, 1500);
  assert.deepEqual(transition.update(2100, 'a', { key: null, ready: false }), { action: 'commit', late: false });
});

test('volume: every press shows at once, steps by 3 and sends only the latest value', async () => {
  const sent = [];
  let release;
  const controller = new VolumeController({
    setLevel: (level) => {
      sent.push(level);
      return new Promise((resolve) => (release = resolve));
    },
    stepBy: () => Promise.resolve(),
  });
  controller.configure('media_player.amp', { canSet: true, canStep: false });
  assert.equal(controller.report(0.2399999, 0), null);
  assert.deepEqual(controller.press(1, 10), { percent: 27, sign: '+' });
  assert.deepEqual(controller.press(1, 20), { percent: 30, sign: '+' });
  assert.deepEqual(controller.press(1, 30), { percent: 33, sign: '+' });
  assert.deepEqual(sent, [0.27], 'only one request is in flight');
  // Home Assistant echoes an intermediate value during the hold: it must not move the number
  assert.equal(controller.report(0.27, 100), null);
  assert.equal(controller.percent, 33);
  release();
  await new Promise((resolve) => setTimeout(resolve));
  assert.deepEqual(sent, [0.27, 0.33], 'the latest value follows, the middle one is skipped');
  release();
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(controller.report(0.33, 2100), null, 'confirmed value needs no second popup');
  assert.equal(controller.percent, 33);
});

test('volume: limits, hold expiry, outside changes and step-only players', async () => {
  const steps = [];
  const controller = new VolumeController({ setLevel: () => Promise.resolve(), stepBy: (direction) => (steps.push(direction), Promise.resolve()) });
  controller.configure('a', { canSet: true, canStep: false });
  controller.report(0.99, 0);
  assert.equal(controller.press(1, 0).percent, 100);
  await new Promise((resolve) => setTimeout(resolve));
  controller.report(0.01, 5000);
  assert.equal(controller.press(-1, 5000).percent, 0);
  await new Promise((resolve) => setTimeout(resolve));
  // the player refused the change: after the hold the real value comes back
  assert.deepEqual(controller.report(0.2, 8000), { percent: 20, sign: '+' });
  assert.deepEqual(controller.report(0.5, 9000), { percent: 50, sign: '+' }, 'changed elsewhere');
  assert.equal(controller.report(0.5, 9100), null);
  // another player takes over: nothing is carried across
  controller.configure('b', { canSet: false, canStep: true });
  assert.equal(controller.percent, null);
  assert.deepEqual(controller.press(-1, 9200), { percent: null, sign: '−' });
  assert.deepEqual(steps, [-1]);
  controller.configure('c', { canSet: false, canStep: false });
  assert.equal(controller.press(1, 0), null);
});

test('rows are balanced and long words stay whole', () => {
  assert.deepEqual(balancedRows('alpha bravo charlie delta echo', 20), ['alpha bravo', 'charlie delta echo']);
  assert.deepEqual(balancedRows('one two three four five six seven eight', 12), ['one two', 'three four', 'five six', 'seven eight']);
  assert.deepEqual(balancedRows('supercalifragilisticexpialidocious ok', 18), ['supercalifragilisticexpialidocious', 'ok']);
  assert.deepEqual(balancedRows('   ', 18), []);
  assert.equal(rowLimit('compact', 660), 26);
  assert.equal(rowLimit('wide', 1260), 40);
});

test('model: state, lyrics and translation messages', () => {
  const model = new PanelModel();
  assert.equal(model.apply({ type: 'lyrics', key: 'k', status: 'found', synced: true, lines: LINES, translation: { state: 'pending', lines: [] } }, 0), 'lyrics');
  assert.equal(model.apply({ type: 'translation', key: 'other', state: 'ready', lines: [[0, 'x']] }, 0), null);
  assert.equal(model.apply({ type: 'translation', key: 'k', state: 'pending', lines: [[0, 'один']] }, 0), 'translation');
  assert.equal(model.lyricsFor('k').translation.lines.get(0), 'один');
  model.apply({ type: 'state', version: '1', now: 500, session: { state: 'playing', position: 4, position_at: 499, duration: 60 }, track: { key: 'k', artwork: { state: 'none' } }, settings: { sync_offset: 0.5 } }, 1000);
  assert.equal(model.position(3000), 7);
  assert.equal(model.syncOffset(2), 0.5, 'the shared offset wins');
  model.settings = { sync_offset: null };
  assert.equal(model.syncOffset(2), 2, 'the card offset is the fallback');
});

test('model: a track is ready when cover and lyrics are, and the sung line is translated', () => {
  const model = new PanelModel();
  const track = { key: 'k', artwork: { state: 'pending', url: null } };
  const settled = new Set();
  const ready = () => model.ready(track, 1000, 0, (url) => settled.has(url));
  model.apply({ type: 'state', now: 500, session: { state: 'playing', position: 5.5, position_at: 500 }, track, settings: {} }, 1000);
  assert.equal(ready(), false, 'cover pending');
  track.artwork = { state: 'ready', url: '/a' };
  assert.equal(ready(), false, 'cover not loaded yet');
  settled.add('/a');
  assert.equal(ready(), false, 'no lyrics yet');
  model.apply({ type: 'lyrics', key: 'k', status: 'searching' }, 0);
  assert.equal(ready(), false);
  model.apply({ type: 'lyrics', key: 'k', status: 'found', synced: true, lines: LINES, translation: { state: 'pending', lines: [[0, 'один']] } }, 0);
  assert.equal(ready(), false, 'line "two" is being sung and has no translation');
  model.apply({ type: 'translation', key: 'k', state: 'pending', lines: [[1, 'два']] }, 0);
  assert.equal(ready(), true);
  model.apply({ type: 'lyrics', key: 'k', status: 'not_found' }, 0);
  assert.equal(ready(), true, 'a definite "not found" is an answer');
  assert.equal(model.ready(null, 0, 0, () => false), true);
});

test('model: the position is always the one the player reported', () => {
  const model = new PanelModel();
  const state = (position, at) => ({ type: 'state', now: at, session: { state: 'playing', position, position_at: at, duration: 300 }, track: null, settings: {} });
  model.apply(state(10, 100), 0);
  assert.equal(model.position(1000), 11, 'one second later on the server clock');
  model.apply(state(119.5, 102), 2000);
  assert.equal(model.position(2000), 119.5);
  assert.equal('seekTo' in model, false, 'the screen keeps no position of its own');
});

test('texts: Ukrainian, English fallback and sync notes', () => {
  assert.equal(translator('uk')('not_found'), 'Лірику не знайдено');
  assert.equal(translator('de')('not_found'), 'Lyrics not found');
  assert.equal(noteText(translator('en'), { code: 'duration_mismatch', delta: 4 }), 'Unsynced: duration differs by 4.0 s');
  assert.equal(noteText(translator('uk'), { code: 'no_timestamps' }), 'Синхронізація недоступна: немає таймкодів');
  assert.equal(noteText(translator('en'), null), '');
});

test('the clock of a station: time zone, 12 or 24 hours, never "24:05"', () => {
  const date = new Date(Date.UTC(2026, 11, 18, 22, 5));
  assert.deepEqual(clockParts(date, { timeZone: 'Europe/Kyiv', hour12: false, language: 'uk' }), { hours: '00', minutes: '05', period: '' });
  assert.deepEqual(clockParts(date, { timeZone: 'UTC', hour12: false, language: 'en' }), { hours: '22', minutes: '05', period: '' });
  const twelve = clockParts(date, { timeZone: 'UTC', hour12: true, language: 'en' });
  assert.deepEqual([twelve.hours, twelve.minutes, Boolean(twelve.period)], ['10', '05', true]);
  assert.deepEqual(clockParts(date, { timeZone: 'Nowhere/Unknown', hour12: false }).minutes, '05', 'an unknown zone falls back to the screen clock');
  assert.equal(wantsTwelveHours('12', 'uk'), true);
  assert.equal(wantsTwelveHours('24', 'en-US'), false);
  assert.equal(wantsTwelveHours('language', 'uk'), false);
  assert.equal(wantsTwelveHours('language', 'en-US'), true);
});

test('temperatures: rounded, a real minus sign, nothing for no value', () => {
  assert.deepEqual([degrees(-2.6), degrees(-0.4), degrees(12.5), degrees(null), degrees('x')], ['\u22123°', '0°', '13°', '', '']);
});

test('a transparent logo: white wants a dark ground, black a light one, an opaque picture none', () => {
  const pixels = (rgba, share) => {
    const data = new Uint8ClampedArray(400);
    for (let index = 0; index < 100; index++) data.set(index < share ? rgba : [0, 0, 0, 0], index * 4);
    return data;
  };
  assert.equal(groundOf(pixels([255, 255, 255, 255], 30)), 'dark');
  assert.equal(groundOf(pixels([10, 10, 10, 255], 30)), 'light');
  assert.equal(groundOf(pixels([128, 128, 128, 255], 30)), 'plain');
  assert.equal(groundOf(pixels([255, 255, 255, 255], 100)), '');
});
