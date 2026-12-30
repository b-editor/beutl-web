"use client";

import { useEffect, useRef } from "react";
import { cn } from "@beutl/core";
import { CAPTION, CaptionText } from "./caption";
import { landingAsset } from "./films";
import { progress } from "./math";
import { useReducedMotion } from "./use-reduced-motion";
import styles from "./layer-deck.module.css";

const LAYERS = ["sky", "lettering", "smoke", "tower"] as const;
/** How far apart the layers stand when nothing moves. */
const AT_REST = 0.7;

export interface LayerDeckTexts {
  label: string;
  title: string;
  text: string;
  layers: Record<(typeof LAYERS)[number], string>;
}

/** One frame of the launch, pulled apart into the layers it is composited from. */
export default function LayerDeck({ texts }: { texts: LayerDeckTexts }) {
  const scene = useRef<HTMLElement>(null);
  const deck = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    const section = scene.current;
    const element = deck.current;
    const pin = element?.parentElement;
    if (!section || !element || !pin) return;

    const place = () => {
      frame = 0;
      const box = section.getBoundingClientRect();
      if (box.bottom < -50 || box.top > window.innerHeight + 50) return;
      const top = Number.parseFloat(getComputedStyle(pin).top) || 0;
      const scrolled = reducedMotion
        ? AT_REST
        : progress(top - box.top, 0, box.height - pin.offsetHeight);
      const t = progress(scrolled, 0.06, 0.61);
      const apart = t * t * (3 - 2 * t);
      const narrow = window.innerWidth <= 820;

      element.style.setProperty("--apart", apart.toFixed(3));
      element.style.transform = `translate(${(-50 + (narrow ? 4 : 9) * apart).toFixed(2)}%,-50%)`;
      // Each layer carries the whole camera, so nothing depends on how a browser nests 3D.
      const camera = [
        `perspective(${narrow ? 1100 : 2200}px)`,
        `rotateX(${(5 * apart).toFixed(2)}deg)`,
        `rotateY(${(-(narrow ? 36 : 35) * apart).toFixed(2)}deg)`,
        `scale(${(1 - 0.31 * apart).toFixed(3)})`,
      ].join(" ");
      const gap = element.offsetWidth * (narrow ? 0.31 : 0.38) * apart;
      Array.from(element.children, (layer, i) => {
        (layer as HTMLElement).style.transform =
          `${camera} translateZ(${((i - 1.5) * gap).toFixed(1)}px)`;
      });
    };
    let frame = 0;
    const request = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    window.addEventListener("scroll", request, { passive: true });
    window.addEventListener("resize", request);
    place();

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", request);
      window.removeEventListener("resize", request);
    };
  }, [reducedMotion]);

  return (
    <section ref={scene} className={styles.scene}>
      <div className={styles.pin}>
        <div ref={deck} role="img" aria-label={texts.label} className={styles.deck}>
          {LAYERS.map((layer) => (
            <figure key={layer} className={styles.layer}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={landingAsset(`layer-${layer}.webp`)}
                width={1440}
                height={810}
                alt=""
                loading="lazy"
              />
              <figcaption>{texts.layers[layer]}</figcaption>
            </figure>
          ))}
        </div>
        <div className={cn(CAPTION, styles.caption)}>
          <CaptionText as="h2" title={texts.title} text={texts.text} />
        </div>
      </div>
    </section>
  );
}
