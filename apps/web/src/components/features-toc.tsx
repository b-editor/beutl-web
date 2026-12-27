"use client";

import { type MouseEvent, useCallback, useEffect, useRef, useState } from "react";
import { remToPx } from "@/lib/client-utils";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import { Button } from "@beutl/ui/ui/button";
import { useTranslation } from "@beutl/ui/i18n-client";

/**
 * Only the primary feature sections are listed, in the order of the page. While
 * any other section is on screen, no entry is marked.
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

/**
 * The section that crosses this line, measured from the top of the window, is
 * the current one. The line lies below the place where a click on an entry stops
 * its heading (scroll-mt-36) and above the end of the shortest section, so a
 * click marks its own entry in a window of any height.
 */
const CURRENT_LINE_REM = 16;

function findCurrentSection(): string | undefined {
  const sections = Array.from(document.querySelectorAll(".features-header"), (heading) => ({
    id: heading.id,
    rect: (heading.closest("section") ?? heading).getBoundingClientRect(),
  }));
  const line = remToPx(CURRENT_LINE_REM);
  const current = sections.find(({ rect }) => rect.top <= line && line < rect.bottom);
  if (current) return current.id;

  // A tall window reaches the end of the page before the last section gets to the line.
  const last = sections.at(-1);
  const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1;
  return last && last.rect.top > line && atEnd ? last.id : undefined;
}

export default function FeaturesToc({ lang }: { lang: string }) {
  const { t } = useTranslation(lang);
  const features = getFeatures(t);
  const [selected, setSelected] = useState<string | undefined>();
  const selectedRef = useRef<string | undefined>(undefined);
  const ticking = useRef(false);
  const router = useRouter();

  const onscroll = useCallback(() => {
    const current = findCurrentSection();
    if (current === selectedRef.current) return;

    selectedRef.current = current;
    // "" is the current URL without its hash.
    router.replace((current ? `#${current}` : "") as Route, { scroll: false });
    setSelected(current);
  }, [router]);

  useEffect(() => {
    const schedule = () => {
      if (!ticking.current) {
        window.requestAnimationFrame(() => {
          onscroll();
          ticking.current = false;
        });

        ticking.current = true;
      }
    };
    window.addEventListener("scroll", schedule, { passive: true });
    schedule();

    return () => {
      window.removeEventListener("scroll", schedule);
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
    <nav
      aria-label={t("main:tocTimeline")}
      className="flex items-center justify-center md:sticky mx-auto p-2 md:p-3 flex-wrap top-[calc(3.5rem+1px)] z-10 bg-lp-bg/60 backdrop-blur-xl border-b border-lp-border gap-1 md:gap-2"
    >
      {features.map((feature) => (
        <div key={feature.name} className="relative">
          <div
            aria-hidden="true"
            className={`absolute inset-0 bg-lp-surface2 rounded-md transition-opacity duration-200 ${
              selected === feature.name ? "opacity-100" : "opacity-0 pointer-events-none"
            }`}
          />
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
    </nav>
  );
}
