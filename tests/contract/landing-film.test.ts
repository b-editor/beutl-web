// @vitest-environment happy-dom
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { EditorTrack } from "../../apps/web/src/components/landing/editor-track";
import {
  type FilmName,
  filmPoster,
  filmSources,
} from "../../apps/web/src/components/landing/films";
import { TOWNS } from "../../apps/web/src/components/landing/flower-map-scene";
import { claimScreen } from "../../apps/web/src/components/landing/one-film-at-a-time";
import { SCREENS } from "../../apps/web/src/components/landing/screen-layout";
import { availableLanguages } from "@beutl/i18n/settings";
import ja from "../../packages/i18n/src/locales/ja/landing.json";

type Run = [from: number, markup: number, channels: (number | string | null)[][]];
/** What editor-track.ts reads. */
interface Track {
  n: number;
  m: string[][];
  s: { i: number; s: (Run[] | number)[] }[];
}

const publicFile = (path: string) => join(import.meta.dirname, "../../apps/web/public", path);
const read = (path: string) => readFileSync(publicFile(path), "utf8");

// The pictures, the shapes and their numbers are produced outside this repository,
// so nothing but these tests notices when a new set does not fit the code.
describe("landing page films", () => {
  const films: FilmName[] = [
    "reel",
    "launch",
    "silk",
    "lyric",
    "shadows",
    "watch",
    "tokyo",
    "print",
    "agent",
    "light",
  ];

  it("ships every file the page asks for, and no other film", () => {
    const sources = films.flatMap((film) => filmSources(film).map(({ src }) => src));
    expect(sources.filter((src) => !existsSync(publicFile(src)))).toEqual([]);
    expect(
      readdirSync(publicFile("/film/"))
        .map((name) => `/film/${name}`)
        .sort(),
    ).toEqual(sources.sort());
    // The launch is only shown inside the editor, over a still of its own.
    const posters = films.filter((film) => film !== "launch").map(filmPoster);
    expect(posters.filter((src) => !existsSync(publicFile(src)))).toEqual([]);
  });

  it("loads no film before it plays, because Safari then freezes the picture of WebM", () => {
    const folder = join(import.meta.dirname, "../../apps/web/src/components/landing");
    const preloads = readdirSync(folder)
      .filter((name) => name.endsWith(".tsx"))
      .flatMap((name) =>
        [...readFileSync(join(folder, name), "utf8").matchAll(/<video\b[^]*?preload="(\w+)"/g)].map(
          ([, preload]) => `${name}: ${preload}`,
        ),
      );
    expect(preloads.length).toBeGreaterThan(5);
    expect(preloads.filter((preload) => !preload.endsWith(": none"))).toEqual([]);
  });

  it("names the codec of WebM, because Safari takes a bare video/webm it cannot decode", () => {
    for (const film of films) {
      for (const { src, type } of filmSources(film)) {
        if (src.endsWith(".webm")) expect(type).toMatch(/codecs="av01\./u);
      }
    }
  });
});

describe.each(availableLanguages)("the screens of Beutl on the landing page: %s", (lang) => {
  const folder = `/img/landing/ui/${lang}`;

  it("has every screen", () => {
    const names = (language: string) => readdirSync(publicFile(`/img/landing/ui/${language}`));
    expect(names(lang).sort()).toEqual(names("ja").sort());
    const folder = join(import.meta.dirname, "../../apps/web/src/components/landing");
    const used = readdirSync(folder)
      .filter((name) => name.endsWith(".tsx"))
      .flatMap((name) => [
        ...readFileSync(join(folder, name), "utf8").matchAll(
          /<(?:MovingScreen|LiveScope|ScreenWindow|EffectsLibrary|Graph)\b[^]*?\sname="([^"]+)"/gu,
        ),
      ])
      .map((match) => `${match[1]}.svg`);
    expect(new Set(used).size).toBeGreaterThan(13);
    expect(used.filter((name) => !names(lang).includes(name))).toEqual([]);
  });

  it("has a shape for every piece that the assembly moves", () => {
    const svg = read(`${folder}/editor.svg`);
    const {
      p: pieces,
      size,
      field,
    } = JSON.parse(read(`${folder}/editor.json`)) as {
      p: number[][];
      size: number;
      field: number[];
    };
    const ids = new Set([...svg.matchAll(/ id="([^"]+)"/gu)].map((match) => match[1]));

    const needed = [
      ...["lib", "pre", "tl", "pr"].flatMap((panel) => [`kb-${panel}`, `kl-${panel}`]),
      ...pieces.map((_, i) => `kp${i}`),
      ...Array.from({ length: 19 }, (_, step) => `kf${step}`),
      ...Array.from({ length: 18 }, (_, step) => `kh${step + 1}`),
      "k-hand",
      "k-head",
    ];
    expect(needed.filter((id) => !ids.has(id))).toEqual([]);
    // The font size, whose field is a little larger than its piece.
    expect(field[0]).toBeCloseTo(pieces[size][1] - 2);
    expect(field[1]).toBeCloseTo(pieces[size][2] - 2);
  });

  it("says where the pictures on the nodes are, which a long title moves", () => {
    for (const places of Object.values(SCREENS.nodes)) expect(places[lang]).toHaveLength(4);
  });

  const tracks = readdirSync(publicFile(folder))
    .filter((name) => name.endsWith(".json"))
    .map((name) => ({ name, data: JSON.parse(read(`${folder}/${name}`)) as Partial<Track> }))
    .filter((track): track is { name: string; data: Track } => track.data.m !== undefined);

  it("moves something on every screen that is in use", () => {
    expect(tracks.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "launch.json",
        "shadows.json",
        "audio.json",
        "agent.json",
        "agent-chat.json",
        "lyric.json",
        "lyric-text.json",
        "watch-scene.json",
        "watch-camera.json",
        "shader.json",
        "grading.json",
        "equalizer.json",
        "graph.json",
      ]),
    );
  });

  it("has the markup and a value for everything that moves", () => {
    const broken = tracks.flatMap(({ name, data }) =>
      data.s.flatMap(({ i: from, s: shapes }) =>
        shapes
          .flatMap((shape): Run[] => (typeof shape === "number" ? [[from, shape, []]] : shape))
          .filter(
            ([, markup, channels]) =>
              data.m[markup]?.length !== channels.length + 1 ||
              // Two numbers are a value and its step; a list begins with how many frames it holds.
              channels.some((channel) => channel.length < 2 || channel.includes(null)),
          )
          .map(([at, markup]) => `${name}: ${markup} at ${at}`),
      ),
    );
    expect(broken).toEqual([]);
  });

  it("can draw the film with the launch from its first frame to its last", async () => {
    const data = read(`${folder}/launch.json`);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(data)),
    );
    const overlay = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const track = new EditorTrack("launch.json", null, overlay);
    await track.load(new AbortController().signal);
    vi.unstubAllGlobals();

    const { n } = JSON.parse(data) as Track;
    for (let frame = 0; frame < n; frame += 10) {
      track.show(frame);
      expect(overlay.lastElementChild!.childElementCount).toBeGreaterThan(0);
      expect(overlay.innerHTML).not.toMatch(/undefined|NaN/u);
    }
  });
});

it("has a name for every town on the map", () => {
  expect(TOWNS.filter(({ key }) => !(`data${key}` in ja))).toEqual([]);
});

describe("which films play", () => {
  function film() {
    const video = document.createElement("video");
    let paused = true;
    Object.defineProperty(video, "paused", { get: () => paused });
    video.play = vi.fn(async () => {
      paused = false;
    });
    video.pause = vi.fn(() => {
      paused = true;
    });
    return video;
  }
  let a: HTMLVideoElement;
  let b: HTMLVideoElement;

  beforeEach(() => {
    a = film();
    b = film();
    return () => {
      claimScreen(a, 0);
      claimScreen(b, 0);
      vi.unstubAllGlobals();
    };
  });

  it("plays the one that takes up more of the screen", () => {
    claimScreen(a, 100);
    claimScreen(b, 50);
    expect([a.paused, b.paused]).toEqual([false, true]);
    claimScreen(b, 200);
    expect([a.paused, b.paused]).toEqual([true, false]);
  });

  it("does not alternate between two of nearly the same size", () => {
    claimScreen(a, 100);
    claimScreen(b, 105);
    expect([a.paused, b.paused]).toEqual([false, true]);
  });

  it("goes back to the other film when one leaves the screen, and stops the last", () => {
    claimScreen(a, 100);
    claimScreen(b, 200);
    claimScreen(b, 0);
    expect([a.paused, b.paused]).toEqual([false, true]);
    claimScreen(a, 0);
    expect(a.paused).toBe(true);
  });

  it("gives a panel that moves with a film less weight than a picture", () => {
    const panel = document.createElement("div");
    claimScreen(a, 200, { on: panel, panel: true });
    expect(a.paused).toBe(false);
    claimScreen(b, 100);
    expect([a.paused, b.paused]).toEqual([true, false]);
    claimScreen(a, 0, { on: panel });
  });

  it("lets a second film play on a phone, as long as most of it is in view", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width") }));
    claimScreen(a, 200);
    claimScreen(b, 50, { ratio: 0.5 });
    expect([a.paused, b.paused]).toEqual([false, true]);
    claimScreen(b, 70, { ratio: 0.7 });
    expect([a.paused, b.paused]).toEqual([false, false]);
    claimScreen(b, 30, { ratio: 0.3 });
    expect([a.paused, b.paused]).toEqual([false, true]);
  });
});
