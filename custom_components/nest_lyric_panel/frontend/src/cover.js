/**
 * The cover as record sleeves, drawn on one canvas.
 *
 * Everything is measured in the units of the 338 px cover box of a Nest Hub and
 * drawn at the real pixels of the screen, so it is sharp at any size. A drawing
 * happens only when a cover, the history or the size changes; between those the
 * canvas is a finished picture.
 */

const BOX = 338;
/** Room around the box for shadows, in the same units. */
export const BLEED = 30;
export const CANVAS_UNITS = BOX + 2 * BLEED;

/** How many previous covers each style shows. */
export const HISTORY = { stack: 3, sleeve: 2, plain: 0 };

const STYLES = {
  stack: {
    top: { x: 24, y: 24, size: 290, radius: 2, rotate: -1 },
    backs: [
      { dx: 7, dy: -6, rotate: 2.6, dim: 0.25 },
      { dx: -8, dy: 3, rotate: -4.2, dim: 0.4 },
      { dx: 4, dy: 5, rotate: 7, dim: 0.55 },
    ],
    wear: true,
  },
  sleeve: {
    top: { x: 2, y: 14, size: 298, radius: 3, rotate: 0 },
    backs: [
      { dy: 6, scaleX: 0.97, dim: 0.4 },
      { dy: 12, scaleX: 0.94, dim: 0.62 },
    ],
    // The record looks 36 units out of the sleeve.
    disc: { x: 194, y: 163, radius: 142 },
  },
};

const BLANK = { dark: ['#303136', '#232427'], light: ['#d6d2c8', '#e6e3dc'] };
const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];

// -- paper textures: the same noise the design uses, kept as two small images --

const svg = (size, body) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">${body}</svg>`)}`;
const TEXTURES = {
  grain: { size: 200, url: svg(200, '<filter id="n"><feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="2" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter><rect width="200" height="200" filter="url(#n)"/>') },
  blot: { size: 220, url: svg(220, '<filter id="b"><feTurbulence type="fractalNoise" baseFrequency=".035" numOctaves="3" seed="4" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 2.6 0 0 0 -.75"/></filter><rect width="220" height="220" filter="url(#b)"/>') },
};
let texturesReady = false;
let texturesAsked = false;
const waiting = new Set();

/** Load the textures once; `onReady` is called when a drawing made earlier should be repeated. */
export function loadTextures(onReady) {
  if (texturesReady) return;
  waiting.add(onReady);
  if (texturesAsked) return;
  texturesAsked = true;
  let pending = 0;
  for (const texture of Object.values(TEXTURES)) {
    pending += 1;
    const image = new Image();
    const settle = (loaded) => {
      if (loaded) texture.image = image;
      pending -= 1;
      if (pending) return;
      texturesReady = true;
      for (const callback of waiting) callback();
      waiting.clear();
    };
    image.onload = () => settle(true);
    image.onerror = () => settle(false);
    image.src = texture.url;
  }
}

export function forgetWaiting(onReady) {
  waiting.delete(onReady);
}

// -- drawing helpers ------------------------------------------------------

const rgba = (colour, alpha) => `rgba(${colour[0]},${colour[1]},${colour[2]},${alpha})`;

/**
 * Colour stops the way CSS blends them (premultiplied), which a canvas does not
 * do by itself: without this a fade from black to white passes through grey.
 * @param {CanvasGradient} gradient
 * @param {Array<[number, number[], number]>} stops offset, colour, alpha
 */
function addStops(gradient, stops) {
  for (let index = 0; index < stops.length; index++) {
    const [offset, colour, alpha] = stops[index];
    gradient.addColorStop(offset, rgba(colour, alpha));
    const next = stops[index + 1];
    if (!next || next[0] === offset || (next[2] === alpha && String(next[1]) === String(colour))) continue;
    for (let step = 1; step < 6; step++) {
      const t = step / 6;
      const a = alpha + (next[2] - alpha) * t;
      const mixed = colour.map((value, channel) => (a ? Math.round((value * alpha * (1 - t) + next[1][channel] * next[2] * t) / a) : next[1][channel]));
      gradient.addColorStop(offset + (next[0] - offset) * t, rgba(mixed, a));
    }
  }
}

function roundedRect(context, x, y, width, height, radius) {
  context.beginPath();
  context.moveTo(x + radius, y);
  context.arcTo(x + width, y, x + width, y + height, radius);
  context.arcTo(x + width, y + height, x, y + height, radius);
  context.arcTo(x, y + height, x, y, radius);
  context.arcTo(x, y, x + width, y, radius);
  context.closePath();
}

/** Like `object-fit: cover`. */
function drawFitted(context, image, size) {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  if (!width || !height || width === height) {
    context.drawImage(image, 0, 0, size, size);
    return;
  }
  const side = Math.min(width, height);
  context.drawImage(image, (width - side) / 2, (height - side) / 2, side, side, 0, 0, size, size);
}

function linear(context, x0, y0, x1, y1, stops) {
  const gradient = context.createLinearGradient(x0, y0, x1, y1);
  addStops(gradient, stops);
  return gradient;
}

/** A texture as a pattern that keeps its design size but uses every pixel of the screen. */
function pattern(context, texture, scale) {
  if (!texture.image) return null;
  const pixels = Math.max(1, Math.round(texture.size * scale));
  if (!texture.tile || texture.tile.width !== pixels) {
    const tile = document.createElement('canvas');
    tile.width = pixels;
    tile.height = pixels;
    tile.getContext('2d').drawImage(texture.image, 0, 0, pixels, pixels);
    texture.tile = tile;
  }
  const fill = context.createPattern(texture.tile, 'repeat');
  if (fill.setTransform) fill.setTransform(new DOMMatrix().scale(texture.size / pixels));
  return fill;
}

const paperLayers = new Map();

/**
 * Worn paper, built once per size and then reused.
 * "wear" is for the cover on top: scuffed edges, the ring a record leaves and grain.
 * "edges" is the scuffed edges alone, for the sleeves behind it.
 */
function paper(kind, size, scale) {
  const pixels = Math.round(size * scale);
  const cached = paperLayers.get(kind);
  if (cached && cached.width === pixels && cached.ready === texturesReady) return cached;
  const layer = document.createElement('canvas');
  layer.width = pixels;
  layer.height = pixels;
  layer.ready = texturesReady;
  const context = layer.getContext('2d');
  context.scale(scale, scale);
  const edge = [[0, WHITE, 0.34], [1, WHITE, 0]];
  for (const [x0, y0, x1, y1] of [[0, size, 0, size - 3], [0, 0, 0, 3], [size, 0, size - 3, 0], [0, 0, 3, 0]]) {
    context.fillStyle = linear(context, x0, y0, x1, y1, edge);
    context.fillRect(0, 0, size, size);
  }
  if (kind === 'wear') {
    const ring = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    addStops(ring, [[0.87, WHITE, 0], [0.9, WHITE, 0.24], [0.93, WHITE, 0.08], [0.96, WHITE, 0]]);
    context.fillStyle = ring;
    context.fillRect(0, 0, size, size);
  }
  const blot = pattern(context, TEXTURES.blot, scale);
  if (blot) {
    context.globalCompositeOperation = 'destination-in';
    context.fillStyle = blot;
    context.fillRect(0, 0, size, size);
  }
  const grain = kind === 'wear' ? pattern(context, TEXTURES.grain, scale) : null;
  if (grain) {
    context.globalCompositeOperation = 'overlay';
    context.globalAlpha = 0.5;
    context.fillStyle = grain;
    context.fillRect(0, 0, size, size);
  }
  paperLayers.set(kind, layer);
  return layer;
}

/** A shadow like CSS `box-shadow`: it turns with the sleeve, which canvas shadows do not. */
function shadow(context, scale, angle, offsetY, blur, alpha) {
  context.shadowColor = rgba(BLACK, alpha);
  context.shadowBlur = blur * scale;
  context.shadowOffsetX = -Math.sin(angle) * offsetY * scale;
  context.shadowOffsetY = Math.cos(angle) * offsetY * scale;
}

/**
 * One sleeve. The context is moved so that the sleeve's top left corner is at 0, 0.
 * @param {object} sleeve position and look
 * @param {HTMLImageElement|null} image the cover, or null for a plain sleeve
 */
function drawSleeve(context, scale, sleeve, image, blank, isTop) {
  const { size, radius } = sleeve;
  const angle = ((sleeve.rotate || 0) * Math.PI) / 180;
  context.save();
  context.translate(sleeve.x + size / 2, sleeve.y + size / 2);
  context.rotate(angle);
  context.scale(sleeve.scaleX || 1, 1);
  context.translate(-size / 2, -size / 2);

  context.fillStyle = '#1a1a1a';
  for (const [offsetY, blur, alpha] of isTop ? [[10, 24, 0.45], [2, 3, 0.5]] : [[2, 6, 0.6]]) {
    shadow(context, scale, angle, offsetY, blur, alpha);
    roundedRect(context, 0, 0, size, size, radius);
    context.fill();
  }
  context.shadowColor = 'transparent';
  context.fillStyle = rgba(WHITE, isTop ? 0.08 : sleeve.edges ? 0.18 : 0.07);
  roundedRect(context, -1, -1, size + 2, size + 2, radius + 1);
  context.fill();

  roundedRect(context, 0, 0, size, size, radius);
  context.clip();
  if (image) {
    context.fillStyle = '#1a1a1a';
    context.fillRect(0, 0, size, size);
    drawFitted(context, image, size);
  } else {
    context.fillStyle = linear(context, 0, 0, size, size, [[0, hex(blank[0]), 1], [1, hex(blank[1]), 1]]);
    context.fillRect(0, 0, size, size);
    if (isTop) {
      // An empty sleeve with the round window that shows the record inside.
      const hole = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      addStops(hole, [[0, hex('#8d9096'), 1], [0.08, hex('#8d9096'), 1], [0.086, hex('#0d0d0d'), 1], [0.31, hex('#0d0d0d'), 1], [0.316, BLACK, 0.4], [0.33, BLACK, 0.4], [0.336, BLACK, 0]]);
      context.fillStyle = hole;
      context.fillRect(0, 0, size, size);
    }
  }
  if (sleeve.dim) {
    context.fillStyle = rgba(BLACK, sleeve.dim);
    context.fillRect(0, 0, size, size);
  }
  if (sleeve.edges && sleeve.paper) {
    // On black, dark covers would vanish: a scuffed light edge keeps each sleeve visible.
    context.drawImage(paper('edges', size, scale), 0, 0, size, size);
  }
  if (isTop) {
    if (sleeve.wear && sleeve.paper) {
      context.globalAlpha = 0.6;
      context.drawImage(paper('wear', size, scale), 0, 0, size, size);
      context.globalAlpha = 1;
    }
    // The spine on the left and the opening on the right.
    context.fillStyle = linear(context, 0, 0, 6, 0, [[0, BLACK, 0.3], [2 / 6, WHITE, 0.1], [1, WHITE, 0]]);
    context.fillRect(0, 0, 6, size);
    context.fillStyle = linear(context, size, 0, size - 7, 0, [[0, BLACK, 0.42], [3 / 7, BLACK, 0.12], [1, BLACK, 0]]);
    context.fillRect(size - 7, 0, 7, size);
  }
  context.restore();
}

const hex = (colour) => [1, 3, 5].map((index) => parseInt(colour.slice(index, index + 2), 16));

/** The edge of the record that looks out of the sleeve. */
function drawDisc(context, disc) {
  const { x, y, radius } = disc;
  context.save();
  context.beginPath();
  context.arc(x, y, radius + 1, 0, 2 * Math.PI);
  context.fillStyle = rgba(WHITE, 0.13);
  context.fill();
  context.beginPath();
  context.arc(x, y, radius, 0, 2 * Math.PI);
  context.clip();
  // Grooves: only the part outside the sleeve is ever visible, so only that part is drawn.
  const inner = radius - 48;
  const span = radius - inner;
  const grooves = context.createRadialGradient(x, y, inner, x, y, radius);
  for (let ring = Math.ceil(inner / 1.6); ring * 1.6 < radius - 3; ring++) grooves.addColorStop((ring * 1.6 - inner) / span, ring % 2 ? '#262626' : '#151515');
  // The smooth run-in at the very edge.
  grooves.addColorStop((span - 3) / span, '#101010');
  grooves.addColorStop(1, '#1c1c1c');
  context.fillStyle = grooves;
  context.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
  // The quiet gaps between tracks.
  context.strokeStyle = rgba(WHITE, 0.07);
  context.lineWidth = 1.2;
  for (const gap of [13, 25]) {
    context.beginPath();
    context.arc(x, y, radius - gap, 0, 2 * Math.PI);
    context.stroke();
  }
  if (context.createConicGradient) {
    const sheen = context.createConicGradient(((35 - 90) * Math.PI) / 180, x, y);
    addStops(sheen, [[0, WHITE, 0], [0.06, WHITE, 0], [0.1, WHITE, 0.3], [0.15, WHITE, 0], [0.2, WHITE, 0], [0.24, WHITE, 0.12], [0.29, WHITE, 0], [0.5, WHITE, 0], [0.6, WHITE, 0.2], [0.66, WHITE, 0], [1, WHITE, 0]]);
    context.fillStyle = sheen;
    context.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
  }
  context.restore();
}

/**
 * Draw the whole cover box.
 * @param {HTMLCanvasElement} canvas already sized in screen pixels
 * @param {{style: 'stack'|'sleeve', theme: 'dark'|'light', cover: HTMLImageElement|null, history: Array<HTMLImageElement|null>, paper: boolean}} what
 *   `paper` adds the worn paper; a first drawing may leave it out and add it in a second pass.
 */
export function drawCover(canvas, { style, theme, cover, history, paper: withPaper = true }) {
  const look = STYLES[style];
  const context = canvas.getContext('2d');
  const scale = canvas.width / CANVAS_UNITS;
  const blank = BLANK[theme] || BLANK.light;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.setTransform(scale, 0, 0, scale, BLEED * scale, BLEED * scale);
  for (let index = look.backs.length - 1; index >= 0; index--) {
    const back = look.backs[index];
    drawSleeve(context, scale, { ...look.top, rotate: back.rotate, scaleX: back.scaleX, dim: back.dim, x: look.top.x + (back.dx || 0), y: look.top.y + (back.dy || 0), radius: 2, edges: theme === 'dark', paper: withPaper }, history[index] || null, blank, false);
  }
  if (look.disc) drawDisc(context, look.disc);
  drawSleeve(context, scale, { ...look.top, wear: look.wear, paper: withPaper }, cover, blank, true);
}
