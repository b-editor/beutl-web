/*
  The films of the landing page. Each one is served as AV1 for browsers that name
  the codec in canPlayType, and as H.264 for the rest. The codec has to be spelled
  out: Safari takes a bare "video/webm" and then fails on devices without an AV1
  decoder.

  The pictures are sRGB and the files say so (transfer characteristic 13). Without
  that, browsers convert them from BT.709 and the dark tones no longer match the
  screens of the editor next to them.

  Every <video> that plays them says preload="none". With "metadata", Safari (27.2)
  stops reading a WebM film at a random place: its picture freezes while its clock
  runs on.
*/
const FILMS = {
  reel: { width: 1600, height: 900, av1: "av01.0.08M.10" },
  launch: { width: 1440, height: 810, av1: "av01.0.08M.10" },
  // The original above the finished shot, in one file so that they never drift apart.
  silk: { width: 1600, height: 1800, av1: "av01.0.12M.10" },
  lyric: { width: 1600, height: 900, av1: "av01.0.08M.10" },
  shadows: { width: 1600, height: 900, av1: "av01.0.08M.10" },
  watch: { width: 1600, height: 900, av1: "av01.0.08M.10" },
  tokyo: { width: 1600, height: 900, av1: "av01.0.08M.10" },
  // What the previews on its nodes show, below the picture.
  print: { width: 1440, height: 1010, av1: "av01.0.08M.10" },
  agent: { width: 1440, height: 810, av1: "av01.0.08M.10" },
  // Every frame is a key frame and stands for one direction of the light, so the
  // reader can scrub it. AV1 would save nothing here.
  light: { width: 1152, height: 720, av1: null },
} as const;

export type FilmName = keyof typeof FILMS;

export const landingAsset = (path: string) => `/img/landing/${path}`;

/** A screen of Beutl, in the language of the page. */
export const screenAsset = (lang: string, name: string) => landingAsset(`ui/${lang}/${name}`);

export const filmPoster = (film: FilmName) => landingAsset(`${film}.webp`);

/**
 * The still of a film, as its poster and behind it. A browser takes the poster away
 * when playback starts, which can be before the first frame has been decoded; the
 * same picture behind the video keeps that moment from being black.
 */
export const filmStill = (url: string) => ({
  poster: url,
  style: { background: `url("${url}") center / cover no-repeat` },
});

export function filmSize(film: FilmName): { width: number; height: number } {
  const { width, height } = FILMS[film];
  return { width, height };
}

export function filmSources(film: FilmName): { src: string; type: string }[] {
  const { av1 } = FILMS[film];
  return [
    ...(av1 ? [{ src: `/film/${film}.webm`, type: `video/webm; codecs="${av1}"` }] : []),
    { src: `/film/${film}.mp4`, type: "video/mp4" },
  ];
}

/** The element that plays a film which something else on the page follows. */
export const filmElement = (film: FilmName) =>
  document.querySelector<HTMLVideoElement>(`video[data-film="${film}"]`);
