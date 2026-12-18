/**
 * Which ground a station logo needs. Many logos are a white or a black drawing on a transparent
 * picture, made for one ground only: a white logo on a light card is all but invisible.
 */
const SIDE = 24;
const grounds = new WeakMap();

/**
 * @param {HTMLImageElement|null} image a loaded picture
 * @returns {'dark'|'light'|'plain'|''} dark or light for a light or dark drawing on a transparent
 *   picture, plain for a transparent picture of middle tones, '' for a picture with no transparency
 */
export function logoGround(image) {
  if (!image || !image.naturalWidth) return '';
  if (grounds.has(image)) return grounds.get(image);
  let ground = '';
  try {
    const canvas = document.createElement('canvas');
    canvas.width = SIDE;
    canvas.height = SIDE;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0, SIDE, SIDE);
    ground = groundOf(context.getImageData(0, 0, SIDE, SIDE).data);
  } catch (error) {
    // A picture from another origin cannot be read: it is shown as it is.
    ground = '';
  }
  grounds.set(image, ground);
  return ground;
}

/** The same decision on raw RGBA pixels. */
export function groundOf(pixels) {
  let see = 0;
  let clear = 0;
  let light = 0;
  const count = pixels.length / 4;
  for (let index = 0; index < pixels.length; index += 4) {
    const alpha = pixels[index + 3] / 255;
    if (alpha < 0.9) clear++;
    if (alpha < 0.15) continue;
    see += alpha;
    light += alpha * ((0.2126 * pixels[index] + 0.7152 * pixels[index + 1] + 0.0722 * pixels[index + 2]) / 255);
  }
  // A picture that is mostly opaque (rounded corners, a soft edge) is shown as it is, as wide as it can be.
  if (clear / count < 0.3 || !see) return '';
  const tone = light / see;
  if (tone > 0.62) return 'dark';
  if (tone < 0.38) return 'light';
  return 'plain';
}
