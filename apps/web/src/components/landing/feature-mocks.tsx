import Link from "next/link";
import type { Translator } from "@beutl/i18n";
import { cn } from "@beutl/core";
import type { LandingPackage } from "@/lib/store-utils";
import { contentImageSources } from "@/lib/content-image";
import InteractiveNodeGraphMock from "./node-graph-mock";
import InteractiveTimelineMock from "./timeline-mock";

export { default as AudioMock } from "./audio-mock";

export function TimelineMock({ t }: { t: Translator }) {
  return (
    <InteractiveTimelineMock
      clipLabels={{
        scene: t("main:timelineClipScene"),
        text: t("main:timelineClipText"),
        shape: t("main:timelineClipShape"),
        audio: t("main:timelineClipAudio"),
      }}
    />
  );
}

export function NodeGraphMock({ t }: { t: Translator }) {
  return (
    <InteractiveNodeGraphMock
      titles={{
        shape: t("main:nodeShape"),
        random: t("main:nodeRandom"),
        effect: t("main:nodeEffect"),
      }}
      params={{
        shape: t("main:nodeShapeParams"),
        random: t("main:nodeRandomParams"),
        effect: t("main:nodeEffectParams"),
      }}
    />
  );
}

export function ShaderCodeMock() {
  return (
    <>
      <pre className="overflow-x-auto whitespace-pre rounded-lg border border-lp-border bg-[#0b0b0c] px-4 py-[14px] font-mono text-xs leading-[1.75]">
        <code>
          <span className="text-lp-faint">{"// SKSL filter effect"}</span>
          <br />
          <span className="text-lp-accent-bright">uniform</span>{" "}
          <span className="text-lp-accent-bright">shader</span> src;
          <br />
          <span className="text-lp-accent-bright">uniform</span>{" "}
          <span className="text-lp-accent-bright">float</span> iTime;
          <br />
          <br />
          <span className="text-lp-accent-bright">half4</span>{" "}
          <span className="text-lp-cyan">main</span>(
          <span className="text-lp-accent-bright">float2</span> fragCoord) {"{"}
          <br />
          {"  "}
          <span className="text-lp-accent-bright">float</span> w ={" "}
          <span className="text-lp-cyan">sin</span>(fragCoord.y *{" "}
          <span className="text-lp-coral">0.05</span> + iTime *{" "}
          <span className="text-lp-coral">2.0</span>);
          <br />
          {"  "}
          <span className="text-lp-accent-bright">float2</span> uv ={" "}
          <span className="text-lp-accent-bright">float2</span>(fragCoord.x + w *{" "}
          <span className="text-lp-coral">6.0</span>, fragCoord.y);
          <br />
          {"  "}
          <span className="text-lp-accent-bright">return</span> src.
          <span className="text-lp-cyan">eval</span>(uv);
          <br />
          {"}"}
        </code>
      </pre>
      <div className="mt-3 h-[60px] animate-lp-slide rounded-lg bg-[linear-gradient(100deg,#0b0b0c,var(--color-lp-accent),var(--color-lp-coral),var(--color-lp-cyan))] bg-[length:300%_100%] motion-reduce:animate-none" />
    </>
  );
}

const TEXT_MOCK_TYPE = "text-[clamp(52px,9vw,92px)] font-black tracking-[-0.02em] leading-none";

const TEXT_MOCK_CHAR = "inline-block whitespace-pre animate-lp-char motion-reduce:animate-none";

/**
 * Each character enters, holds and leaves on its own delay, so the word ripples
 * in and out. The outlined echo behind it runs the same animation a beat later.
 *
 * Every character carries the whole word's gradient, sized to the word and
 * shifted to its own slot, so the ramp stays continuous across the separately
 * transformed spans. Slots are equal-width, which is close enough for a sweep
 * between two neighbouring hues.
 */
const TEXT_CHAR_STAGGER_S = 0.07;
const TEXT_ECHO_DELAY_S = 0.12;

export function TextMock({ t }: { t: Translator }) {
  const sample = t("main:textSample");
  const chars = Array.from(sample);
  const last = Math.max(1, chars.length - 1);

  return (
    <div className="relative flex h-[220px] items-center justify-center">
      <span className="sr-only">{sample}</span>
      <span
        aria-hidden="true"
        className={cn(
          TEXT_MOCK_TYPE,
          "absolute translate-x-[10px] translate-y-[10px] text-transparent [-webkit-text-stroke:1.5px_color-mix(in_srgb,var(--color-lp-accent-bright)_35%,transparent)]",
        )}
      >
        {chars.map((char, index) => (
          <span
            key={index}
            className={TEXT_MOCK_CHAR}
            style={{
              animationDelay: `${index * TEXT_CHAR_STAGGER_S + TEXT_ECHO_DELAY_S}s`,
            }}
          >
            {char}
          </span>
        ))}
      </span>
      <span aria-hidden="true" className={TEXT_MOCK_TYPE}>
        {chars.map((char, index) => (
          <span
            key={index}
            className={cn(
              TEXT_MOCK_CHAR,
              "bg-[linear-gradient(100deg,var(--color-lp-accent-bright),var(--color-lp-coral))] bg-clip-text text-transparent",
            )}
            style={{
              animationDelay: `${index * TEXT_CHAR_STAGGER_S}s`,
              backgroundSize: `${chars.length * 100}% 100%`,
              backgroundPosition: `${(index / last) * 100}% 0`,
            }}
          >
            {char}
          </span>
        ))}
      </span>
    </div>
  );
}

const GPU_W = 160;
const GPU_H = 100;

/**
 * Both frames draw the same picture and differ only in how sharp its edges are.
 * The editor enlarges a reduced preview smoothly, so that frame is a little
 * soft; drawing it as blocks would promise a far worse preview than there is.
 */
function GpuFrame({
  id,
  label,
  scale,
  soft,
}: {
  id: string;
  label: string;
  scale: string;
  soft?: boolean;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-lp-border">
      <div className="flex justify-between border-b border-lp-border px-2.5 py-[7px] text-[11px] font-bold text-lp-muted">
        <span>{label}</span>
        <span>{scale}</span>
      </div>
      <svg
        viewBox={`0 0 ${GPU_W} ${GPU_H}`}
        className="block h-auto w-full"
        fill="none"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id={`${id}-glow`} cx="0.32" cy="0.28" r="0.69">
            <stop offset="0" style={{ stopColor: "var(--color-lp-accent)" }} />
            <stop offset="1" style={{ stopColor: "var(--color-lp-bg2)" }} />
          </radialGradient>
          {soft && (
            <filter id={`${id}-soft`}>
              <feGaussianBlur stdDeviation="0.6" />
            </filter>
          )}
        </defs>
        <rect width={GPU_W} height={GPU_H} fill={`url(#${id}-glow)`} />
        <g
          filter={soft ? `url(#${id}-soft)` : undefined}
          style={{ stroke: "var(--color-lp-text)" }}
          strokeLinecap="round"
        >
          <path d="M22 82 60 22" strokeWidth="5" />
          <path d="M37 84 73 27" strokeWidth="1.4" />
          <circle cx="106" cy="54" r="33" strokeWidth="1.4" />
          <circle cx="106" cy="54" r="24" stroke="none" style={{ fill: "var(--color-lp-coral)" }} />
        </g>
      </svg>
    </div>
  );
}

export function GpuMock({ t }: { t: Translator }) {
  return (
    <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
      <GpuFrame id="lp-gpu-preview" label={t("main:gpuPreview")} scale="0.5×" soft />
      <GpuFrame id="lp-gpu-export" label={t("main:gpuExport")} scale="2.0×" />
    </div>
  );
}

export function PackagesMock({
  t,
  lang,
  packages,
}: {
  t: Translator;
  lang: string;
  packages: LandingPackage[];
}) {
  return (
    <div className="flex flex-col gap-3">
      {packages.map((pkg) => (
        <Link
          key={pkg.id}
          href={`/${lang}/store/${pkg.name}`}
          className="flex items-center gap-[14px] rounded-lg border border-lp-border bg-lp-surface p-4 transition-colors hover:border-lp-border2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {pkg.iconFileUrl ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              className="size-[46px] flex-none rounded-md object-cover"
              alt=""
              loading="lazy"
              {...contentImageSources(pkg.iconFileUrl, "icon")}
              width={46}
              height={46}
              decoding="async"
            />
          ) : (
            <div className="size-[46px] flex-none rounded-md bg-[linear-gradient(135deg,var(--color-lp-accent),var(--color-lp-coral))]" />
          )}
          <div className="min-w-0">
            <h3 className="text-[15px] font-extrabold [overflow-wrap:anywhere]">
              {pkg.displayName}
              {pkg.publisherName && (
                <small className="ml-2 text-[11.5px] font-normal text-lp-faint">
                  {pkg.publisherName}
                </small>
              )}
            </h3>
            {pkg.shortDescription && (
              <p className="mt-[3px] text-[12.5px] text-lp-muted [overflow-wrap:anywhere]">
                {pkg.shortDescription}
              </p>
            )}
          </div>
        </Link>
      ))}

      <div className="flex items-center justify-center gap-[14px] rounded-lg border border-dashed border-lp-border bg-lp-surface p-4 text-center">
        <div className="min-w-0">
          <h3 className="text-[15px] font-extrabold text-lp-accent-bright">
            {t("main:buildExtensions")}
          </h3>
          <p className="mt-[3px] text-[12.5px] text-lp-muted">
            {t("main:buildExtensionsDescription")}
          </p>
        </div>
      </div>
    </div>
  );
}
