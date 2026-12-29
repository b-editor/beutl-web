"use client";

import { useEffect, useRef } from "react";
import { cn } from "@beutl/core";
import { EditorAssemblyScene } from "./editor-assembly-scene";
import { filmSources, landingAsset, screenAsset } from "./films";
import { CAPTION, CaptionText } from "./caption";
import { screenStyle } from "./playing-editor";
import { SCREENS } from "./screen-layout";
import { useReducedMotion } from "./use-reduced-motion";
import styles from "./editor-assembly.module.css";
import screen from "./playing-editor.module.css";

const VIEW_BOX = `0 0 ${SCREENS.launch.width} ${SCREENS.launch.height}`;

/** When each caption is on screen, as a part of the scroll through the scene. */
const CAPTION_TIMES = [
  [0, 0.1],
  [0.12, 0.262],
  [0.28, 0.43],
  [0.45, 0.615],
  [0.635, 0.88],
  [0.9, 1],
] as const;

export interface EditorAssemblyTexts {
  label: string;
  editorLabel: string;
  propertiesAlt: string;
  /** The heading of the section, then preview, library, timeline, properties and layout. */
  captions: { title: string; text: string }[];
}

/** The editor comes together around the film, panel by panel, as the page scrolls. */
export default function EditorAssembly({
  id,
  lang,
  texts,
}: {
  id: string;
  lang: string;
  texts: EditorAssemblyTexts;
}) {
  const section = useRef<HTMLElement>(null);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    const root = section.current;
    if (!root) return;
    const part = <T extends Element>(name: string) =>
      root.querySelector(`[data-part="${name}"]`) as T;
    const scene = new EditorAssemblyScene(
      {
        section: root,
        pin: part("pin"),
        stage: part("stage"),
        world: part("world"),
        symbols: part("symbols"),
        film: part("film"),
        still: part("still"),
        editor: part("editor"),
        editorBase: part("editor-base"),
        editorFilm: part("editor-film"),
        editorOverlay: part("editor-overlay"),
        captions: Array.from(
          root.querySelectorAll<HTMLElement>('[data-part="caption"]'),
          (element, i) => ({ element, from: CAPTION_TIMES[i][0], to: CAPTION_TIMES[i][1] }),
        ),
        layerClass: styles.layer,
      },
      (name) => screenAsset(lang, name),
      reducedMotion,
    );
    scene.start();
    return () => scene.destroy();
  }, [lang, reducedMotion]);

  const sources = filmSources("launch").map((source) => <source key={source.src} {...source} />);
  const still = landingAsset("ui/still.webp");

  return (
    // The scene writes styles that have no place without motion, so each gets its own elements.
    <section key={String(reducedMotion)} ref={section} id={id} className={styles.scene}>
      <div data-part="pin" className={styles.pin}>
        <div data-part="stage" role="img" aria-label={texts.label} className={styles.stage}>
          <div data-part="world" className={styles.world}>
            <video data-part="film" muted loop playsInline preload="none" className={styles.layer}>
              {sources}
            </video>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img data-part="still" src={still} alt="" loading="lazy" className={styles.layer} />
          </div>
        </div>
        <div data-part="symbols" aria-hidden="true" className={styles.symbols} />
        <div
          data-part="editor"
          role="img"
          aria-label={texts.editorLabel}
          className={cn(screen.screen, styles.editor)}
          style={screenStyle(SCREENS.launch)}
        >
          <svg data-part="editor-base" viewBox={VIEW_BOX} aria-hidden="true" />
          <video data-part="editor-film" muted loop playsInline preload="none" poster={still}>
            {sources}
          </video>
          <svg data-part="editor-overlay" viewBox={VIEW_BOX} aria-hidden="true" />
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={screenAsset(lang, "properties.svg")}
          width={397}
          height={830}
          alt={texts.propertiesAlt}
          loading="lazy"
          className={styles.properties}
        />
        {texts.captions.map(({ title, text }, i) => (
          <div key={title} data-part="caption" className={cn(CAPTION, styles.caption)}>
            <CaptionText as={i === 0 ? "h2" : "h3"} title={title} text={text} />
          </div>
        ))}
      </div>
    </section>
  );
}
