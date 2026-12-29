"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "@beutl/core";
import { landingAsset } from "./films";
import {
  FlowerMapScene,
  INITIAL_VALUES,
  type MapValues,
  TOWNS,
  type Town,
  TRUE_TOP,
} from "./flower-map-scene";
import { RANGE_SURFACE } from "./range-surface";
import { useReducedMotion } from "./use-reduced-motion";
import { WINDOW } from "./window";

const LIMITS = {
  day: { min: 14, max: 69, step: 0.5, digits: 1 },
  top: { min: 8, max: 120, step: 2, digits: 1 },
  sun: { min: -1.2, max: 1.6, step: 0.05, digits: 2 },
} as const;
/** How far to drag a number to take it from one end to the other. */
const DRAG_LENGTH = 300;
/** Without motion the map stands still on a day when half of Japan is in bloom. */
const STILL_VALUES: MapValues = { ...INITIAL_VALUES, day: 40 };

export interface FlowerMapTexts {
  map: string;
  date: string;
  towns: Record<Town, string>;
  /** Comments in the code. {{date}} and {{times}} are filled in here. */
  dayComment: string;
  topComment: string;
  sunComment: string;
  dayValue: string;
  topValue: string;
  sunValue: string;
  runsHere: string;
  restart: string;
}

const dateOf = (day: number) => new Date(Date.UTC(2026, 2, 1 + Math.floor(day)));

/** The map, and next to the text the three lines of its code that the reader can change. */
export default function FlowerMap({
  lang,
  texts,
  children,
}: {
  lang: string;
  texts: FlowerMapTexts;
  children: ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const names = useRef<HTMLDivElement>(null);
  const scene = useRef<FlowerMapScene | null>(null);
  const [unsupported, setUnsupported] = useState(false);
  const reducedMotion = useReducedMotion();
  const initial = reducedMotion ? STILL_VALUES : INITIAL_VALUES;
  /** Null until the date has run or the reader has changed something. */
  const [changed, setChanged] = useState<MapValues | null>(null);
  const values = changed ?? initial;

  useEffect(() => {
    if (!canvas.current || !names.current) return;
    const gl = canvas.current.getContext("webgl2", {
      antialias: false,
      powerPreference: "high-performance",
    });
    if (!gl) {
      // Nothing is wrong: this browser gets a picture of the map instead.
      setUnsupported(true);
      return;
    }
    const giveUp = (error: unknown) => {
      console.error("[landing] could not draw the map:", error);
      setUnsupported(true);
    };
    const current = new FlowerMapScene(
      canvas.current,
      gl,
      Array.from(names.current.children) as HTMLElement[],
      (day) => setChanged((previous) => ({ ...(previous ?? INITIAL_VALUES), day })),
      giveUp,
    );
    if (reducedMotion) {
      current.held = true;
      current.change(STILL_VALUES);
    }
    scene.current = current;
    current.start();
    return () => {
      current.destroy();
      scene.current = null;
    };
  }, [reducedMotion]);

  const change = (name: keyof MapValues, value: number) => {
    const { min, max } = LIMITS[name];
    const next = { [name]: Math.min(max, Math.max(min, value)) };
    if (name === "day" && scene.current) scene.current.held = true;
    scene.current?.change(next);
    setChanged((previous) => ({ ...(previous ?? initial), ...next }));
  };
  const restart = () => {
    if (scene.current) {
      scene.current.held = reducedMotion;
      scene.current.restart(initial);
    }
    setChanged(null);
  };

  const full = new Intl.DateTimeFormat(lang, { month: "long", day: "numeric", timeZone: "UTC" });
  const short = new Intl.DateTimeFormat(lang, {
    month: "numeric",
    day: "numeric",
    timeZone: "UTC",
  });
  const date = full.format(dateOf(values.day));
  const number = (name: keyof MapValues, label: string) => (
    <DraggableNumber
      name={name}
      label={label}
      value={values[name]}
      onChange={(value) => change(name, value)}
    />
  );
  const comment = "text-lp-faint";

  return (
    <>
      <div className="relative h-[104vw] overflow-hidden min-[821px]:h-[clamp(300px,52vw,max(300px,calc(100svh-200px)))]">
        {unsupported ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={landingAsset("flowers.webp")}
            width={1600}
            height={900}
            alt={texts.map}
            className="size-full object-cover"
          />
        ) : (
          <>
            <canvas ref={canvas} role="img" aria-label={texts.map} className="size-full" />
            <div ref={names} aria-hidden="true">
              {TOWNS.map(({ key, day }) => (
                <span
                  key={key}
                  className="absolute top-0 left-0 border-l-[1.5px] border-white pb-[18px] pl-[9px] text-xs leading-tight font-bold whitespace-nowrap text-white opacity-0 transition-opacity duration-350 [text-shadow:0_0_6px_#000,0_0_12px_#000] min-[821px]:pb-[30px] min-[821px]:text-[15px]"
                >
                  {texts.towns[key]}
                  <small className="block text-[11px] font-medium tabular-nums min-[821px]:text-[13px]">
                    {short.format(dateOf(day))}
                  </small>
                </span>
              ))}
            </div>
            <p
              aria-hidden="true"
              className="pointer-events-none absolute right-[var(--gutter)] bottom-[4%] text-[clamp(18px,2vw,30px)] leading-none font-bold tabular-nums [text-shadow:0_0_24px_rgb(0_0_0/60%)] min-[821px]:bottom-[7%]"
            >
              {date.split(/(\d+)/u).map((part, i) =>
                /^\d+$/u.test(part) ? (
                  <b
                    key={i}
                    className="mr-[0.06em] ml-[0.12em] text-[clamp(56px,9vw,138px)] tracking-[-0.045em]"
                  >
                    {part}
                  </b>
                ) : (
                  part
                ),
              )}
            </p>
            <input
              type="range"
              min={LIMITS.day.min}
              max={LIMITS.day.max}
              step={0.1}
              value={values.day}
              aria-label={texts.date}
              aria-valuetext={date}
              onChange={(event) => change("day", event.target.valueAsNumber)}
              className={cn(RANGE_SURFACE, "peer")}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring peer-focus-visible:ring-inset"
            />
          </>
        )}
      </div>
      <div className="mt-[clamp(28px,3vw,48px)] grid items-start gap-x-16 gap-y-7 px-[var(--gutter)] min-[821px]:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div>{children}</div>
        {!unsupported && (
          <div className={WINDOW}>
            <pre className="overflow-x-auto px-4 py-3.5 font-mono text-[12.5px] leading-[1.85] text-[#c6cad6] min-[821px]:px-5 min-[821px]:py-[18px] min-[821px]:text-[13.5px]">
              <span className={comment}>{`// ${texts.dayComment.replace("{{date}}", date)}`}</span>
              {"\nfloat day = "}
              {number("day", texts.dayValue)}
              {";\nfloat age = day - bd;\n\n"}
              <span className={comment}>
                {`// ${texts.topComment.replace("{{times}}", (values.top / TRUE_TOP).toFixed(0))}`}
              </span>
              {"\nconst float TOP = "}
              {number("top", texts.topValue)}
              {";\n\n"}
              <span className={comment}>{`// ${texts.sunComment}`}</span>
              {"\nconst float3 SUN = float3(0.26, "}
              {number("sun", texts.sunValue)}
              {", 0.54);"}
            </pre>
            <div className="flex flex-wrap items-center justify-between gap-x-[18px] gap-y-1 border-t border-lp-border2 px-5 py-2.5 text-[13px] text-lp-muted">
              <span>{texts.runsHere}</span>
              <button
                type="button"
                onClick={restart}
                className="min-h-8 rounded-sm font-medium text-lp-text underline underline-offset-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
              >
                {texts.restart}
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

/** A number in the code that is dragged sideways, or changed with the arrow keys. */
function DraggableNumber({
  name,
  label,
  value,
  onChange,
}: {
  name: keyof MapValues;
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  const { min, max, step, digits } = LIMITS[name];
  const grab = useRef<{ x: number; value: number } | null>(null);

  return (
    <span
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Number(value.toFixed(digits))}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        grab.current = { x: event.clientX, value };
      }}
      onPointerMove={(event) => {
        if (!grab.current) return;
        const moved = ((event.clientX - grab.current.x) / DRAG_LENGTH) * (max - min);
        onChange(grab.current.value + moved);
      }}
      onPointerUp={() => {
        grab.current = null;
      }}
      onPointerCancel={() => {
        grab.current = null;
      }}
      onKeyDown={(event) => {
        const direction = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
        if (!direction) return;
        event.preventDefault();
        onChange(value + direction * step);
      }}
      className="mx-px cursor-ew-resize touch-none rounded-sm bg-primary/45 px-1.5 py-[3px] font-semibold text-white outline-none select-none hover:bg-primary focus-visible:ring-[3px] focus-visible:ring-ring active:bg-primary"
    >
      {value.toFixed(digits)}
    </span>
  );
}
