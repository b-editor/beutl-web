import { landingAsset } from "./films";
import { FLOWER_MAP_FRAGMENT, FLOWER_MAP_VERTEX } from "./flower-map-shader";

type Vector = [number, number, number];

/** Where the camera flies and what it looks at, one key per second of the film. */
const CAMERA: Vector[] = [
  [-330, 960, 440],
  [-90, 1000, 440],
  [290, 1120, 440],
  [760, 1440, 430],
  [1330, 1880, 430],
  [1960, 2060, 430],
  [2650, 1880, 440],
  [3250, 1680, 500],
  [3330, 1960, 820],
  [2980, 2720, 1420],
  [2790, 3060, 1760],
  [2755, 3110, 1810],
  [2750, 3125, 1825],
  [2750, 3130, 1830],
  [2750, 3130, 1830],
];
const TARGET: Vector[] = [
  [700, 720, 0],
  [900, 770, 0],
  [1260, 850, 0],
  [1800, 1060, 0],
  [2350, 1260, 0],
  [2960, 1300, 0],
  [3600, 1150, 0],
  [4150, 980, 0],
  [3980, 980, 0],
  [3060, 1010, 0],
  [2730, 1040, 0],
  [2690, 1050, 0],
  [2690, 1050, 0],
  [2690, 1050, 0],
  [2690, 1050, 0],
];
/** The date at a second of the film, in days since March 1. */
const DAYS: [second: number, day: number][] = [
  [0, 13],
  [0.35, 14.4],
  [3, 26.5],
  [4, 31.5],
  [5, 40],
  [6.6, 56],
  [7.6, 63.5],
  [8.6, 70],
];
const LAST_SECOND = 8.6;
/** After this second all of Japan is in view, and only some of the names fit. */
const WHOLE_COUNTRY = 8.4;
const FOCAL_LENGTH = 1.62;

/** Position on the map, height in metres, and the day the cherry trees bloomed in 2026. */
export const TOWNS = [
  { key: "Sapporo", x: 4402, y: 747, height: 21, day: 48 },
  { key: "Kushiro", x: 4756, y: 1326, height: 4, day: 63 },
  { key: "Aomori", x: 3774, y: 1011, height: 4, day: 43 },
  { key: "Akita", x: 3422, y: 1063, height: 9, day: 36 },
  { key: "Sendai", x: 3172, y: 1441, height: 40, day: 30 },
  { key: "Kanazawa", x: 2258, y: 906, height: 9, day: 28 },
  { key: "Nagoya", x: 1972, y: 1182, height: 34, day: 16 },
  { key: "Tokyo", x: 2433, y: 1621, height: 25, day: 18 },
  { key: "Hiroshima", x: 1247, y: 459, height: 7, day: 18 },
  { key: "Osaka", x: 1686, y: 985, height: 31, day: 25 },
  { key: "Kochi", x: 1194, y: 784, height: 6, day: 15 },
  { key: "Fukuoka", x: 809, y: 191, height: 7, day: 23 },
  { key: "Kagoshima", x: 383, y: 518, height: 2, day: 26 },
] as const;
export type Town = (typeof TOWNS)[number]["key"];
const HIDDEN_FROM_AFAR: Town[] = ["Hiroshima", "Akita"];
const NARROW_FROM_AFAR: Town[] = ["Kagoshima", "Osaka", "Tokyo", "Sendai", "Sapporo"];

/** What the reader can change. */
export interface MapValues {
  /** Days since March 1. */
  day: number;
  /** How high 3,800 m stands on the map. One unit is 500 m, so 7.6 would be true to scale. */
  top: number;
  sun: number;
}
export const TRUE_TOP = 7.6;
export const INITIAL_VALUES: MapValues = { day: 14.5, top: 45.6, sun: 0.8 };

function interpolate(value: number, table: number[][], from: number, to: number): number {
  const i = Math.max(
    1,
    table.findIndex((row) => value <= row[from]),
  );
  const end = value > table[table.length - 1][from] ? table.length - 1 : i;
  const [a, b] = [table[end - 1], table[end]];
  const t = Math.min(1, Math.max(0, (value - a[from]) / (b[from] - a[from])));
  return a[to] + (b[to] - a[to]) * t;
}

/** A smooth path near the keys: a uniform cubic B-spline. */
function along(keys: Vector[], second: number): Vector {
  const at = second + 1;
  const point: Vector = [0, 0, 0];
  keys.forEach((key, i) => {
    const x = Math.abs(at - i);
    const weight = x < 1 ? 2 / 3 - x * x + 0.5 * x ** 3 : x < 2 ? (2 - x) ** 3 / 6 : 0;
    for (let axis = 0; axis < 3; axis++) point[axis] += weight * key[axis];
  });
  return point;
}

function loadImage(name: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`could not load ${name}`));
    image.src = landingAsset(`map/${name}.webp`);
  });
}

function compile(gl: WebGL2RenderingContext): WebGLProgram {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, FLOWER_MAP_VERTEX],
    [gl.FRAGMENT_SHADER, FLOWER_MAP_FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("could not create a shader");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader) ?? "could not compile the map");
    }
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return program;
}

/** The measurements, and whether they need smaller copies for the distance. */
const TEXTURES = [
  { uniform: "uHeight", image: "height", mipmap: false },
  { uniform: "uBloomDay", image: "day", mipmap: false },
  { uniform: "uCityLights", image: "light", mipmap: false },
  { uniform: "uNormalX", image: "nx", mipmap: true },
  { uniform: "uNormalY", image: "ny", mipmap: true },
];

/** Draws the map while it is on screen, and lets the date run until the reader takes it. */
export class FlowerMapScene {
  values: MapValues = { ...INITIAL_VALUES };
  /** Set while the reader is in charge of the date. */
  held = false;

  private readonly abort = new AbortController();
  private readonly observers: IntersectionObserver[] = [];
  private readonly uniforms: Record<string, WebGLUniformLocation | null> = {};
  private started = false;
  private visible = false;
  private frame = 0;
  private last = 0;
  private clock = 0;
  private waited = 0;
  /** The second of the film from which the camera looks. */
  private view: number | null = null;
  private dirty = true;
  /** Pixels per CSS pixel. Lowered when the frames take too long. */
  private density = Math.min(window.devicePixelRatio, 1.5);
  private slowFrames = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly gl: WebGL2RenderingContext,
    private readonly names: HTMLElement[],
    private readonly onDay: (day: number) => void,
    private readonly onError: (error: unknown) => void,
  ) {}

  start(): void {
    const near = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        near.disconnect();
        this.load().catch((error: unknown) => {
          if (!this.abort.signal.aborted) this.onError(error);
        });
      },
      { rootMargin: "900px" },
    );
    near.observe(this.canvas);
    this.observers.push(near);
  }

  destroy(): void {
    this.abort.abort();
    cancelAnimationFrame(this.frame);
    for (const observer of this.observers) observer.disconnect();
  }

  change(values: Partial<MapValues>): void {
    Object.assign(this.values, values);
    this.dirty = true;
  }

  restart(values: MapValues): void {
    this.clock = 0;
    this.waited = 0;
    this.change(values);
  }

  private async load(): Promise<void> {
    const images = await Promise.all(TEXTURES.map(({ image }) => loadImage(image)));
    if (this.abort.signal.aborted || this.started) return;
    this.started = true;
    const { gl } = this;
    const program = compile(gl);
    gl.useProgram(program);
    for (const name of ["uCamera", "uTarget", "uDay", "uTop", "uSun", "uFit", "uResolution"]) {
      this.uniforms[name] = gl.getUniformLocation(program, name);
    }
    TEXTURES.forEach(({ uniform, mipmap }, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      // The images hold measurements, not colours.
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, images[i]);
      if (mipmap) gl.generateMipmap(gl.TEXTURE_2D);
      const shrink = mipmap ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, shrink);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.uniform1i(gl.getUniformLocation(program, uniform), i);
    });

    const visibility = new IntersectionObserver(
      ([entry]) => {
        this.visible = entry.isIntersecting;
        cancelAnimationFrame(this.frame);
        if (!this.visible) return;
        this.last = 0;
        this.frame = requestAnimationFrame(this.tick);
      },
      { rootMargin: "80px" },
    );
    visibility.observe(this.canvas);
    this.observers.push(visibility);
  }

  private readonly tick = (now: number): void => {
    const delta = this.last ? now - this.last : 16;
    this.last = now;
    this.watchSpeed(delta);
    if (!this.held) this.advance(delta);

    // The camera follows the date, so dragging it flies along the islands.
    const { day } = this.values;
    const goal = interpolate(day, DAYS, 1, 0) + (day > 69 ? 1.6 : 0);
    this.view =
      this.view === null
        ? goal
        : this.view + (goal - this.view) * Math.min(1, delta / (this.held ? 120 : 60));

    const { canvas } = this;
    const width = Math.round(canvas.clientWidth * this.density);
    const height = Math.round(canvas.clientHeight * this.density);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      this.dirty = true;
    }
    if (this.dirty || Math.abs(goal - this.view) > 0.002) {
      this.dirty = false;
      this.draw(this.view);
    }
    this.frame = requestAnimationFrame(this.tick);
  };

  private watchSpeed(delta: number): void {
    if (delta <= 34 || delta >= 400) {
      this.slowFrames = Math.max(0, this.slowFrames - 1);
    } else if (++this.slowFrames > 12 && this.density > 0.5) {
      this.density *= 0.8;
      this.slowFrames = 0;
      this.dirty = true;
    }
  }

  private advance(delta: number): void {
    this.clock += (Math.min(delta, 50) / 1000) * 0.62;
    if (this.clock > LAST_SECOND) {
      this.clock = LAST_SECOND;
      this.waited += delta;
      if (this.waited > 3200) {
        this.clock = 0;
        this.waited = 0;
        this.view = null;
      }
    }
    const day = interpolate(this.clock, DAYS, 0, 1);
    if (day === this.values.day) return;
    this.change({ day });
    this.onDay(day);
  }

  private draw(second: number): void {
    const { gl, canvas, uniforms, values } = this;
    const camera = along(CAMERA, second);
    const target = along(TARGET, second);
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const fit = Math.max(1, 1.5 / (width / height));
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform3f(uniforms.uCamera, ...camera);
    gl.uniform3f(uniforms.uTarget, ...target);
    gl.uniform1f(uniforms.uDay, values.day);
    gl.uniform1f(uniforms.uTop, values.top);
    gl.uniform1f(uniforms.uSun, values.sun);
    gl.uniform1f(uniforms.uFit, fit);
    gl.uniform2f(uniforms.uResolution, canvas.width, canvas.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.placeNames(second, camera, target, width, height, fit);
  }

  /** The same camera as in the shader, for the names over the map. */
  private placeNames(
    second: number,
    camera: Vector,
    target: Vector,
    width: number,
    height: number,
    fit: number,
  ): void {
    const toTarget = [target[0] - camera[0], target[1] - camera[1], -camera[2]];
    const length = Math.hypot(...toTarget);
    const [fx, fy, fz] = toTarget.map((value) => value / length);
    const flat = Math.hypot(fx, fy);
    const [rx, ry] = [-fy / flat, fx / flat];
    const [ux, uy, uz] = [-ry * fz, rx * fz, ry * fx - rx * fy];
    const wide = width > 700;

    TOWNS.forEach((town, i) => {
      const x = town.x - camera[0];
      const y = town.y - camera[1];
      const z = (town.height / 3800) * this.values.top + 2 - camera[2];
      const depth = x * fx + y * fy + z * fz;
      const scale = (FOCAL_LENGTH * height) / 2 / fit / depth;
      const left = width / 2 + (x * rx + y * ry) * scale;
      const top = height / 2 - (x * ux + y * uy + z * uz) * scale;
      const inside = depth > 60 && left > 20 && left < width - 60 && top > 30 && top < height - 10;
      const fits =
        second > WHOLE_COUNTRY
          ? !HIDDEN_FROM_AFAR.includes(town.key) && (wide || NARROW_FROM_AFAR.includes(town.key))
          : depth < (wide ? 2500 : 1500);
      const shown = this.values.day >= town.day && inside && fits;
      const { style } = this.names[i];
      style.opacity = shown ? "1" : "0";
      if (shown) {
        style.transform = `translate(${left.toFixed(1)}px,${top.toFixed(1)}px) translateY(-100%)`;
      }
    });
  }
}
