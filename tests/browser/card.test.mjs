/** Behaviour of the card in a real browser, with the test playing the server. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { readFileSync, rmSync, writeFileSync } from 'node:fs';

import { fixture, launch, sleep } from './harness.mjs';

// The shell as the server sends it: the placeholders filled in, here with the files of this checkout.
const SHELL = new URL('./shell.generated.js', import.meta.url);

let chrome;
before(async () => {
  const template = readFileSync(new URL('../../custom_components/nest_lyric_panel/frontend/shell.js', import.meta.url), 'utf8');
  writeFileSync(SHELL, template.replace('__BASE__', '../../custom_components/nest_lyric_panel/frontend').replace('__FILES__', JSON.stringify(['nest-lyric-display.js', 'src/display-card.js'])));
  chrome = await launch();
});
after(async () => {
  await chrome.close();
  rmSync(SHELL, { force: true });
});

async function open(query = '', size = { width: 1024, height: 600 }, options = {}) {
  const page = await chrome.page(fixture('card.html', query), { ...size, ...options });
  for (let attempt = 0; attempt < 50 && !(await page.evaluate('window.ready === true')); attempt++) await sleep(50);
  return page;
}

const done = async (page) => {
  assert.deepEqual(page.problems, [], 'no errors in the page');
  await page.close();
};

const START = `
  const A = t.track('A', { state: 'ready', url: t.cover('A', '#246') });
  const B = t.track('B', { state: 'ready', url: t.cover('B', '#a42') });
  t.lyrics('a', t.lines(['alpha one', 'alpha two', 'alpha three']));
  t.state({ track: A, session: { position: 2, state: 'paused' } });
  await t.sleep(900);
`;

test('title, cover and lyrics of a new track appear together', async () => {
  const page = await open();
  const result = await page.evaluate(`(async () => {
    ${START}
    const before = t.seen();
    const stop = t.record();
    // The players have moved on, but nothing for the new track is ready yet.
    t.state({ track: { ...B, artwork: { state: 'pending', url: null } }, session: { position: 0 } });
    await t.sleep(400);
    const waiting = t.seen();
    t.lyrics('b', t.lines(['bravo one', 'bravo two']));
    t.state({ track: B, session: { position: 0 } });
    await t.sleep(900);
    return { before, waiting, after: t.seen(), frames: stop(), a: A.artwork.url, b: B.artwork.url };
  })()`);
  assert.deepEqual([result.before.title, result.before.art, result.before.firstLine], ['Song A', result.a, 'alpha one']);
  assert.deepEqual([result.waiting.title, result.waiting.art, result.waiting.firstLine], ['Song A', result.a, 'alpha one'], 'the old track stays whole while the new one loads');
  assert.deepEqual([result.after.title, result.after.artist, result.after.art, result.after.firstLine], ['Song B', 'Artist B', result.b, 'bravo one']);
  assert.equal(result.after.sheets, 1, 'the old lyrics are gone');
  for (const seen of result.frames) {
    assert.ok(!(seen.title === 'Song B' && seen.art === result.a), 'the old cover is never shown under the new title');
    assert.ok(!(seen.title === 'Song B' && seen.firstLine === 'alpha one'), 'the old lyrics are never shown under the new title');
  }
  await done(page);
});

test('previous covers pile up behind the current one, three at most and never twice in a row', async () => {
  const page = await open();
  const result = await page.evaluate(`(async () => {
    const cover = (name, colour) => ({ state: 'ready', url: t.cover(name, colour) });
    const tracks = { A: t.track('A', cover('A', '#246')), B: t.track('B', cover('B', '#a42')), C: t.track('C', cover('C', '#4a2')), D: t.track('D', cover('D', '#aa2')), E: t.track('E', cover('E', '#a2a')) };
    const play = async (track, key) => {
      t.lyrics(key, t.lines([key + ' one']));
      t.state({ track, session: { position: 0, state: 'paused' } });
      await t.sleep(700);
      return t.seen();
    };
    const first = await play(tracks.A, 'a');
    const second = await play(tracks.B, 'b');
    // Another track of the same album: the same picture must not be stacked on itself.
    const sameAlbum = await play({ ...t.track('B2', tracks.B.artwork) }, 'b2');
    const third = await play(tracks.C, 'c');
    await play(tracks.D, 'd');
    const fifth = await play(tracks.E, 'e');
    const urls = Object.fromEntries(Object.entries(tracks).map(([name, track]) => [name, track.artwork.url]));
    return { first, second, sameAlbum, third, fifth, urls, top: t.pixel(60, 60), behind: t.pixel(318, 60), outside: t.pixel(-20, 169) };
  })()`);
  const { urls } = result;
  assert.deepEqual(result.first.stack, [null, null, null], 'plain sleeves until there is a history');
  assert.deepEqual(result.second.stack, [urls.A, null, null]);
  assert.deepEqual([result.sameAlbum.art, result.sameAlbum.stack], [urls.B, [urls.A, null, null]]);
  assert.deepEqual(result.third.stack, [urls.B, urls.A, null]);
  assert.deepEqual([result.fifth.art, result.fifth.stack], [urls.E, [urls.D, urls.C, urls.B]], 'the oldest cover falls off');
  const near = (pixel, colour) => colour.every((value, channel) => Math.abs(pixel[channel] - value) <= 45);
  assert.ok(near(result.top, [170, 34, 170]), 'the cover is drawn on top: ' + result.top);
  assert.ok(near(result.behind, [128, 128, 26]), 'the previous cover shows behind it, darker: ' + result.behind);
  assert.equal(result.outside[3], 0, 'nothing is drawn outside the sleeves');
  await done(page);
});

test('a track without a cover shows the empty sleeve; album and names change in place', async () => {
  const page = await open();
  const result = await page.evaluate(`(async () => {
    ${START}
    const withCover = t.seen();
    t.lyrics('n', t.lines(['november one']));
    t.state({ track: { ...t.track('N'), album: '' }, session: { position: 0 } });
    await t.sleep(700);
    const bare = t.seen();
    const moving = t.all('.sheet, .now-playing, .cover').filter((node) => getComputedStyle(node).animationName !== 'none' || parseFloat(getComputedStyle(node).transitionDuration) > 0).length;
    return { withCover, bare, moving, a: A.artwork.url, window: t.pixel(169, 169), paper: t.pixel(60, 60) };
  })()`);
  assert.equal(result.withCover.album, 'Album A');
  assert.deepEqual([result.bare.title, result.bare.album, result.bare.art], ['Song N', '', null]);
  assert.ok(result.window.slice(0, 3).every((value) => value > 100 && value < 190), 'the round window shows the record label: ' + result.window);
  assert.ok(result.paper.slice(0, 3).every((value) => value < 90), 'the sleeve itself is plain dark paper: ' + result.paper);
  assert.deepEqual(result.bare.stack, [result.a, null, null], 'the cover that left went under the stack');
  assert.equal(result.moving, 0, 'nothing slides or fades when the track changes');
  await done(page);
});

test('a slow track is shown at the deadline; "searching" appears only for a real search', async () => {
  const page = await open();
  const result = await page.evaluate(`(async () => {
    ${START}
    const C = t.track('C');
    t.state({ track: C, session: { position: 0 } });
    await t.sleep(1100);
    const held = t.seen();
    await t.sleep(700);
    const committed = t.seen();
    await t.sleep(700);
    const searching = t.seen();
    t.lyrics('c', t.lines(['charlie one']));
    await t.sleep(700);
    return { held, committed, searching, late: t.seen() };
  })()`);
  assert.equal(result.held.title, 'Song A', 'still waiting before the deadline');
  assert.equal(result.committed.title, 'Song C');
  assert.equal(result.committed.art, null, 'no cover is better than the previous cover');
  assert.equal(result.committed.firstLine, null);
  assert.equal(result.committed.status, null, 'no "searching" flash right after the change');
  assert.match(result.searching.status, /Searching for lyrics/);
  assert.equal(result.late.firstLine, 'charlie one');
  assert.equal(result.late.status, null);
  await done(page);
});

test('translations arrive in reserved space: no line moves and nothing is rebuilt', async () => {
  const page = await open();
  const result = await page.evaluate(`(async () => {
    const A = t.track('A');
    const entries = t.lines(['first line here', 'second line here', 'third line here', 'fourth line here']);
    t.lyrics('a', entries, { translation: { state: 'pending', lines: [] } });
    t.state({ track: A, session: { position: 6, state: 'paused' }, settings: { sync_offset: 0, translation: true } });
    await t.sleep(900);
    const sheet = t.q('.sheet');
    const tops = () => t.all('.line').map((line) => line.getBoundingClientRect().top);
    const before = tops();
    t.push({ type: 'translation', key: 'a', state: 'pending', lines: [[1, 'другий рядок тут']] });
    await t.sleep(500);
    const partly = tops();
    t.push({ type: 'translation', key: 'a', state: 'ready', lines: [[0, 'перший'], [2, 'третій'], [3, 'четвертий дуже довгий рядок перекладу який не влазить у ширину екрана ніяк взагалі']] });
    await t.sleep(600);
    const rows = t.all('.translation');
    return {
      before, partly, after: tops(), same: t.q('.sheet') === sheet,
      texts: rows.map((row) => row.textContent),
      opacity: rows.map((row) => getComputedStyle(row).opacity),
      sizes: rows.map((row) => parseFloat(getComputedStyle(row).fontSize)), heights: rows.map((row) => Math.round(row.getBoundingClientRect().height)),
      active: t.seen().active,
    };
  })()`);
  const moved = (now) => Math.max(...now.map((top, index) => Math.abs(top - result.before[index])));
  assert.ok(moved(result.partly) < 0.5, `a translated line does not push the others (moved ${moved(result.partly)} px)`);
  assert.ok(moved(result.after) < 0.5, `lines stay where they were (moved ${moved(result.after)} px)`);
  assert.ok(result.same, 'the lyrics element is updated in place');
  assert.equal(result.texts[1], 'другий рядок тут');
  assert.deepEqual(result.opacity, ['1', '1', '1', '1']);
  // How far the text shrinks depends on the fonts of the machine; that it shrinks and stays on one row does not.
  assert.ok(result.sizes[3] < result.sizes[1] && result.sizes[1] === 20, `a long translation gets a smaller font (${result.sizes})`);
  assert.deepEqual(result.heights, [26, 26, 26, 26], 'every translation stays on one row');
  assert.equal(result.active, 'second line here');
  await done(page);
});

test('the highlighted line follows the music without new messages', async () => {
  const page = await open();
  const result = await page.evaluate(`(async () => {
    const A = t.track('A');
    t.lyrics('a', [{ t: 1, x: 'one' }, { t: 3, x: 'two' }, { t: 5, x: 'three' }]);
    t.state({ track: A, session: { position: 2.2 } });
    await t.sleep(650);
    const first = t.seen().active;
    const sheet = t.q('.sheet');
    await t.sleep(600);
    const second = t.seen().active;
    await t.sleep(2000);
    return { first, second, third: t.seen().active, same: t.q('.sheet') === sheet, elapsed: t.q('.elapsed').textContent };
  })()`);
  assert.deepEqual([result.first, result.second, result.third], ['one', 'two', 'three']);
  assert.ok(result.same);
  assert.equal(result.elapsed, '0:05');
  await done(page);
});

test('the shared sync offset shifts the lyrics; the card option is only a fallback', async () => {
  const page = await open('offset=10');
  const result = await page.evaluate(`(async () => {
    t.lyrics('a', [{ t: 1, x: 'one' }, { t: 3, x: 'two' }, { t: 13, x: 'three' }]);
    t.state({ track: t.track('A'), session: { position: 3.5, state: 'paused' }, settings: { sync_offset: null } });
    await t.sleep(700);
    const fallback = t.seen().active;
    t.state({ track: t.track('A'), session: { position: 3.5, state: 'paused' }, settings: { sync_offset: 0 } });
    await t.sleep(300);
    return { fallback, shared: t.seen().active };
  })()`);
  assert.equal(result.fallback, 'three', 'card offset of 10 s applies while no shared offset exists');
  assert.equal(result.shared, 'two', 'a shared offset of 0 wins');
  await done(page);
});

test('lyric options are read from the top level, where the editor writes them now', async () => {
  const page = await open('offset=10&flat=1');
  const active = await page.evaluate(`(async () => {
    t.lyrics('a', [{ t: 1, x: 'one' }, { t: 3, x: 'two' }, { t: 13, x: 'three' }]);
    t.state({ track: t.track('A'), session: { position: 3.5, state: 'paused' }, settings: { sync_offset: null } });
    await t.sleep(700);
    return t.seen().active;
  })()`);
  assert.equal(active, 'three');
  await done(page);
});

test('volume: the number changes on every press and the latest value is sent', async () => {
  const page = await open();
  const result = await page.evaluate(`(async () => {
    t.state({ track: t.track('A'), session: { volume_level: 0.2399 } });
    await t.sleep(600);
    const plus = t.q('[data-command="volume_up"]');
    const shown = [];
    const shift = () => [t.q('.volume-value').style.getPropertyValue('--volume-shift'), getComputedStyle(t.q('.volume-value')).animationName];
    for (let press = 0; press < 3; press++) { plus.click(); shown.push(t.seen().volume); }
    const shifts = [shift()];
    await t.sleep(100);
    const sent = t.calls.filter((call) => call.service === 'volume_set').map((call) => [call.data.entity_id, call.data.volume_level]);
    // Home Assistant echoes the first request while the hold is on
    t.state({ track: t.track('A'), session: { volume_level: 0.27 } });
    await t.sleep(100);
    const duringHold = t.seen().volume;
    t.q('[data-command="volume_down"]').click();
    const down = t.seen().volume;
    shifts.push(shift());
    // a track change must not reset the indicator
    t.lyrics('b', t.lines(['x']));
    t.state({ track: t.track('B'), session: { volume_level: 0.30 } });
    await t.sleep(400);
    return { shown, sent, duringHold, down, afterTrack: t.seen().volume, sign: t.q('.volume-sign').textContent, shifts };
  })()`);
  assert.deepEqual(result.shown, ['27', '30', '33'], 'each press shows immediately');
  assert.deepEqual(result.sent, [['media_player.player', 0.27], ['media_player.player', 0.33]]);
  assert.equal(result.duringHold, '33');
  assert.equal(result.down, '30');
  assert.equal(result.sign, '−');
  assert.deepEqual(result.shifts, [['1em', 'nlpVolume'], ['-1em', 'nlpVolume']], 'louder rolls up from below, quieter comes down from above');
  assert.equal(result.afterTrack, '30', 'the indicator survives a track change');
  await done(page);
});

test('the left section keeps its shape: playing, paused without a length, no album, nothing playing', async () => {
  const page = await open();
  const result = await page.evaluate(`(async () => {
    const A = t.track('A', { state: 'ready', url: t.cover('A', '#246') });
    t.lyrics('a', t.lines(['alpha one']));
    t.state({ track: A, session: { position: 20, duration: 200 } });
    await t.sleep(800);
    const playing = { blocks: t.blocks(), elapsed: t.q('.elapsed').textContent, duration: t.q('.duration').textContent, fill: t.q('.progress-fill').getBoundingClientRect().width };
    // A paused player that no longer reports the length of its track.
    t.state({ track: A, session: { position: 20, duration: null, state: 'paused' } });
    await t.sleep(300);
    const paused = { blocks: t.blocks(), duration: t.q('.duration').textContent, fill: t.q('.progress-fill').getBoundingClientRect().width };
    t.lyrics('b', t.lines(['bravo one']));
    t.state({ track: { ...t.track('B'), title: 'A much longer title that needs two lines to fit', album: '' }, session: { position: 0, duration: null } });
    await t.sleep(800);
    const sizes = ['.song', '.performer'].map((part) => parseFloat(getComputedStyle(t.q(part + ' .name-text')).fontSize));
    const gap = t.q('.performer .name-text').getBoundingClientRect().top - t.q('.song .name-text').getBoundingClientRect().bottom;
    const bare = { blocks: t.blocks(), times: t.q('.elapsed').textContent + t.q('.duration').textContent };
    t.push({ type: 'state', version: t.VERSION, now: Date.now() / 1000, session: null, track: null, next: null, settings: {} });
    await t.sleep(500);
    return { playing, paused, bare, sizes, gap, stopped: t.blocks() };
  })()`);
  assert.deepEqual([result.playing.elapsed, result.playing.duration], ['0:20', '3:20']);
  assert.ok(result.playing.fill > 10);
  assert.equal(result.paused.duration, '3:20', 'the length is remembered while the same track is shown');
  assert.ok(Math.abs(result.paused.fill - result.playing.fill) < 2);
  assert.equal(result.bare.times, '', 'a track without a length shows the bar alone');
  for (const state of ['paused', 'bare']) assert.deepEqual(result[state].blocks, result.playing.blocks, state + ': nothing moved');
  assert.deepEqual(result.stopped, result.playing.blocks, 'nothing moved when playback ended');
  assert.ok(result.sizes[1] <= result.sizes[0] * 0.8 + 0.5, 'the performer is not larger than the title: ' + result.sizes);
  assert.ok(result.gap >= 0 && result.gap <= 6, 'title and performer stay close: ' + result.gap);
  await done(page);
});

test('cover styles: plain is the picture as wide as its section, the sleeve shows a record and the covers before', async () => {
  const plain = await open('cover=plain');
  const flush = await plain.evaluate(`(async () => {
    ${START}
    const box = t.q('.art-box').getBoundingClientRect();
    const side = t.q('.side').getBoundingClientRect();
    const image = t.q('.art');
    return { top: box.top, left: box.left, right: Math.round(side.right - box.right), side: Math.round(side.width), square: Math.round(box.width - box.height), below: Math.round(t.q('.now-playing').getBoundingClientRect().top - box.bottom), src: image.getAttribute('src'), a: A.artwork.url, canvas: Boolean(t.q('.cover')), style: t.q('.stage').dataset.cover, blocks: t.blocks() };
  })()`);
  assert.deepEqual([flush.top, flush.left, flush.right, flush.square, flush.below], [0, 0, 0, 0, 8], 'flush with the top, the left edge and the dividing line');
  assert.equal(flush.side, 348, 'the section is as wide as with any other cover');
  assert.deepEqual([flush.src, flush.canvas, flush.style], [flush.a, false, 'plain']);
  await done(plain);

  const sleeve = await open('cover=sleeve');
  const drawn = await sleeve.evaluate(`(async () => {
    ${START}
    t.lyrics('b', t.lines(['bravo one']));
    t.state({ track: B, session: { position: 0 } });
    await t.sleep(800);
    return { style: t.q('.stage').dataset.cover, top: t.pixel(60, 60), rib: t.pixel(150, 316), record: t.pixel(326, 163), beyond: t.pixel(337, 163), side: Math.round(t.q('.side').getBoundingClientRect().width), image: Boolean(t.q('.art')) && getComputedStyle(t.q('.art')).display !== 'none', blocks: t.blocks() };
  })()`);
  const near = (pixel, colour) => colour.every((value, channel) => Math.abs(pixel[channel] - value) <= 45);
  assert.deepEqual([drawn.style, drawn.image], ['sleeve', false]);
  assert.ok(near(drawn.top, [170, 68, 34]), 'the cover: ' + drawn.top);
  assert.ok(near(drawn.rib, [20, 41, 61]), 'the edge of the previous cover below it, darker: ' + drawn.rib);
  assert.ok(drawn.record[3] === 255 && drawn.record.slice(0, 3).every((value) => value < 110), 'the record looks out on the right: ' + drawn.record);
  assert.equal(drawn.beyond[3], 0, 'and ends 36 units out: ' + drawn.beyond);
  assert.equal(drawn.side, flush.side);
  for (const name of ['.album', '.progress', '.controls']) assert.deepEqual(drawn.blocks[name], flush.blocks[name], name + ' is in the same place in every style');
  await done(sleeve);
});

test('the cards exist as soon as the first file has run; the real card arrives inside them', async () => {
  for (const [theme, colour] of [['dark', 'rgb(0, 0, 0)'], ['light', 'rgb(255, 255, 255)']]) {
    const page = await chrome.page(fixture('shell.html', `theme=${theme}`), { width: 1024, height: 600 });
    for (let attempt = 0; attempt < 50 && !(await page.evaluate('window.ready === true')); attempt++) await sleep(50);
    const result = await page.evaluate(`(async () => {
      const early = t.early;
      for (let attempt = 0; attempt < 60 && !t.card.shadowRoot.querySelector('nest-lyric-display-view'); attempt++) await t.sleep(50);
      const view = t.card.shadowRoot.querySelector('nest-lyric-display-view');
      t.state({ track: { key: 'a', title: 'Song A', artist: 'Artist A', album: '', artwork: { state: 'none', url: null } } });
      await t.sleep(700);
      // Once the card has loaded, the form is there without waiting.
      const form = customElements.get('nest-lyric-display').getConfigForm();
      return {
        early,
        view: Boolean(view),
        waitGone: !t.card.shadowRoot.querySelector('.wait'),
        subscribed: t.connection.subscriptions.length,
        title: view.shadowRoot.querySelector('.song .name-text').textContent,
        theme: view.shadowRoot.querySelector('.stage').dataset.theme,
        load: window.nestLyricPanelLoad,
        fields: form.schema.length,
      };
    })()`);
    assert.deepEqual([result.early.definedAtOnce, result.early.refused, result.early.waiting], [true, true, true], 'registered before the real card exists, and it already checks its settings');
    assert.deepEqual([result.early.background, result.early.height], [colour, 600], 'while loading, the screen has the background of its theme');
    assert.deepEqual([result.early.size, result.early.stub], [4, { entity: 'media_player.b' }]);
    assert.deepEqual([result.view, result.waitGone, result.subscribed, result.title, result.theme], [true, true, 1, 'Song A', theme], 'settings and data given early reach the real card');
    assert.ok(result.load.ready >= result.load.started, 'the time it took is kept for diagnostics');
    assert.ok(result.fields > 4, 'the editor form comes from the real card');
    await done(page);
  }
});

test('the left section is sized by the height of the screen, the same for every cover', async () => {
  for (const [width, height, side] of [[1024, 600, 348], [960, 540, 313], [1920, 1080, 626]]) {
    const widths = {};
    for (const cover of ['stack', 'plain', 'sleeve']) {
      const page = await open(`cover=${cover}&mode=${width > 1124 ? 'wide' : 'compact'}`, { width, height });
      const seen = await page.evaluate(`(async () => {
        ${START}
        const box = t.q('.art-box').getBoundingClientRect();
        const section = t.q('.side').getBoundingClientRect();
        return { side: Math.round(section.width), top: Math.round(box.top), left: Math.round(box.left), right: Math.round(section.right - box.right), square: Math.round(box.width - box.height), below: Math.round(window.innerHeight - box.bottom), fits: t.q('.side').scrollHeight <= t.q('.side').clientHeight };
      })()`);
      widths[cover] = seen.side;
      assert.ok(seen.fits, `${cover} at ${width}x${height}: everything fits`);
      if (cover === 'plain') {
        assert.deepEqual([seen.top, seen.left, seen.right, seen.square], [0, 0, 0, 0], `plain at ${width}x${height}: flush with the top, the left edge and the dividing line`);
        assert.ok(seen.below >= height * 0.41, `plain at ${width}x${height}: room is left for names and buttons`);
      }
      await done(page);
    }
    assert.deepEqual(widths, { stack: side, plain: side, sleeve: side }, `${width}x${height}`);
  }
});

test('playback buttons: hidden where there is nothing to press with, or by choice', async () => {
  // A touch screen such as a Nest Hub, or a TV with nothing to press with: pinned by the harness.
  const shown = async (query, pointer = 'touch') => {
    const page = await open(query, { width: 1024, height: 600 }, { pointer });
    const result = await page.evaluate(`(async () => {
      ${START}
      return { pointer: t.card._describe().pointer, buttons: getComputedStyle(t.q('.controls')).display !== 'none', progress: getComputedStyle(t.q('.progress')).display !== 'none', names: Math.round(t.q('.now-playing').getBoundingClientRect().height), fits: t.q('.side').scrollHeight <= t.q('.side').clientHeight };
    })()`);
    await done(page);
    return result;
  };
  const touch = await shown('');
  const television = await shown('', 'none');
  assert.deepEqual([touch.pointer, television.pointer], ['coarse', 'none'], 'the card sees the pointer the harness emulates');
  assert.deepEqual([touch.buttons, television.buttons], [true, false], 'automatic: a screen without touch or mouse shows no buttons');
  assert.ok(television.progress && television.fits && television.names > touch.names + 50, 'the bar stays and the names take the room');
  assert.equal((await shown('controls=always', 'none')).buttons, true);
  assert.equal((await shown('controls=never')).buttons, false);
});

test('the cover canvas is sharp but bounded; on black the sleeves behind get a light worn edge', async () => {
  const dense = await open('mode=wide', { width: 1920, height: 1080 }, { scale: 4 });
  const size = await dense.evaluate(`(async () => { ${START} return t.q('.cover').width; })()`);
  assert.ok(size > 700 && size <= 900, 'a 4K panel does not get a 2800 pixel canvas: ' + size);
  await done(dense);

  const edge = {};
  for (const theme of ['dark', 'light']) {
    const page = await open(`theme=${theme}`);
    edge[theme] = await page.evaluate(`(async () => {
      // Three black covers behind a black one: the hardest case for a black screen.
      for (const name of ['P', 'Q', 'R', 'S']) {
        t.lyrics(name.toLowerCase(), t.lines([name + ' one']));
        t.state({ track: t.track(name, { state: 'ready', url: t.cover(name, '#050505') }), session: { position: 0, state: 'paused' } });
        await t.sleep(700);
      }
      await t.sleep(300);
      // To the right of the cover on top, where only the sleeves behind it show.
      return t.brightest(317, 40, 18, 250);
    })()`);
    await done(page);
  }
  assert.ok(edge.dark >= 45, 'black theme: the sleeves behind have a visible edge: ' + edge.dark);
  assert.ok(edge.light <= 30, 'light theme: unchanged, the shadow does that work: ' + edge.light);
});

test('buttons command the session player; a tap on a line changes nothing', async () => {
  const page = await open();
  const result = await page.evaluate(`(async () => {
    t.lyrics('a', t.lines(['one', 'two', 'three']));
    t.state({ track: t.track('A'), session: { position: 1.5 }, settings: { sync_offset: 0.5 } });
    await t.sleep(700);
    const icon = t.q('.play ha-icon').getAttribute('icon');
    t.q('[data-command="media_next_track"]').click();
    t.q('[data-command="media_play_pause"]').click();
    t.all('.line')[2].click();
    await t.sleep(50);
    const active = t.seen().active;
    const cursor = getComputedStyle(t.all('.line')[2]).cursor;
    t.state({ track: t.track('A'), session: { position: 1.5, can: { play: true, pause: true, previous: false, next: true, volume_set: true, volume_step: false } }, settings: { sync_offset: 0.5 } });
    await t.sleep(200);
    return {
      icon, active, cursor,
      calls: t.calls.map((call) => [call.service, call.data.entity_id]),
      previousDisabled: t.q('[data-command="media_previous_track"]').disabled,
      label: t.q('.play').getAttribute('aria-label'),
    };
  })()`);
  assert.equal(result.icon, 'mdi:pause');
  assert.equal(result.label, 'Pause');
  assert.deepEqual(result.calls, [
    ['media_next_track', 'media_player.player'],
    ['media_play_pause', 'media_player.player'],
  ]);
  assert.equal(result.active, 'one', 'the line being sung stays highlighted');
  assert.notEqual(result.cursor, 'pointer');
  assert.ok(result.previousDisabled);
  await done(page);
});

for (const [theme, line, background] of [['dark', 'rgb(56, 56, 56)', 'rgb(0, 0, 0)'], ['light', 'rgb(218, 220, 224)', 'rgb(255, 255, 255)']]) {
  test(`${theme}: lyrics fill their section, one line divides the screen, the same small inset on both sides`, async () => {
    const page = await open(`theme=${theme}`);
    const result = await page.evaluate(`(async () => {
      t.lyrics('a', t.lines(['one two three four', 'five six', 'seven']));
      t.state({ track: t.track('A'), session: { position: 6, state: 'paused' } });
      await t.sleep(800);
      const stage = t.q('.stage').getBoundingClientRect();
      const lyrics = t.q('.lyrics');
      const style = getComputedStyle(lyrics);
      const box = lyrics.getBoundingClientRect();
      const lines = t.q('.lines').getBoundingClientRect();
      const rows = t.all('.row').map((row) => row.getBoundingClientRect());
      return {
        stage: [stage.top, stage.height, innerHeight - stage.bottom],
        border: [style.borderLeftWidth, style.borderLeftColor, style.borderRightWidth, style.borderTopWidth, style.borderBottomWidth],
        radius: style.borderTopLeftRadius, padding: style.padding, shadow: style.boxShadow,
        background: getComputedStyle(t.q('.stage')).backgroundColor,
        lyricsBox: [Math.round(box.top), Math.round(innerHeight - box.bottom), Math.round(innerWidth - box.right)],
        insetLeft: Math.round(lines.left - box.left - 1), insetRight: Math.round(box.right - lines.right),
        widest: Math.round(Math.max(...rows.map((row) => row.width))), available: Math.round(lines.width),
        fades: t.all('.fade').map((fade) => [Math.round(fade.getBoundingClientRect().height), getComputedStyle(fade).backgroundImage.includes('gradient')]),
        host: getComputedStyle(t.card).backgroundColor,
      };
    })()`);
    assert.deepEqual(result.stage, [0, 600, 0], 'the panel fills the screen exactly');
    assert.deepEqual(result.border, ['1px', line, '0px', '0px', '0px']);
    assert.equal(result.radius, '0px');
    assert.equal(result.padding, '0px');
    assert.equal(result.shadow, 'none');
    assert.equal(result.background, background);
    assert.equal(result.host, background, 'nothing lighter can show around the panel');
    assert.deepEqual(result.lyricsBox, [0, 0, 0]);
    assert.equal(result.insetLeft, 4);
    assert.equal(result.insetRight, 4);
    assert.ok(result.widest <= result.available + 1 && result.widest > result.available * 0.9, `rows fill the width (${result.widest} of ${result.available})`);
    assert.deepEqual(result.fades, [[54, true], [54, true]], 'a short soft shadow at the top and bottom');
    await done(page);
  });
}

test('a zone card subscribes to the zone, reports regularly and tells the server about itself', async () => {
  const page = await open('zone=1&report=150');
  const result = await page.evaluate(`(async () => {
    t.lyrics('a', t.lines(['one']));
    t.state({ track: t.track('A') });
    await t.sleep(700);
    const subscription = t.connection.subscriptions[0].message;
    const reports = t.connection.reports.slice();
    // a different server version is reported back, and an ordinary browser is not reloaded
    t.push({ type: 'state', version: '99.0.0', now: Date.now() / 1000, session: null, track: null, next: null, settings: {} });
    await t.sleep(400);
    const reported = t.connection.reports.flatMap((report) => report.errors || []);
    t.card.remove();
    await t.sleep(50);
    const count = t.connection.reports.length;
    await t.sleep(400);
    return { subscription, reports, reported, closed: t.connection.subscriptions[0].closed, stopped: t.connection.reports.length === count, version: t.VERSION };
  })()`);
  assert.equal(result.subscription.type, 'nest_lyric_panel/subscribe');
  assert.equal(result.subscription.target, 'sensor.kitchen_cast_status', 'a zone takes priority over the single player');
  assert.match(result.subscription.client_id, /^[0-9a-f]{24}$/);
  assert.equal(result.subscription.client.version, result.version);
  assert.deepEqual(result.subscription.client.viewport, [1024, 600]);
  assert.ok(result.reports.length >= 3, 'heartbeats are sent');
  assert.equal(result.reports[1].type, 'nest_lyric_panel/report');
  assert.equal(result.reports[1].client_id, result.subscription.client_id);
  assert.equal(result.reports.at(-1).track, 'a');
  assert.match(result.reported.join(' '), /99\.0\.0/, 'a version difference is reported to the server');
  assert.ok(result.closed && result.stopped, 'a removed card unsubscribes and stops reporting');
  await done(page);
});

test('status texts, problems badge and the stopped state', async () => {
  const page = await open('lang=uk');
  const result = await page.evaluate(`(async () => {
    t.push({ type: 'lyrics', key: 'a', status: 'not_found' });
    t.state({ track: t.track('A') });
    await t.sleep(700);
    const missing = t.seen();
    t.lyrics('a', [{ x: 'plain one' }, { x: '' }, { x: 'plain two' }], { synced: false, note: { code: 'duration_mismatch', delta: 4 }, translation: { state: 'error', lines: [] } });
    await t.sleep(700);
    const plain = { ...t.seen(), unsynced: Boolean(t.q('.sheet.unsynced')), fadesHidden: t.all('.fade').every((fade) => getComputedStyle(fade).display === 'none') };
    t.push({ type: 'state', version: t.VERSION, now: Date.now() / 1000, session: null, track: null, next: null, settings: {} });
    await t.sleep(500);
    return { missing, plain, stopped: t.seen(), times: t.q('.elapsed').textContent + t.q('.duration').textContent, disabled: t.all('.controls button').every((button) => button.disabled) };
  })()`);
  assert.match(result.missing.status, /Лірику не знайдено/);
  assert.ok(result.plain.unsynced && result.plain.fadesHidden);
  assert.equal(result.plain.firstLine, 'plain one');
  assert.equal(result.plain.badge, 'Без синхронізації: різниця 4.0 с · Переклад недоступний');
  assert.deepEqual([result.stopped.title, result.stopped.art, result.stopped.sheets], ['', null, 0], 'nothing is left on screen when playback ends');
  assert.equal(result.times, '', 'the bar stays, without times');
  assert.ok(result.disabled);
  await done(page);
});

test('a radio station: its logo as the plain picture, its name alone, a clock and a live sign', async () => {
  const page = await open('lang=uk');
  const result = await page.evaluate(`(async () => {
    const A = t.track('A', { state: 'ready', url: t.cover('A', '#246') });
    t.lyrics('a', t.lines(['alpha one']));
    t.state({ track: A, session: { position: 2, state: 'paused' } });
    await t.sleep(700);
    const logo = { state: 'ready', url: t.cover('ROKS', '#c22') };
    const station = { key: 'radio|radio roks', title: 'Radio ROKS', artist: '', album: '', radio: true, artwork: logo };
    const weather = { entity: 'weather.home', condition: 'cloudy', temperature: -2.6, unit: '°C', low: -6, high: -1 };
    t.push({ type: 'lyrics', key: station.key, status: 'radio' });
    t.state({ track: station, session: { position: 0, duration: null }, weather });
    await t.sleep(700);
    const shown = (selector) => getComputedStyle(t.q(selector)).display !== 'none';
    const kyiv = new Intl.DateTimeFormat('uk', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Kyiv' }).format(new Date());
    const live = {
      ...t.seen(),
      cover: t.q('.stage').dataset.cover, picture: shown('.art') ? t.q('.art').getAttribute('src') : null, sleeves: shown('.cover'),
      clock: t.q('.clock .hours').textContent + ':' + t.q('.clock .minutes').textContent, kyiv,
      blinking: getComputedStyle(t.q('.clock .colon')).animationName,
      onAir: t.q('.caption').textContent, onAirIcon: Boolean(t.q('.caption svg')),
      weather: t.q('.weather').hidden ? null : [t.q('.wx-now'), t.q('.wx-condition'), t.q('.wx-low'), t.q('.wx-high')].map((node) => node.textContent).join(' | '), weatherIcon: Boolean(t.q('.weather svg.wx-icon')),
      dot: t.q('.wx-bar').style.getPropertyValue('--wx-at'), ground: t.q('.art-box').dataset.ground,
      groundImage: getComputedStyle(t.q('.art-box')).backgroundImage, fit: getComputedStyle(t.q('.art')).objectFit, egg: shown('.station'),
      progress: getComputedStyle(t.q('.progress')).visibility, logo: logo.url,
    };
    t.state({ track: station, session: { position: 0, duration: null }, weather: null });
    await t.sleep(100);
    const noWeather = t.q('.weather').hidden;
    t.card.hass = { ...t.card.hass, config: { time_zone: 'America/New_York' }, locale: { language: 'uk', time_format: '12' } };
    await t.sleep(100);
    const york = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit', hourCycle: 'h12', timeZone: 'America/New_York' }).formatToParts(new Date());
    const twelve = { clock: t.q('.clock .hours').textContent + ':' + t.q('.clock .minutes').textContent, expected: york.find((p) => p.type === 'hour').value + ':' + york.find((p) => p.type === 'minute').value, period: t.q('.clock .period').textContent };
    t.lyrics('first band|blue lake', [{ x: 'plain one' }], { synced: false });
    t.state({ track: { key: 'first band|blue lake', title: 'Blue Lake', artist: 'First Band', album: '', radio: true, artwork: logo }, session: { position: 0, duration: null } });
    await t.sleep(700);
    const song = { ...t.seen(), cover: t.q('.stage').dataset.cover, clock: !t.q('.ambient').hidden, progress: getComputedStyle(t.q('.progress')).visibility };
    const B = t.track('B', { state: 'ready', url: t.cover('B', '#a42') });
    t.lyrics('b', t.lines(['bravo one']));
    t.state({ track: B, session: { position: 2, state: 'paused' } });
    await t.sleep(700);
    return { live, noWeather, twelve, song, back: { ...t.seen(), cover: t.q('.stage').dataset.cover, sleeves: shown('.cover'), picture: shown('.art'), progress: getComputedStyle(t.q('.progress')).visibility }, a: A.artwork.url };
  })()`);
  assert.deepEqual([result.live.title, result.live.artist, result.live.art], ['Radio ROKS', '', result.live.logo], 'the name alone, nothing under it');
  assert.deepEqual([result.live.cover, result.live.picture, result.live.sleeves], ['plain', result.live.logo, false], 'a logo is the plain picture even on a card that draws sleeves');
  assert.equal(result.live.clock, result.live.kyiv, 'the clock shows the time of Home Assistant');
  assert.equal(result.live.blinking, 'nlpColon', 'the colon blinks');
  assert.deepEqual([result.live.onAir, result.live.onAirIcon], ['Пряма трансляція', false], 'the live label is quiet text alone');
  assert.deepEqual([result.live.weather, result.live.weatherIcon], ['\u22123° | Хмарно | мін \u22126° | \u22121° макс', true], 'the weather now, with the low and the high of today named as such');
  assert.equal(result.live.dot, '68.0%', 'the dot stands where the temperature now is between the low and the high');
  assert.ok(result.noWeather, 'no weather: no row');
  assert.deepEqual([result.live.groundImage, result.live.fit, result.live.egg, result.live.ground], ['none', 'contain', false, ''], 'a logo lies whole on a plain ground, with no record drawn under it');
  assert.equal(result.live.progress, 'hidden', 'a live stream has no progress');
  assert.equal(result.twelve.clock, result.twelve.expected, 'another time zone and a 12-hour profile');
  assert.ok(result.twelve.period, 'a 12-hour clock says AM or PM');
  assert.deepEqual([result.song.title, result.song.artist, result.song.firstLine, result.song.clock, result.song.cover, result.song.progress], ['Blue Lake', 'First Band', 'plain one', false, 'plain', 'hidden'], 'a station that names its song shows the song and its lyrics');
  assert.deepEqual([result.back.cover, result.back.sleeves, result.back.picture, result.back.progress], ['stack', true, false, 'visible'], 'music brings the sleeves and the bar back');
  assert.deepEqual(result.back.stack, [result.a, null, null], 'the station logo never went under the stack');
  await done(page);
});

test('a station without a logo shows the egg with waves; a Cast screen speaks the language of Home Assistant', async () => {
  const cast = 'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 CrKey/1.56.500000';
  const page = await open('', undefined, { userAgent: cast });
  const result = await page.evaluate(`(async () => {
    t.push({ type: 'lyrics', key: 'radio|x', status: 'radio' });
    t.state({ track: { key: 'radio|x', title: 'X', artist: '', album: '', radio: true, artwork: { state: 'none', url: null } }, session: { position: 0 } });
    await t.sleep(700);
    const shown = (selector) => getComputedStyle(t.q(selector)).display !== 'none';
    return { cover: t.q('.stage').dataset.cover, egg: shown('.station'), waves: Boolean(t.q('.station svg .wave')), sleeves: shown('.cover'), onAir: t.q('.caption').textContent, period: t.q('.clock .period').textContent, hours: t.q('.clock .hours').textContent };
  })()`);
  assert.deepEqual([result.cover, result.egg, result.waves, result.sleeves], ['plain', true, true, false], 'the egg takes the place of the logo, even on a card that draws sleeves');
  assert.equal(result.onAir, 'Пряма трансляція', 'Home Assistant speaks Ukrainian, the Cast user has no profile');
  assert.deepEqual([result.period, result.hours.length], ['', 2], 'and Ukraine counts 24 hours');
  await page.close();
});

test('a logo drawn for a dark ground gets a dark ground, and one drawn for a light ground a light one', async () => {
  const page = await open('');
  const result = await page.evaluate(`(async () => {
    const logo = (colour) => 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><text x="100" y="70" font-size="60" font-family="Arial" font-weight="700" text-anchor="middle" fill="' + colour + '">ROKS</text></svg>');
    const grounds = [];
    for (const [name, colour] of [['white', '#fff'], ['black', '#111'], ['grey', '#888']]) {
      t.push({ type: 'lyrics', key: 'radio|' + name, status: 'radio' });
      t.state({ track: { key: 'radio|' + name, title: name, artist: '', album: '', radio: true, artwork: { state: 'ready', url: logo(colour) } }, session: { position: 0 } });
      await t.sleep(700);
      grounds.push([t.q('.art-box').dataset.ground, getComputedStyle(t.q('.art-box')).backgroundColor, getComputedStyle(t.q('.art')).paddingTop !== '0px']);
    }
    return grounds;
  })()`);
  assert.deepEqual(result, [['dark', 'rgb(27, 28, 32)', true], ['light', 'rgb(241, 242, 244)', true], ['plain', 'rgb(13, 14, 16)', true]], 'grey keeps the ground of the theme');
  await done(page);
});

test('no lyrics, radio or not: the ambient screen with the clock and the weather, built once and never blinking', async () => {
  const page = await open('lang=uk');
  const result = await page.evaluate(`(async () => {
    const weather = { entity: 'weather.home', condition: 'sunny', temperature: 21, unit: '°C', low: 12, high: 24 };
    t.push({ type: 'lyrics', key: 'a', status: 'not_found' });
    t.state({ track: t.track('A'), session: { position: 0 }, weather });
    await t.sleep(700);
    const clock = t.q('.ambient .clock');
    const first = { status: t.seen().status, weather: Boolean(t.q('.ambient .wx-now')), eggs: t.all('.lyrics-body svg').filter((svg) => !svg.closest('.wx') && svg.getBoundingClientRect().width > 0).length, sheets: t.seen().sheets };
    const hidden = [];
    let watching = true;
    const watch = () => { if (!watching) return; hidden.push(t.q('.ambient').hidden); requestAnimationFrame(watch); };
    requestAnimationFrame(watch);
    t.state({ track: t.track('B'), session: { position: 0 }, weather });
    await t.sleep(2600);
    const searching = t.seen().status;
    t.push({ type: 'lyrics', key: 'b', status: 'not_found' });
    await t.sleep(400);
    watching = false;
    const second = { title: t.seen().title, status: t.seen().status, same: t.q('.ambient .clock') === clock };
    t.lyrics('c', t.lines(['charlie one']));
    t.state({ track: t.track('C'), session: { position: 2 }, weather });
    await t.sleep(1600);
    return { first, searching, second, blinked: hidden.some(Boolean), lyrics: { line: t.seen().firstLine, ambient: t.q('.ambient').hidden } };
  })()`);
  assert.equal(result.first.status, 'Лірику не знайдено');
  assert.ok(result.first.weather, 'the weather is there for a song as well');
  assert.deepEqual([result.first.eggs, result.first.sheets], [0, 0], 'no egg on a full screen and no sheet: the ambient screen alone');
  assert.match(result.searching, /Шукаю лірику/);
  assert.deepEqual([result.second.title, result.second.status, result.second.same], ['Song B', 'Лірику не знайдено', true], 'the same clock went on through the change');
  assert.equal(result.blinked, false, 'the ambient screen never disappeared between two tracks without lyrics');
  assert.deepEqual([result.lyrics.line, result.lyrics.ambient], ['charlie one', true], 'lyrics take its place');
  await done(page);
});

test('the column card among other cards shows the egg and the status, without the clock and the weather', async () => {
  const page = await open('lang=uk&mode=column');
  const result = await page.evaluate(`(async () => {
    const weather = { entity: 'weather.home', condition: 'sunny', temperature: 21, unit: '°C', low: 12, high: 24 };
    t.push({ type: 'lyrics', key: 'a', status: 'not_found' });
    t.state({ track: t.track('A'), session: { position: 0 }, weather });
    await t.sleep(700);
    const shown = (selector) => getComputedStyle(t.q(selector)).display !== 'none';
    const caption = getComputedStyle(t.q('.caption'));
    const missing = { layout: t.q('.stage').dataset.layout, status: t.seen().status, clock: shown('.ambient .clock'), weather: shown('.ambient .weather'), egg: shown('.ambient .icon') && t.q('.ambient .icon svg').getBoundingClientRect().width > 0, upper: caption.textTransform, size: parseFloat(caption.fontSize) };
    t.state({ track: t.track('B'), session: { position: 0 }, weather });
    await t.sleep(2600);
    return { missing, searching: { status: t.seen().status, lens: Boolean(t.q('.ambient .icon .lens')) } };
  })()`);
  assert.deepEqual([result.missing.layout, result.missing.status, result.missing.clock, result.missing.weather, result.missing.egg, result.missing.upper], ['column', 'Лірику не знайдено', false, false, true, 'none']);
  assert.ok(result.missing.size >= 16, 'a readable status: ' + result.missing.size);
  assert.match(result.searching.status, /Шукаю лірику/);
  assert.ok(result.searching.lens, 'the egg with the magnifier while searching');
  await done(page);
});

test('plain lyrics: a readable size, and pages that turn in the pace of the song when the text is long', async () => {
  const page = await open('lang=uk');
  const result = await page.evaluate(`(async () => {
    const long = Array.from({ length: 60 }, (_, index) => ({ x: 'a plain line of the song number ' + (index + 1) }));
    t.lyrics('a', long, { synced: false, duration: 40 });
    t.state({ track: t.track('A'), session: { position: 0, duration: null, state: 'playing' } });
    await t.sleep(900);
    const sheet = t.q('.sheet');
    const size = parseFloat(getComputedStyle(t.q('.unsynced .line')).fontSize);
    const pages = t.all('.pager span').length;
    const start = { paged: sheet.classList.contains('paged'), size, pages, on: t.all('.pager span').findIndex((dot) => dot.classList.contains('on')), shift: getComputedStyle(t.q('.lines')).getPropertyValue('--page-shift').trim() };
    const box = sheet.getBoundingClientRect();
    const swipe = (from, to) => {
      sheet.dispatchEvent(new PointerEvent('pointerdown', { clientX: from, clientY: box.top + 100, bubbles: true }));
      sheet.dispatchEvent(new PointerEvent('pointerup', { clientX: to, clientY: box.top + 100, bubbles: true }));
    };
    swipe(box.left + 300, box.left + 100);
    await t.sleep(100);
    const swiped = t.all('.pager span').findIndex((dot) => dot.classList.contains('on'));
    const fresh = Array.from({ length: 60 }, (_, index) => ({ x: 'another plain line ' + (index + 1) }));
    t.lyrics('b', fresh, { synced: false });
    t.state({ track: t.track('B'), session: { position: 30, duration: 60, state: 'playing' } });
    await t.sleep(1800);
    const paced = t.all('.pager span').findIndex((dot) => dot.classList.contains('on'));
    t.lyrics('c', [{ x: 'only one' }, { x: 'and two' }], { synced: false });
    t.state({ track: t.track('C'), session: { position: 0, duration: 60 } });
    await t.sleep(1800);
    const short = { paged: t.q('.sheet').classList.contains('paged'), size: parseFloat(getComputedStyle(t.q('.unsynced .line')).fontSize), pager: Boolean(t.q('.pager:not([hidden])')) };
    return { start, swiped, paced, pagesB: t.all('.pager span').length, short };
  })()`);
  assert.ok(result.start.paged, 'sixty lines do not fit: pages');
  assert.ok(result.start.size >= 23, 'never smaller than a readable size: ' + result.start.size);
  assert.ok(result.start.pages >= 2, 'more than one page: ' + result.start.pages);
  assert.equal(result.start.on, 0, 'the song has just started: the first page');
  assert.equal(result.swiped, 1, 'a swipe to the left turns to the next page');
  assert.ok(result.paced >= 1, 'halfway through the song the pages have moved on: ' + result.paced);
  assert.equal(result.short.paged, false);
  assert.equal(result.short.pager, false);
  assert.ok(result.short.size > result.start.size, 'a short text is larger: ' + result.short.size);
  await done(page);
});

test('the name of a station that does not name its song stands in the middle between the cover and the buttons', async () => {
  const page = await open('lang=uk');
  const result = await page.evaluate(`(async () => {
    t.push({ type: 'lyrics', key: 'radio|x', status: 'radio' });
    t.state({ track: { key: 'radio|x', title: 'Radio ROKS', artist: '', album: '', radio: true, artwork: { state: 'ready', url: t.cover('R', '#246') } }, session: { position: 0 } });
    await t.sleep(800);
    const area = t.q('.now-playing').getBoundingClientRect();
    const text = t.q('.name-box.song .name-text').getBoundingClientRect();
    return { area: (area.top + area.bottom) / 2, text: (text.top + text.bottom) / 2, size: parseFloat(t.q('.name-box.song .name-text').style.fontSize), performer: getComputedStyle(t.q('.name-box.performer')).display };
  })()`);
  assert.ok(Math.abs(result.area - result.text) <= 4, 'centred: ' + result.area + ' / ' + result.text);
  assert.equal(result.performer, 'none');
  await done(page);
});

test('a song on a station: no badge saying that it cannot be synchronised', async () => {
  const page = await open('lang=uk');
  const result = await page.evaluate(`(async () => {
    t.lyrics('band|song', [{ x: 'plain one' }], { synced: false, note: { code: 'duration_unknown' } });
    t.state({ track: { key: 'band|song', title: 'Song', artist: 'Band', album: 'Funky Radio', radio: true, artwork: { state: 'none', url: null } }, session: { position: 0 } });
    await t.sleep(800);
    const radio = t.seen().badge;
    t.lyrics('a', [{ x: 'plain one' }], { synced: false, note: { code: 'duration_unknown' } });
    t.state({ track: t.track('A'), session: { position: 0 } });
    await t.sleep(1800);
    return { radio, song: t.seen().badge };
  })()`);
  assert.equal(result.radio, '');
  assert.ok(result.song, 'a song that is not on a station still says it');
  await done(page);
});

test('with reduced motion the clock of a station does not blink', async () => {
  const page = await open('lang=uk');
  await page.emulateReducedMotion(true);
  const result = await page.evaluate(`(async () => {
    t.push({ type: 'lyrics', key: 'radio|x', status: 'radio' });
    t.state({ track: { key: 'radio|x', title: 'X', artist: '', album: '', radio: true, artwork: { state: 'none', url: null } }, session: { position: 0 } });
    await t.sleep(700);
    return getComputedStyle(t.q('.clock .colon')).animationName;
  })()`);
  assert.equal(result, 'none');
  await done(page);
});

test('layouts: automatic by width, the lyrics-only card, and the editor form', async () => {
  const page = await open('mode=auto', { width: 1400, height: 800 });
  const wide = await page.evaluate(`(async () => { t.state({ track: t.track('A') }); await t.sleep(400); return t.q('.stage').dataset.layout; })()`);
  await page.resize(700, 500);
  await sleep(300);
  const compact = await page.evaluate(`t.q('.stage').dataset.layout`);
  await page.resize(420, 500);
  await sleep(300);
  const column = await page.evaluate(`[t.q('.stage').dataset.layout, getComputedStyle(t.q('.side')).display, t.q('.stage').style.height]`);
  const form = await page.evaluate(`(() => {
    const names = (schema) => schema.map((field) => field.schema ? [field.name, field.type, names(field.schema)] : field.name);
    const display = customElements.get('nest-lyric-display').getConfigForm();
    const lyrics = customElements.get('nest-lyric-panel-card').getConfigForm();
    let rejected = false;
    try { display.assertConfig({ lyrics: 'x' }); } catch (error) { rejected = true; }
    display.assertConfig({ entity: 'media_player.a', lyrics: { show_mode: false } });
    return { display: names(display.schema), lyrics: names(lyrics.schema), label: display.computeLabel({ name: 'theme' }), rejected,
      grid: [customElements.get('nest-lyric-display').prototype.getGridOptions(), customElements.get('nest-lyric-display').getStubConfig({}, ['light.a', 'media_player.b'])] };
  })()`);
  assert.equal(wide, 'wide');
  assert.equal(compact, 'compact');
  assert.deepEqual(column, ['column', 'none', '320px']);
  assert.deepEqual(form.display, ['zone_entity', 'entity', ['', 'grid', ['display_mode', 'theme']], 'card_height', 'cover_style', 'controls', 'language', 'show_mode'], 'no expanders');
  assert.deepEqual(form.lyrics, ['entity', ['', 'grid', ['display_mode', 'theme']], 'card_height', 'language', 'show_mode']);
  assert.equal(form.label, 'Theme');
  assert.ok(form.rejected);
  assert.deepEqual(form.grid, [{ columns: 12, rows: 'auto', min_columns: 6 }, { entity: 'media_player.b' }]);
  await done(page);

  const lyricsOnly = await open('tag=nest-lyric-panel-card&mode=&width=400');
  const card = await lyricsOnly.evaluate(`(async () => {
    t.lyrics('a', t.lines(['one', 'two']));
    t.state({ track: t.track('A'), session: { position: 2, state: 'paused' } });
    await t.sleep(700);
    const invalid = (config, tag) => { try { document.createElement(tag).setConfig(config); return false; } catch (error) { return true; } };
    return {
      layout: t.q('.stage').dataset.layout, side: getComputedStyle(t.q('.side')).display, height: t.q('.stage').getBoundingClientRect().height,
      radius: getComputedStyle(t.q('.lyrics')).borderTopLeftRadius, target: t.connection.subscriptions[0].message.target, line: t.seen().active,
      invalid: [invalid({}, 'nest-lyric-display'), invalid({ zone_entity: 'sensor.x' }, 'nest-lyric-panel-card'), invalid({ zone_entity: 'sensor.x' }, 'nest-lyric-display')],
    };
  })()`);
  assert.deepEqual([card.layout, card.side, card.height, card.target, card.line], ['column', 'none', 320, 'media_player.single', 'one']);
  assert.notEqual(card.radius, '0px', 'the column card keeps its card look');
  assert.deepEqual(card.invalid, [true, true, false]);
  await done(lyricsOnly);
});

test('with reduced motion the track still changes', async () => {
  const page = await open();
  await page.emulateReducedMotion(true);
  const result = await page.evaluate(`(async () => {
    ${START}
    t.lyrics('b', t.lines(['bravo one']));
    t.state({ track: t.track('B'), session: { position: 0 } });
    await t.sleep(700);
    return t.seen();
  })()`);
  assert.deepEqual([result.title, result.firstLine, result.sheets], ['Song B', 'bravo one', 1]);
  await done(page);
});

test('a Cast screen with an outdated card reloads itself once', async () => {
  const cast = 'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 CrKey/1.56.500000';
  const page = await open('', undefined, { userAgent: cast });
  const idle = `t.push({ type: 'state', version: '99.0.0', now: Date.now() / 1000, session: null, track: null, next: null, settings: {} })`;
  const outdated = `t.state({ version: '99.0.0' })`;
  await page.evaluate(`(() => { window.marker = 'first load'; ${idle}; })()`);
  await sleep(1200);
  assert.equal(await page.evaluate('window.marker'), 'first load', 'an idle screen is left alone: nothing would show the panel again');
  await page.evaluate(outdated);
  await sleep(1500);
  for (let attempt = 0; attempt < 50 && !(await page.evaluate('window.ready === true')); attempt++) await sleep(50);
  assert.equal(await page.evaluate('window.marker === undefined'), true, 'the page was loaded again once music plays');
  await page.evaluate(`(() => { window.marker = 'second load'; ${outdated}; })()`);
  await sleep(1200);
  assert.equal(await page.evaluate('window.marker'), 'second load', 'it does not reload in a loop when the versions still differ');
  await page.close();
});
