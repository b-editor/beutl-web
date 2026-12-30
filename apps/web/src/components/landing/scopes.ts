/*
  The waveform and the vectorscope of Beutl, with its own formulas: WaveformControl.cs
  and VectorscopeControl.cs in Beutl.Editor.Components. They draw what is in a film
  of this page at that moment.
*/

type Area = readonly [left: number, top: number, width: number, height: number];

/** What both scopes measure: every eighth pixel of a 1080p picture, not blended with the ones beside it. */
const WIDTH = 240;
const HEIGHT = 135;

let sampler: CanvasRenderingContext2D | null = null;
let sampled = { film: null as HTMLVideoElement | null, at: -1, pixels: new Uint8ClampedArray() };

/**
 * The picture is made small on the GPU, and only that is read back. A canvas that is
 * kept for reading takes the whole frame of the film first, which stalls Safari.
 */
function sample(film: HTMLVideoElement, area: Area): Uint8ClampedArray {
  if (sampled.film === film && sampled.at === film.currentTime) return sampled.pixels;
  if (!sampler) {
    sampler = document.createElement("canvas").getContext("2d");
    if (!sampler) return sampled.pixels;
    sampler.canvas.width = WIDTH;
    sampler.canvas.height = HEIGHT;
    sampler.imageSmoothingEnabled = false;
  }
  sampler.drawImage(film, ...area, 0, 0, WIDTH, HEIGHT);
  const { data } = sampler.getImageData(0, 0, WIDTH, HEIGHT);
  sampled = { film, at: film.currentTime, pixels: data };
  return data;
}

const falloff = (distance: number) => 1 / (1 + distance ** 2 + 0.5 * distance ** 4);

/** The height of the plot in the app. */
const LEVELS = 230;
const GAIN = 10;
/** How far a sample shines above and below its level. */
const THICKNESS = 5;
const REACH = THICKNESS * 3;
const KERNEL = Array.from({ length: 2 * REACH + 1 }, (_, i) => falloff((i - REACH) / THICKNESS));
/** The color of each channel, by row, and of the lines at every quarter. */
const RED = [1, 0.25, 0.25];
const GREEN = [0.25, 1, 0.35];
const BLUE = [0.35, 0.6, 1];
const GRID = [0.08, 0.08, 0.09];
const LINES = Array.from({ length: LEVELS }, (_, level) => {
  const line = (at: number) => falloff((Math.abs((level + 0.5) / LEVELS - at) * LEVELS) / 0.75);
  const strength = 0.35 * line(1) + 0.25 * line(0.75) + 0.3 * line(0.5) + 0.25 * line(0.25);
  return (strength + 0.35 * line(0)) * 0.12;
});

/** Every column of the picture as a column of light: the brighter a pixel, the higher. */
export function drawWaveform(
  context: CanvasRenderingContext2D,
  film: HTMLVideoElement,
  area: Area,
): void {
  const pixels = sample(film, area);
  const sums = new Float32Array(WIDTH * LEVELS * 3);
  for (let i = 0, count = pixels.length / 4; i < count; i++) {
    const column = (i % WIDTH) * LEVELS * 3;
    for (let channel = 0; channel < 3; channel++) {
      const center = Math.round((1 - pixels[i * 4 + channel] / 255) * LEVELS);
      const last = Math.min(LEVELS - 1, center + REACH);
      for (let level = Math.max(0, center - REACH); level <= last; level++) {
        sums[column + level * 3 + channel] += KERNEL[level - center + REACH];
      }
    }
  }

  const image = new ImageData(WIDTH, LEVELS);
  const tone = (sum: number) => {
    const light = (sum * GAIN) / HEIGHT;
    return light / (1 + light * 0.5);
  };
  for (let column = 0; column < WIDTH; column++) {
    for (let level = 0; level < LEVELS; level++) {
      const at = (column * LEVELS + level) * 3;
      const r = tone(sums[at]);
      const g = tone(sums[at + 1]);
      const b = tone(sums[at + 2]);
      const pixel = (level * WIDTH + column) * 4;
      for (let channel = 0; channel < 3; channel++) {
        const light =
          r * RED[channel] + g * GREEN[channel] + b * BLUE[channel] + LINES[level] * GRID[channel];
        image.data[pixel + channel] = 255 * Math.sqrt(light) * (0.65 + 0.35 * light);
      }
      image.data[pixel + 3] = 255;
    }
  }
  put(context, image);
}

/** The side of the vectorscope in the app. */
const SIDE = 230;
const LIGHT = 180;
const TARGETS = [
  [90, 240, "#f00"],
  [54, 34, "#0f0"],
  [240, 110, "#00f"],
  [166, 16, "#0ff"],
  [202, 222, "#f0f"],
  [16, 146, "#ff0"],
] as const;

/** Every pixel of the picture where its hue and saturation put it, in its own color. */
export function drawVectorscope(
  context: CanvasRenderingContext2D,
  film: HTMLVideoElement,
  area: Area,
): void {
  const pixels = sample(film, area);
  const image = new ImageData(SIDE, SIDE);
  const { data } = image;
  const byte = (value: number) => Math.min(255, Math.max(0, Math.round(value)));
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const cb = byte(-0.11457 * r - 0.38543 * g + 0.5 * b + 128);
    const cr = byte(0.5 * r - 0.45415 * g - 0.04585 * b + 128);
    const x = Math.floor((cb * (SIDE - 1)) / 255);
    const y = Math.floor(((255 - cr) * (SIDE - 1)) / 255);
    const at = (y * SIDE + x) * 4;
    const first = data[at + 3] < LIGHT;
    for (let channel = 0; channel < 3; channel++) {
      const value = pixels[i + channel];
      data[at + channel] = first
        ? value
        : Math.min(255, data[at + channel] + (value * LIGHT) / 255);
    }
    data[at + 3] = first ? LIGHT : 255;
  }

  const { width, height } = context.canvas;
  context.clearRect(0, 0, width, height);
  context.fillStyle = "#050506";
  context.fillRect(0, 0, width, height);
  context.save();
  context.scale(width / SIDE, height / SIDE);
  const center = SIDE / 2;
  const radius = center - 6;
  const stroke = (color: string, path: () => void) => {
    context.strokeStyle = color;
    context.lineWidth = 1.5;
    context.beginPath();
    path();
    context.stroke();
  };
  stroke("rgb(40 40 40 / 63%)", () => {
    context.moveTo(0, center);
    context.lineTo(SIDE, center);
    context.moveTo(center, 0);
    context.lineTo(center, SIDE);
    context.moveTo(center + radius, center);
    context.arc(center, center, radius, 0, 2 * Math.PI);
  });
  stroke("rgb(30 30 30 / 47%)", () => context.arc(center, center, radius * 0.75, 0, 2 * Math.PI));
  context.globalAlpha = LIGHT / 255;
  for (const [cb, cr, color] of TARGETS) {
    const x = (cb * (SIDE - 1)) / 255;
    const y = ((255 - cr) * (SIDE - 1)) / 255;
    stroke(color, () => context.rect(x - 4, y - 4, 8, 8));
  }
  context.restore();
  put(context, image);
}

let buffer: CanvasRenderingContext2D | null = null;

/** Over what is there, as large as the canvas. */
function put(context: CanvasRenderingContext2D, image: ImageData): void {
  buffer ??= document.createElement("canvas").getContext("2d");
  if (!buffer) return;
  buffer.canvas.width = image.width;
  buffer.canvas.height = image.height;
  buffer.putImageData(image, 0, 0);
  context.drawImage(buffer.canvas, 0, 0, context.canvas.width, context.canvas.height);
}
