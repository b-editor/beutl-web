"use client";

import { type MouseEvent, useCallback, useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { remToPx } from "@/lib/client-utils";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import { Button } from "@beutl/ui/ui/button";
import { useTranslation } from "@beutl/ui/i18n-client";

/**
 * Only the primary feature sections are listed. The order must match the
 * document order of the `.features-header` headings the scroll tracking reads.
 */
function getFeatures(t: ReturnType<typeof useTranslation>["t"]) {
  return [
    {
      name: "features-timeline",
      text: t("main:tocTimeline"),
    },
    {
      name: "features-nodes",
      text: t("main:tocNodes"),
    },
    {
      name: "features-animation",
      text: t("main:tocAnimation"),
    },
    {
      name: "features-effects",
      text: t("main:tocEffects"),
    },
    {
      name: "features-agent",
      text: t("main:tocAgent"),
    },
    {
      name: "features-audio",
      text: t("main:tocAudio"),
    },
    {
      name: "features-extensions",
      text: t("main:tocExtensions"),
    },
  ];
}

export default function FeaturesToc({ lang }: { lang: string }) {
  const { t } = useTranslation(lang);
  const features = getFeatures(t);
  const [selected, setSelected] = useState<string | undefined>();
  const ticking = useRef(false);
  const router = useRouter();

  const onscroll = useCallback(() => {
    const elms: [number, Element][] = Array.from(document.querySelectorAll(".features-header")).map(
      (i) => [i.getBoundingClientRect().top, i],
    );

    const top = remToPx(3.5 + 4) + window.innerHeight / 2;

    for (let i = 1; i < elms.length; i++) {
      const [prevTop, prevElm] = elms[i - 1];
      const [nextTop, nextElm] = elms[i];

      if (top < prevTop && i === 1) {
        if (selected !== undefined) {
          // "" is the current URL without its hash.
          router.replace("" as Route, { scroll: false });
        }
        setSelected(undefined);
        break;
      }
      if (prevTop <= top && nextTop > top) {
        if (selected !== prevElm.id) {
          router.replace(`#${prevElm.id}`, { scroll: false });
        }
        setSelected(prevElm.id);
        break;
      }
      if (i === elms.length - 1) {
        if (selected !== nextElm.id) {
          router.replace(`#${nextElm.id}`, { scroll: false });
        }
        setSelected(nextElm.id);
      }
    }
  }, [router, selected]);

  useEffect(() => {
    const handler = () => {
      if (!ticking.current) {
        window.requestAnimationFrame(() => {
          onscroll();
          ticking.current = false;
        });

        ticking.current = true;
      }
    };
    window.addEventListener("scroll", handler);
    onscroll();

    return () => {
      window.removeEventListener("scroll", handler);
    };
  }, [onscroll]);

  const handleClick = useCallback(
    (event: MouseEvent) => {
      if (event.target instanceof HTMLElement) {
        const value = event.target.getAttribute("value");
        if (value) {
          router.push(`#${value}`);
        }
      }
    },
    [router],
  );

  return (
    <div className="flex items-center justify-center md:sticky mx-auto p-2 md:p-3 flex-wrap top-[calc(3.5rem+1px)] z-10 bg-lp-bg/60 backdrop-blur-xl border-b border-lp-border gap-1 md:gap-2">
      {features.map((feature) => (
        <div key={feature.name} className="relative">
          {selected === feature.name && (
            <motion.div
              layoutId="features-indicator"
              className="absolute inset-0 bg-lp-surface2 rounded-md"
              transition={{ type: "spring", bounce: 0.2, duration: 0.5 }}
            />
          )}
          <Button
            onClick={handleClick}
            value={feature.name}
            aria-current={selected === feature.name ? "true" : undefined}
            variant="ghost"
            className="relative z-10 h-8 px-2.5 text-xs text-lp-muted hover:bg-transparent hover:text-lp-text lg:h-9 lg:px-4 lg:text-sm"
          >
            {feature.text}
          </Button>
        </div>
      ))}
    </div>
  );
}
