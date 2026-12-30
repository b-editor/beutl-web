import { EditorTrack } from "./editor-track";
import { landingAsset } from "./films";
import { clamp, easeOut, mix, progress, smooth } from "./math";
import { claimScreen } from "./one-film-at-a-time";
import { type Box, SCREENS } from "./screen-layout";

/*
  The editor of Beutl, put together piece by piece as the page scrolls.

  editor.svg is the app's own screen, drawn by the app as shapes. Every piece of
  it is a symbol: the ground of a panel (kb-), its lines and scroll bars (kl-),
  and each control or element (kp, with kd for text that needs its own ground).
  editor.json says which panel a piece belongs to and where it sits. Here each
  piece becomes a layer in a CSS 3D scene and flies to its place.

  Nothing is added that the app does not draw: no outlines around the pieces, and
  no order of layers other than the one on its screen.
*/

type PanelName = "library" | "preview" | "timeline" | "properties";
/** The short names of the panels in editor.svg and editor.json. */
const SHORT = { library: "lib", preview: "pre", timeline: "tl", properties: "pr" } as const;
const PANELS: PanelName[] = ["library", "preview", "timeline", "properties"];

interface EditorPieces {
  p: [panel: string, x: number, y: number, width: number, height: number, kind: string][];
  /** The box of the lettering that changes with the dragged value. */
  moon: Box;
  /** The font size, which is dragged once the panels are in place: its box and its piece. */
  field: Box;
  size: number;
}

const { width: WIDTH, height: HEIGHT, picture: PICTURE, panels: AREA } = SCREENS.launch;
const DRAG_STEPS = 18;
/** Where launch.mp4 begins in the whole film, in seconds. */
const FILM_OFFSET = 6.2;
/** The still in the preview is this moment of launch.mp4, and this frame of the track. */
const STILL_AT = 3;
const STILL_FRAME = 88;

/** The part of the scroll in which each thing happens, from 0 to 1. */
const TIME: Record<PanelName, readonly [number, number]> = {
  preview: [0.09, 0.25],
  library: [0.26, 0.42],
  timeline: [0.43, 0.61],
  properties: [0.615, 0.745],
};
const TIME_SHEET = [0.625, 0.748] as const;
const TIME_DRAG = [0.75, 0.87] as const;
const TIME_HOME = [0.885, 0.95] as const;
const TIME_PLAY = [0.955, 0.975] as const;
/** The part of a panel's time after which it is complete. */
const COMPLETE = 0.92;

const NARROW = 820;
const SVG = "http://www.w3.org/2000/svg";

const reference = (id: string) => `<use href="#${id}"/>`;

/** The same scatter on every visit. */
function scatter(i: number): number {
  const s = Math.sin(i * 127.1 + 3.7) * 43758.5453;
  return s - Math.floor(s);
}

interface Layer {
  element: HTMLElement | SVGSVGElement;
  x: number;
  y: number;
  width: number;
  height: number;
  panel: PanelName;
  shown: boolean;
  transform: string;
  opacity: string;
}

interface Piece extends Layer {
  /** Where it comes from, relative to its place, and when, from 0 to 1. */
  from: { dx: number; dy: number; dz: number; rz: number; delay: number };
  /** Not part of the finished panel, because its value changes. */
  own: boolean;
}

interface Panel {
  ground: Layer;
  finished: Layer;
  details: Layer;
  pieces: Piece[];
}

interface Parts {
  panels: Record<PanelName, Panel>;
  /** The lettering, the selection around it and the field, for each step of the drag. */
  lettering: Layer;
  selection: Layer;
  field: Layer;
}

/** Where the camera looks at a moment of the scroll. */
interface View {
  cx: number;
  cy: number;
  scale: number;
  /** The height on the page at which (cx, cy) appears. */
  sy: number;
}
interface Key extends View {
  at: number;
  rx: number;
  ry: number;
}

export interface AssemblyElements {
  section: HTMLElement;
  pin: HTMLElement;
  stage: HTMLElement;
  world: HTMLElement;
  /** Holds the symbols that the layers refer to. */
  symbols: HTMLElement;
  film: HTMLVideoElement;
  still: HTMLImageElement;
  editor: HTMLElement;
  editorBase: SVGSVGElement;
  editorFilm: HTMLVideoElement;
  editorOverlay: SVGSVGElement;
  captions: { element: HTMLElement; from: number; to: number }[];
  /** The class of a layer, which places it at the origin of the scene. */
  layerClass: string;
}

export class EditorAssemblyScene {
  private readonly abort = new AbortController();
  private readonly observers: { disconnect(): void }[] = [];
  private readonly created: Element[] = [];
  private readonly layers: Layer[] = [];
  private readonly film: Layer;
  private readonly still: Layer;
  private readonly track: EditorTrack;
  private parts: Parts | null = null;

  private width = 0;
  private narrow = false;
  private keys: Key[] = [];
  /** How large the layers of a panel are drawn: its largest size on the page. */
  private drawn: Record<PanelName, number> = {
    preview: 1,
    library: 1,
    timeline: 1,
    properties: 1,
  };

  private visible = false;
  private frame = 0;
  private lastTime = 0;
  /** Where the page is, where the scene is on its way there, and what is on screen. */
  private target = 0;
  private position = -1;
  private painted = -1;
  private dragStep = -1;
  private playing = false;

  constructor(
    private readonly elements: AssemblyElements,
    /** Where a file of the screen is, in the language of the page. */
    private readonly asset: (name: string) => string,
    private readonly reducedMotion: boolean,
  ) {
    this.film = this.adopt(elements.film);
    this.still = this.adopt(elements.still);
    this.track = new EditorTrack(
      asset("launch.json"),
      elements.editorFilm,
      elements.editorOverlay,
      FILM_OFFSET,
    );
  }

  start(): void {
    const { section, pin, film, editorFilm } = this.elements;
    const { signal } = this.abort;
    const load = () => {
      this.load().catch((error: unknown) => {
        // Without the pieces the film and the text remain, which still make sense.
        if (!signal.aborted) console.error("[landing] could not load the editor:", error);
      });
    };

    if (this.reducedMotion) {
      this.once(section, "80% 0px", load);
      return;
    }

    this.once(section, "150% 0px", () => {
      film.preload = "auto";
      load();
    });
    const visibility = new IntersectionObserver(([entry]) => {
      this.visible = entry.isIntersecting;
      if (this.visible) {
        this.lastTime = 0;
        this.position = -1;
        this.painted = -1;
        this.read();
      } else {
        claimScreen(film, 0);
        claimScreen(editorFilm, 0);
      }
    });
    visibility.observe(section);
    const size = new ResizeObserver(() => {
      this.measure();
      this.painted = -1;
      this.read();
    });
    size.observe(pin);
    this.observers.push(visibility, size);

    window.addEventListener("scroll", this.read, { passive: true, signal });
    editorFilm.addEventListener("canplay", this.request, { signal });
    editorFilm.addEventListener("seeked", this.request, { signal });
  }

  destroy(): void {
    this.abort.abort();
    cancelAnimationFrame(this.frame);
    for (const observer of this.observers) observer.disconnect();
    for (const element of this.created) element.remove();
    this.elements.symbols.replaceChildren();
    this.elements.editorBase.replaceChildren();
    claimScreen(this.elements.film, 0);
    claimScreen(this.elements.editorFilm, 0);
  }

  private once(target: Element, rootMargin: string, run: () => void): void {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        run();
      },
      { rootMargin },
    );
    observer.observe(target);
    this.observers.push(observer);
  }

  // Layers

  private register(
    element: HTMLElement | SVGSVGElement,
    [x, y, width, height]: Box,
    panel: PanelName,
    padding = 0,
  ): Layer {
    const layer: Layer = {
      element,
      x: x + width / 2,
      y: y + height / 2,
      width: width + 2 * padding,
      height: height + 2 * padding,
      panel,
      shown: false,
      transform: "",
      opacity: "",
    };
    this.layers.push(layer);
    return layer;
  }

  /** A layer for an element that is already in the scene. */
  private adopt(element: HTMLElement): Layer {
    const layer = this.register(element, PICTURE, "preview");
    layer.shown = true;
    return layer;
  }

  /** A box of the screen, drawn from the symbols. */
  private draw(ids: string[], box: Box, panel: PanelName, padding = 0): Layer {
    const [x, y, width, height] = box;
    const element = document.createElementNS(SVG, "svg");
    element.setAttribute(
      "viewBox",
      `${x - padding} ${y - padding} ${width + 2 * padding} ${height + 2 * padding}`,
    );
    element.innerHTML = ids.map(reference).join("");
    this.place(element);
    return this.register(element, box, panel, padding);
  }

  private place(element: HTMLElement | SVGSVGElement): void {
    element.classList.add(this.elements.layerClass);
    element.style.display = "none";
    this.elements.world.append(element);
    this.created.push(element);
  }

  private async load(): Promise<void> {
    const { signal } = this.abort;
    const { symbols, editorBase, world, film, still } = this.elements;
    const [svg, pieces] = await Promise.all([
      fetch(this.asset("editor.svg"), { signal }).then((response) => response.text()),
      fetch(this.asset("editor.json"), { signal }).then(
        (response) => response.json() as Promise<EditorPieces>,
      ),
      this.track.load(signal),
    ]);
    if (signal.aborted) return;
    symbols.innerHTML = svg;

    const grounds = Object.fromEntries(
      PANELS.map((name) => [name, this.draw([`kb-${SHORT[name]}`], AREA[SHORT[name]], name)]),
    ) as Record<PanelName, Layer>;
    // The font size stays a piece of its own.
    const sizeField = pieces.size;
    const panels = Object.fromEntries(
      PANELS.map((name) => {
        const short = SHORT[name];
        const own = pieces.p.flatMap(([panel], i) =>
          panel === short && i !== sizeField ? [`kp${i}`, `kd${i}`] : [],
        );
        const finished = this.draw([`kb-${short}`, ...own], AREA[SHORT[name]], name);
        const details = this.draw(
          [`kl-${short}`, ...(name === "timeline" ? ["k-head"] : [])],
          AREA[SHORT[name]],
          name,
        );
        return [name, { ground: grounds[name], finished, details, pieces: [] }];
      }),
    ) as unknown as Record<PanelName, Panel>;

    // Some browsers draw layers of nearly the same depth in the order of the page.
    world.append(film, still);
    const lettering = document.createElement("div");
    lettering.style.background = `url(${landingAsset("ui/lettering.webp")}) 0 0 / 500% 400%`;
    this.place(lettering);

    const parts: Parts = {
      panels,
      lettering: this.register(lettering, pieces.moon, "preview"),
      selection: this.draw(["k-hand"], PICTURE, "preview", 9),
      field: this.draw(["kf0"], pieces.field, "properties"),
    };
    pieces.p.forEach(([short, x, y, width, height, kind], i) => {
      const name = PANELS.find((panel) => SHORT[panel] === short);
      if (!name) return;
      const layer = this.draw([`kp${i}`, `kd${i}`], [x, y, width, height], name, 4);
      const from = origin(name, kind, [x, y, width, height], i);
      panels[name].pieces.push(Object.assign(layer, { from, own: i === sizeField }));
    });

    editorBase.innerHTML = [
      ...["pre", "lib", "tl", "pr"].map((short) => reference(`kb-${short}`)),
      ...["pre", "lib", "tl", "pr"].map((short) => reference(`kl-${short}`)),
      ...pieces.p.map((_, i) => reference(`kp${i}`)),
    ].join("");
    this.parts = parts;

    if (this.reducedMotion) {
      this.track.show(STILL_FRAME);
      return;
    }
    this.painted = -1;
    this.measure();
    this.read();
  }

  // The camera

  private measure(): void {
    const { pin, captions, editor } = this.elements;
    const width = pin.clientWidth;
    const height = pin.clientHeight;
    const narrow = width < NARROW;
    this.width = width;
    this.narrow = narrow;

    // The scene gets the room above the captions.
    const captionHeight = Math.max(...captions.map(({ element }) => element.offsetHeight));
    const top = narrow ? 16 : 22;
    const room = height - captionHeight - top - (narrow ? 6 : 4);
    const middle = top + room / 2;
    const margin = narrow ? 0 : 24;
    pin.style.setProperty("--caption", `${captionHeight}px`);

    const fit = (x: number, y: number, w: number, h: number, zoom = 1): View => ({
      cx: x + w / 2,
      cy: y + h / 2,
      scale: Math.min((width - 2 * margin) / w, room / h) * zoom,
      sy: middle,
    });
    // As wide as the screen of a phone; what does not fit goes under the captions.
    const fill = (x: number, y: number, w: number): View => ({
      cx: x + w / 2,
      cy: y + (room * w) / width / 2,
      scale: width / w,
      sy: middle,
    });
    const lower = (view: View): View => ({ ...view, sy: view.sy + height * 0.05 });
    const key = (at: number, view: View, rx = 0, ry = 0): Key => ({ at, ...view, rx, ry });

    // At first the picture of the preview fills the window.
    const [x, y, w, h] = PICTURE;
    const cover = Math.max(width / w, height / h) * 1.15;
    const center = { cx: x + w / 2, cy: y + h / 2 };
    const picture: View = narrow
      ? { ...center, scale: width / w, sy: middle }
      : { ...center, scale: cover, sy: (h / 2) * cover };
    const [left, , previewWidth, upper] = AREA.pre;
    const preview = fit(...AREA.pre);
    // Beside a panel, a part of the preview stays in view.
    const library = narrow ? fill(1, 0, left - 2) : fit(0, 0, left + 429, upper);
    const properties = narrow
      ? fill(left, 50, previewWidth)
      : fit(x + 15, 0, WIDTH - x - 15, upper);
    const whole = fit(0, 0, WIDTH, HEIGHT);
    const [, lowerTop] = AREA.tl;

    this.keys = narrow
      ? [
          key(0, picture),
          key(0.05, picture),
          key(0.17, preview, 0.1, -0.2),
          key(0.25, preview),
          key(0.34, library, 0.06, 0.2),
          key(0.42, library),
          key(0.5, fit(270, lowerTop - 14, 560, HEIGHT - lowerTop + 14), 0.3),
          key(0.61, fit(650, lowerTop - 14, 560, HEIGHT - lowerTop + 14), 0.08),
          key(0.675, properties),
          key(0.875, properties),
          key(0.95, whole),
        ]
      : [
          key(0, picture),
          key(0.05, picture),
          key(0.17, preview, 0.1, -0.24),
          key(0.25, preview, 0.02, -0.05),
          key(0.345, library, 0.08, 0.24),
          key(0.42, library, 0.02, 0.05),
          key(0.52, lower(fit(0, HEIGHT - 500, WIDTH, 500, 1.04)), 0.42, -0.04),
          key(0.61, lower(fit(0, HEIGHT - 500, WIDTH, 500, 1.02)), 0.1),
          key(0.68, properties, 0.05, -0.2),
          key(0.74, properties),
          key(0.875, properties),
          key(0.95, whole),
        ];

    const timeline = this.keys[7].scale;
    this.drawn = {
      preview: Math.max(preview.scale, properties.scale),
      library: library.scale,
      timeline: narrow ? timeline : Math.max(timeline, whole.scale),
      properties: narrow ? properties.scale * 2 : properties.scale,
    };
    for (const layer of this.layers) {
      layer.element.style.width = `${layer.width * this.drawn[layer.panel]}px`;
      layer.element.style.height = `${layer.height * this.drawn[layer.panel]}px`;
      layer.transform = "";
    }
    this.stack();

    // The playing editor takes over exactly where the finished pieces are.
    const editorWidth = Math.round((WIDTH * whole.scale) / 16) * 16;
    editor.style.width = `${editorWidth}px`;
    editor.style.height = `${(editorWidth * HEIGHT) / WIDTH}px`;
    editor.style.left = `${Math.round((width - editorWidth) / 2)}px`;
    editor.style.top = `${Math.round(whole.sy - (editorWidth * HEIGHT) / WIDTH / 2)}px`;
  }

  /**
   * The order from back to front: the grounds, the picture, the finished panels,
   * the pieces in flight. On a phone the properties lie over all of them. The
   * depth of the layers says the same, but not every browser goes by the depth.
   */
  private stack(): void {
    const { parts } = this;
    const order = (layer: Layer, index: number) => {
      layer.element.style.zIndex = String(index);
    };
    order(this.film, 10);
    order(this.still, 11);
    if (!parts) return;
    order(parts.lettering, 12);
    order(parts.selection, 13);
    for (const name of PANELS) {
      const { ground, finished, details, pieces } = parts.panels[name];
      const base = name === "properties" && this.narrow ? 100 : 0;
      order(ground, base + 1);
      order(finished, base + (name === "preview" ? 2 : 20));
      order(details, base + (name === "preview" ? 3 : 21));
      for (const piece of pieces) order(piece, base + (piece.from.dz > 100 ? 40 : 30));
      if (name === "properties") order(parts.field, base + 50);
    }
  }

  // Each frame

  private readonly request = (): void => {
    if (!this.frame && this.visible) this.frame = requestAnimationFrame(this.tick);
  };

  private readonly read = (): void => {
    const { section, pin } = this.elements;
    const box = section.getBoundingClientRect();
    // The pinned part stops below the header of the site.
    const top = Number.parseFloat(getComputedStyle(pin).top) || 0;
    this.target = clamp((top - box.top) / (box.height - pin.offsetHeight));
    this.request();
  };

  private readonly tick = (now: number): void => {
    this.frame = 0;
    if (!this.visible) return;
    const { film, editorFilm, editor, world, pin, captions } = this.elements;
    const box = pin.getBoundingClientRect();
    const seen =
      box.width * Math.max(0, Math.min(box.bottom, window.innerHeight) - Math.max(box.top, 0));

    // The scene follows the page a little behind it, which evens out a mouse wheel.
    const delta = Math.min(50, now - this.lastTime || 16);
    this.lastTime = now;
    const rest = this.target - this.position;
    this.position =
      this.position < 0 || Math.abs(rest) < 0.00004
        ? this.target
        : this.position + rest * (1 - Math.exp(-delta / 85));
    const p = this.position;

    claimScreen(film, p < 0.16 ? seen : 0);
    if (p > 0.7 && editorFilm.preload === "none") {
      editorFilm.preload = "auto";
      editorFilm.load();
    }
    const late = p > TIME_PLAY[0];
    this.playEditor(late ? seen : 0, p);

    // The film has to show its frame before the still in the preview can go.
    const ready = editorFilm.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
    const handover =
      this.parts && ((ready && !editorFilm.seeking) || p > TIME_PLAY[1])
        ? smooth(progress(p, ...TIME_PLAY))
        : 0;
    editor.style.opacity = String(handover);
    editor.style.visibility = handover > 0 ? "visible" : "hidden";
    if (late) this.track.follow();

    if (p !== this.painted) {
      this.paint(p);
      world.style.visibility = handover >= 1 ? "hidden" : "visible";
      this.painted = p;
    }
    for (const { element, from, to } of captions) {
      const opacity = Math.min(
        from <= 0 ? 1 : progress(p, from, from + 0.018),
        to >= 1 ? 1 : 1 - progress(p, to - 0.018, to),
      );
      element.style.opacity = String(opacity);
      element.style.transform = `translateY(${(1 - opacity) * (p < (from + to) / 2 ? 14 : -14)}px)`;
      element.style.visibility = opacity > 0 ? "visible" : "hidden";
    }
    pin.style.setProperty("--veil", String(1 - progress(p, 0.05, 0.13)));
    pin.style.setProperty(
      "--floor",
      String(progress(p, 0.1, 0.14) * (1 - progress(p, 0.91, 0.945))),
    );

    if (p !== this.target || late || !this.parts) this.request();
  };

  private playEditor(seen: number, p: number): void {
    const { editorFilm } = this.elements;
    if (seen > 0 && !this.playing && editorFilm.readyState) {
      editorFilm.currentTime = STILL_AT;
      this.playing = true;
    }
    claimScreen(editorFilm, seen);
    if (this.playing && p < TIME_PLAY[0] - 0.01) {
      this.playing = false;
      editorFilm.currentTime = STILL_AT;
    }
  }

  private set(
    layer: Layer,
    on: boolean,
    opacity: number,
    x: number,
    y: number,
    z: number,
    rotation = 0,
    zoom = 1,
  ): void {
    const { style } = layer.element;
    if (!on || opacity <= 0.003) {
      if (layer.shown) style.display = "none";
      layer.shown = false;
      return;
    }
    if (!layer.shown) style.display = "block";
    layer.shown = true;

    const scale = (zoom / this.drawn[layer.panel]).toFixed(5);
    const transform = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,${z.toFixed(2)}px)${
      rotation ? ` rotate(${rotation.toFixed(4)}rad)` : ""
    } scale(${scale}) translate(-50%,-50%)`;
    if (transform !== layer.transform) {
      style.transform = transform;
      layer.transform = transform;
    }
    const value = opacity > 0.997 ? "1" : opacity.toFixed(3);
    if (value !== layer.opacity) {
      style.opacity = value;
      layer.opacity = value;
    }
  }

  private paint(p: number): void {
    const { stage, world } = this.elements;
    const { keys, narrow, parts } = this;
    let i = 0;
    while (i < keys.length - 2 && p > keys[i + 1].at) i++;
    const a = keys[i];
    const b = keys[i + 1];
    const t = smooth(progress(p, a.at, b.at));
    const scale = Math.exp(mix(Math.log(a.scale), Math.log(b.scale), t)).toFixed(5);
    const sy = mix(a.sy, b.sy, t);
    stage.style.perspectiveOrigin = `${this.width / 2}px ${sy.toFixed(1)}px`;
    world.style.transform = [
      `translate3d(${this.width / 2}px,${sy.toFixed(2)}px,0)`,
      `rotateX(${mix(a.rx, b.rx, t).toFixed(5)}rad)`,
      `rotateY(${mix(a.ry, b.ry, t).toFixed(5)}rad)`,
      `scale3d(${scale},${scale},${scale})`,
      `translate3d(${(-mix(a.cx, b.cx, t)).toFixed(2)}px,${(-mix(a.cy, b.cy, t)).toFixed(2)}px,0)`,
    ].join(" ");

    const { film, still } = this;
    this.set(film, p < 0.16 || !parts, 1, film.x, film.y, -0.3);
    if (!parts) return;
    const editing = smooth(progress(p, 0.1, 0.14));
    this.set(still, true, editing, still.x, still.y, -0.2);

    this.paintDrag(parts, p, editing);
    // On a phone the properties open below the picture, at twice their size, and
    // go to their own place when the whole screen comes into view.
    const under = narrow ? 1 - smooth(progress(p, ...TIME_HOME)) : 0;
    for (const name of PANELS) this.paintPanel(name, parts.panels[name], p, under);

    const place = propertiesPlace(under);
    const dragging = p > TIME_DRAG[0] && p < TIME_DRAG[1];
    const { field } = parts;
    this.set(
      field,
      dragging,
      1,
      place.x(field.x),
      place.y(field.y),
      0.2 + place.lift,
      0,
      place.zoom,
    );
  }

  /** The font size goes down and back up, and the lettering in the preview with it. */
  private paintDrag({ lettering, selection, field }: Parts, p: number, editing: number): void {
    const t = progress(p, ...TIME_DRAG);
    const step =
      t > 0 && t < 1 ? Math.round(DRAG_STEPS * clamp(1 - Math.abs(2 * t - 1) * 1.12 + 0.06)) : 0;
    if (step !== this.dragStep) {
      this.dragStep = step;
      lettering.element.style.backgroundPosition = `${(step % 5) * 25}% ${
        (Math.floor(step / 5) * 100) / 3
      }%`;
      selection.element.innerHTML = reference(step ? `kh${step}` : "k-hand");
      field.element.innerHTML = reference(`kf${step}`);
    }
    this.set(lettering, step > 0, 1, lettering.x, lettering.y, -0.1);
    this.set(selection, true, editing, selection.x, selection.y, 0.05);
  }

  private paintPanel(name: PanelName, panel: Panel, p: number, under: number): void {
    const { narrow } = this;
    const { ground, finished, details, pieces } = panel;
    const properties = name === "properties";
    const preview = name === "preview";
    const sheet = narrow && properties;
    const q = progress(p, ...(sheet ? TIME_SHEET : TIME[name]));
    const place = properties ? propertiesPlace(under) : HOME;
    const x = place.x(finished.x);
    const y = place.y(finished.y);
    const complete = q >= COMPLETE;

    if (sheet) {
      // It slides up over the timeline, solid and in front of it, and only then its
      // fields come in. Coming from behind, its text would stand on the timeline.
      const rise = 1250 * (1 - smooth(progress(q, 0, 0.34)));
      this.set(ground, q > 0 && !complete, 1, x, y + rise, -0.6 + place.lift, 0, place.zoom);
    } else {
      const near = easeOut(progress(q, 0, 0.3));
      this.set(ground, q > 0 && !complete, near, x, y, -140 * (1 - near) - 0.6);
    }

    // The pieces give way to the finished panel in one step, never both at once:
    // half-clear boxes would show twice. It is drawn just before, all but invisible,
    // so that it is there when its turn comes.
    const gone = name === "timeline" && narrow ? 1 - smooth(progress(p, 0.64, 0.668)) * under : 1;
    const depth = preview ? -0.5 : 0;
    const settled = smooth(progress(q, COMPLETE, 1));
    this.set(finished, q > 0.55, complete ? gone : 0.01, x, y, depth + place.lift, 0, place.zoom);
    this.set(details, complete, settled * gone, x, y, depth + 0.05 + place.lift, 0, place.zoom);

    const flight = (sheet ? progress(q, 0.3, 1) : q) / COMPLETE;
    const dragging = p > TIME_DRAG[0] && p < TIME_DRAG[1];
    for (const piece of pieces) {
      const { dx, dy, dz, rz, delay } = piece.from;
      const here = easeOut(clamp((flight - delay * 0.62) / 0.38));
      const away = 1 - here;
      this.set(
        piece,
        here > 0 && (!complete || (piece.own && !dragging)),
        clamp(here * 2.6),
        place.x(piece.x) + dx * away * (narrow ? 0.6 : 1),
        place.y(piece.y) + dy * away,
        dz * away + 0.1 + place.lift,
        rz * away,
        place.zoom,
      );
    }
  }
}

const HOME = { x: (x: number) => x, y: (y: number) => y, zoom: 1, lift: 0 };

/** `under` is 1 while the properties lie below the picture, twice as large, and 0 at home. */
function propertiesPlace(under: number): typeof HOME {
  return {
    x: (x) => mix(x, 403 + (x - 1201) * 2, under),
    y: (y) => mix(y, 512 + y * 2, under),
    zoom: 1 + under,
    lift: under * 10,
  };
}

/** Where a piece comes from, by what it is. */
function origin(name: PanelName, kind: string, [x, y, w, h]: Box, i: number): Piece["from"] {
  const [px, py, pw, ph] = AREA[SHORT[name]];
  const fromMiddleX = x + w / 2 - px - pw / 2;
  const fromMiddleY = y + h / 2 - py - ph / 2;
  switch (name) {
    case "preview":
      return {
        dx: fromMiddleX * 1.1,
        dy: fromMiddleY * 1.3 - 20,
        dz: 260 + scatter(i) * 260,
        rz: 0,
        delay: 0.15 + scatter(i) * 0.6,
      };
    case "library":
      if (kind === "card") {
        return {
          dx: -40 + fromMiddleX * 0.1,
          dy: 150 + scatter(i) * 70,
          dz: 150 + scatter(i + 3) * 150,
          rz: (scatter(i + 9) - 0.5) * 0.2,
          delay: 0.25 + (y / 573) * 0.55 + (x / 390) * 0.12,
        };
      }
      return y > 300
        ? { dx: -30, dy: 0, dz: 0, rz: 0, delay: 0.94 }
        : { dx: -260, dy: 0, dz: 60, rz: 0, delay: (y / 573) * 0.5 };
    case "timeline":
      if (kind === "el") {
        return {
          dx: 760 + scatter(i) * 160,
          dy: 0,
          dz: 0,
          rz: 0,
          delay: 0.24 + ((y - 646) / 254) * 0.5 + ((x - 283) / 1000) * 0.12,
        };
      }
      return kind === "lh"
        ? { dx: -300, dy: 0, dz: 0, rz: 0, delay: 0.1 + ((y - 646) / 254) * 0.4 }
        : { dx: 0, dy: -60, dz: 60, rz: 0, delay: x < 200 ? 0.02 : 0.12 };
    case "properties":
      return kind === "row"
        ? {
            dx: 240,
            dy: 0,
            dz: 90,
            rz: 0,
            delay: 0.12 + ((y - 31) / 542) * 0.66 + (x > 1390 ? 0.03 : 0),
          }
        : { dx: 120, dy: 0, dz: 60, rz: 0, delay: 0.04 };
  }
}
