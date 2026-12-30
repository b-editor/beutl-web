/** A number and its step per frame, or one value for each frame after an entry that is none. */
type Channel = [number, number] | [count: number | "", ...values: (number | string)[]];
/** The frame it starts at, the number of its markup, and the channels in it. */
type Run = [from: number, markup: number, channels: Channel[]];

interface TrackData {
  fps: number;
  /** The time in the film of the first frame. */
  t0: number;
  n: number;
  defs: string;
  /** The texts around the channels, each markup once. */
  m: string[][];
  /**
   * What is on screen, by the frame from which it holds. A shape is a list of runs, or
   * the number of its markup when nothing in it changes.
   */
  s: { i: number; s: (Run[] | number)[] }[];
  /** For a panel that somebody uses: which frame shows at which second. */
  beats?: [seconds: number, frame: number][];
}

/** The overlay is drawn this often at most. A slower recording is filled in between its frames. */
const UPDATES_PER_SECOND = 30;

const isStep = (channel: Channel): channel is [number, number] => channel.length === 2;

/** What a channel says at a moment, which can be between two of its frames. */
function valueAt(channel: Channel, step: number): number | string {
  if (isStep(channel)) return channel[0] + channel[1] * step;
  // The first entry is no value.
  const last = channel.length - 1;
  const before = Math.min(Math.floor(step) + 1, last);
  const value = channel[before];
  const next = channel[Math.min(before + 1, last)];
  return typeof value === "number" && typeof next === "number"
    ? value + (next - value) * Math.min(1, step + 1 - before)
    : value;
}

const short = (value: number) => (Number.isInteger(value) ? value : Number(value.toFixed(2)));

function textAt(channel: Channel, step: number): string {
  const value = valueAt(channel, step);
  return typeof value === "number" ? String(short(value)) : value;
}

/** Stands for a value in the markup of a shape. */
const MARK = "\t";

/** An attribute with values in it, and the texts around them. */
interface Place {
  element: Element;
  name: string;
  texts: string[];
  /** The first of its channels. */
  channel: number;
  written: string;
}

/**
 * A shape on the screen. It is made once, and then only the attributes change that
 * have to: Safari takes long to make text again, and paints all that is new.
 */
class Shape {
  readonly element = document.createElementNS("http://www.w3.org/2000/svg", "g");
  private readonly places: Place[] = [];

  constructor(
    readonly markup: number,
    parts: string[],
    channels: Channel[],
    step: number,
  ) {
    this.element.innerHTML = parts.reduce(
      (text, part, i) => text + textAt(channels[i - 1], step) + part,
    );
    if (channels.length === 0) return;
    const elements = this.element.querySelectorAll("*");
    let element = -1;
    let channel = 0;
    // Either the next element, or an attribute of the current one with values in it.
    for (const [, name, text] of parts.join(MARK).matchAll(/<[a-z]|([\w:-]+)="([^"]*\t[^"]*)"/gi)) {
      if (!name) {
        element++;
        continue;
      }
      const texts = text.split(MARK);
      this.places.push({ element: elements[element], name, texts, channel, written: "" });
      channel += texts.length - 1;
    }
  }

  write(channels: Channel[], step: number): void {
    for (const place of this.places) {
      let text = place.texts[0];
      for (let i = 1; i < place.texts.length; i++) {
        text += textAt(channels[place.channel + i - 1], step) + place.texts[i];
      }
      if (text === place.written) continue;
      place.written = text;
      place.element.setAttribute(place.name, text);
    }
  }
}

/**
 * What changes on the screen of a playing editor: the time, the playhead, the
 * values and the handles. Beutl drew them, and they are kept as numbers for each
 * frame of the film, so the overlay always shows the frame that is in the preview.
 */
export class EditorTrack {
  private data: TrackData | null = null;
  private group: Element | null = null;
  private frame = -1;
  /** What is on screen, from the back to the front. */
  private shapes: Shape[] = [];

  constructor(
    private readonly url: string,
    private readonly video: HTMLVideoElement | null,
    private readonly overlay: SVGSVGElement,
    /** Where the video begins in the film, in seconds. */
    private readonly offset = 0,
  ) {}

  async load(signal: AbortSignal): Promise<void> {
    const response = await fetch(this.url, { signal });
    const data = (await response.json()) as TrackData;
    this.overlay.innerHTML = `<defs>${data.defs}</defs><g></g>`;
    this.group = this.overlay.lastElementChild;
    this.data = data;
    this.shapes = [];
  }

  /** How long one round of what happens on the panel takes, in seconds. */
  get length(): number {
    return this.data?.beats?.at(-1)?.[0] ?? 0;
  }

  /** Shows a moment of what happens on the panel. */
  play(seconds: number): void {
    const beats = this.data?.beats;
    if (!beats) return;
    const at = seconds % this.length;
    const next = Math.max(
      1,
      beats.findIndex(([time]) => time > at),
    );
    const [[from, first], [to, last]] = [beats[next - 1], beats[next]];
    this.show(first + ((last - first) * (at - from)) / (to - from));
  }

  /** Shows a second of the film. */
  showAt(seconds: number): void {
    if (this.data) this.show((seconds - this.data.t0) * this.data.fps);
  }

  /** Frames count from 0, and there is something to show between two of them as well. */
  show(frame: number): void {
    const { data, group } = this;
    if (!data || !group) return;
    const parts = Math.max(1, Math.round(UPDATES_PER_SECOND / data.fps));
    const k = Math.min(data.n - 1, Math.max(0, Math.round(frame * parts) / parts));
    if (k === this.frame) return;
    this.frame = k;

    const state = data.s.findLast((entry) => entry.i <= k);
    if (!state) return;
    const before = this.shapes;
    this.shapes = state.s.map((runs, i) => {
      const [from, markup, channels]: Run =
        typeof runs === "number"
          ? [state.i, runs, []]
          : (runs.findLast((candidate) => candidate[0] <= k) ?? runs[0]);
      const kept =
        before[i]?.markup === markup ? i : before.findIndex((shape) => shape?.markup === markup);
      const step = k - from;
      const shape = kept < 0 ? new Shape(markup, data.m[markup], channels, step) : before[kept];
      if (kept >= 0) delete before[kept];
      shape.write(channels, step);
      return shape;
    });
    for (const shape of before) shape?.element.remove();
    this.shapes.forEach(({ element }, i) => {
      if (group.children[i] !== element) group.insertBefore(element, group.children[i] ?? null);
    });
  }

  /** Follows the video. Without a decoded picture there is nothing to follow yet. */
  follow(): void {
    if (this.data && this.video && this.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      this.showAt(this.video.currentTime + this.offset);
    }
  }
}
