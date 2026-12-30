import layout from "./screen-layout.json";

/** x, y, width and height in the app's own pixels. */
export type Box = readonly [x: number, y: number, width: number, height: number];

/** A screen of Beutl whose preview plays. */
export interface Screen {
  width: number;
  height: number;
  /** The picture in the preview. */
  picture: Box;
}

/** A part of a screen that the page shows on its own, by its name among the files of a language. */
export type Part =
  | "easings"
  | "shader"
  | "grading"
  | "waveform"
  | "vectorscope"
  | "lyric"
  | "lyric-text"
  | "graph"
  | "watch-scene"
  | "watch-camera"
  | "effects"
  | "effects-narrow"
  | "nodes"
  | "nodes-narrow"
  | "equalizer"
  | "agent-chat";

/**
 * Where things are on the screens in public/img/landing/ui. scripts/landing.py in
 * beutl-demos writes the JSON file together with the screens.
 */
export const SCREENS = layout as unknown as {
  launch: Screen & { panels: Record<"pre" | "lib" | "tl" | "pr", Box> };
  shadows: Screen;
  audio: Screen;
  agent: Screen;
  /** The box of each part on the screen it was taken from, and by language where rows differ. */
  parts: Record<Part, Box | Record<string, Box>>;
  /** Where the scopes draw. */
  waveform: Box;
  vectorscope: Box;
  /** The pictures on the nodes by language, in the order in which the film has them. */
  nodes: Record<"nodes" | "nodes-narrow", Record<string, Box[]>>;
};

export function partBox(name: Part, lang: string): Box {
  const box = SCREENS.parts[name];
  return Array.isArray(box) ? (box as unknown as Box) : (box as Record<string, Box>)[lang];
}

/** A box inside another one, for an element that lies over it. */
export function placeIn([x, y, width, height]: Box, [left, top, w, h]: Box) {
  return {
    left: `${((x - left) / w) * 100}%`,
    top: `${((y - top) / h) * 100}%`,
    width: `${(width / w) * 100}%`,
    height: `${(height / h) * 100}%`,
  };
}
