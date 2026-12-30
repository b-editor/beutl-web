import Link from "next/link";
import type { CSSProperties } from "react";
import type { Translator } from "@beutl/i18n";
import { cn } from "@beutl/core";
import { contentImageSources } from "@/lib/content-image";
import type { LandingPackage } from "@/lib/store-utils";
import DownloadCta, { type DownloadCtaProps } from "./download-cta";
import DownloadList, { DOWNLOAD_SECTION_ID } from "./download-list";
import EasingDemo from "./easing-demo";
import EditorAssembly from "./editor-assembly";
import EffectsLibrary from "./effects-library";
import FilmIntoEditor from "./film-into-editor";
import FilmStage, { Enter } from "./film-stage";
import stage from "./film-stage.module.css";
import FilmVideo from "./film-video";
import FlowerMap from "./flower-map";
import { TOWNS, type Town } from "./flower-map-scene";
import HeroReel from "./hero-reel";
import LayerDeck from "./layer-deck";
import LightDial from "./light-dial";
import LiveScope from "./live-scope";
import { LP_BUTTON_GHOST, Phrases } from "./lp-parts";
import MovingScreen from "./moving-screen";
import NodesFilm from "./nodes-film";
import PlateCompare from "./plate-compare";
import PlayingEditor from "./playing-editor";
import { filmPoster } from "./films";
import { SCREENS, partBox } from "./screen-layout";
import {
  ANCHOR,
  BODY,
  GUTTER,
  HEADING,
  Screens,
  SECTION_GAP,
  SectionHead,
  StageText,
} from "./section-parts";
import { WINDOW } from "./window";

/** On a phone a playing editor shows its right side, with the preview and the properties. */
const PLAYING_WINDOW = cn(
  WINDOW,
  "max-[820px]:aspect-square max-[820px]:[&>div]:float-right max-[820px]:[&>div]:h-full max-[820px]:[&>div]:w-auto",
);

/** Where a film gets darker for what lies over it. */
const SHADE = {
  below: "bg-[linear-gradient(to_top,rgb(0_0_0/0.88),rgb(0_0_0/0.62)_38%,transparent_66%)]",
  high: "bg-[linear-gradient(to_top,rgb(0_0_0/0.9),rgb(0_0_0/0.66)_58%,transparent_96%),linear-gradient(to_right,rgb(0_0_0/0.6),transparent_62%)]",
  left: "bg-[linear-gradient(to_right,rgb(0_0_0/0.92),rgb(0_0_0/0.74)_38%,transparent_70%)]",
  corner:
    "bg-[linear-gradient(to_top,rgb(0_0_0/0.85),transparent_62%),linear-gradient(to_right,rgb(0_0_0/0.72),transparent_62%)]",
};
/** Parts of Beutl over a film. */
const LIFTED = "rounded-[10px] shadow-[0_18px_50px_rgb(0_0_0/0.55)]";

/** The second of the film with the agent where there is something to choose from. */
const AGENT_STILL = 16.4;

const MORE = ["VersionControl", "Proxy", "Export", "Particles", "Expressions", "Cuts"] as const;

interface LandingPageProps {
  t: Translator;
  lang: string;
  cta: DownloadCtaProps;
  packages: LandingPackage[];
  releasesHref: string;
  githubHref: string;
}

/**
 * The landing page led by films. Each section opens with a work, then shows the
 * screen of Beutl that belongs to it. The films run from edge to edge on the
 * black of the page; the screens sit in windows.
 */
export default function LandingPage({
  t,
  lang,
  cta,
  packages,
  releasesHref,
  githubHref,
}: LandingPageProps) {
  const text = (key: string, options: Record<string, string> = {}) => t(`landing:${key}`, options);
  const captions = ["editor", "preview", "library", "timeline", "properties", "layout"].map(
    (name) => ({ title: text(`${name}Title`), text: text(`${name}Text`) }),
  );
  const section = (id: string) => ({ id, className: cn(SECTION_GAP, ANCHOR) });
  const [, , cameraWidth, cameraHeight] = partBox("watch-camera", lang);

  return (
    <main className="overflow-x-clip bg-black pb-[clamp(84px,11vw,168px)] text-lp-text [--gutter:clamp(20px,4.4vw,72px)] [--nav:57px]">
      <section>
        <HeroReel
          texts={{
            label: text("reelLabel"),
            nav: text("reelNav"),
            play: text("play"),
            pause: text("pause"),
            soundOn: text("soundOn"),
            soundOff: text("soundOff"),
            cuts: {
              silk: text("reelSilk"),
              watch: text("reelWatch"),
              tokyo: text("reelTokyo"),
              lyric: text("reelLyric"),
              shadows: text("reelShadows"),
              flowers: text("reelFlowers"),
              launch: text("reelLaunch"),
            },
          }}
        />
        <div
          className={cn(
            "grid gap-x-12 gap-y-4 pt-5 pb-6 min-[821px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] min-[821px]:items-end min-[821px]:pt-6 min-[821px]:pb-11",
            GUTTER,
          )}
        >
          <h1 className="text-[clamp(30px,4.5vw,66px)] leading-[1.22] font-bold tracking-[-0.02em] text-balance [overflow-wrap:anywhere]">
            <Phrases text={text("heroTitle")} />
          </h1>
          <div className="grid gap-[18px]">
            <p className={BODY}>{text("heroLede")}</p>
            <DownloadCta {...cta}>
              <a href="#editor" className={LP_BUTTON_GHOST}>
                {text("heroEditor")}
              </a>
            </DownloadCta>
            <p className="text-[13px] leading-relaxed text-lp-muted">
              {text("heroPlatforms")}{" "}
              <a href={githubHref} className="underline underline-offset-4 hover:text-lp-text">
                {t("main:github")}
              </a>
            </p>
          </div>
        </div>
      </section>

      <EditorAssembly
        id="editor"
        lang={lang}
        texts={{
          label: text("assemblyLabel"),
          editorLabel: text("assemblyEditorLabel"),
          propertiesAlt: text("assemblyPropertiesAlt"),
          captions,
        }}
      />

      <LayerDeck
        texts={{
          label: text("matteLabel"),
          title: text("matteTitle"),
          text: text("matteText"),
          layers: {
            sky: text("matteSky"),
            lettering: text("matteLettering"),
            smoke: text("matteSmoke"),
            tower: text("matteTower"),
          },
        }}
      />

      <section {...section("silk")}>
        <FilmStage
          length={190}
          className={stage.turns}
          film={
            <PlateCompare
              texts={{
                picture: text("shaderFilmAlt"),
                before: text("shaderBefore"),
                after: text("shaderAfter"),
                divider: text("shaderSplit"),
              }}
            />
          }
        >
          <Enter way="shade" at={[0.03, 0.22]} className={cn(stage.shade, SHADE.below)} />
          <div className={cn(stage.layer, stage.shader)}>
            <Enter way="text" at={[0.08, 0.26]} until={[0.46, 0.54]} className={stage.text}>
              <StageText title={text("shaderTitle")} text={text("shaderText")} />
            </Enter>
            <Enter
              way="below"
              at={[0.06, 0.34]}
              until={[0.46, 0.56]}
              className={cn(stage.first, LIFTED)}
            >
              <MovingScreen lang={lang} name="shader" alt={text("shaderPanelAlt")} />
            </Enter>
          </div>
          <div className={cn(stage.layer, stage.grading)}>
            <Enter way="text" at={[0.56, 0.72]} className={stage.text}>
              <StageText minor title={text("gradingTitle")} text={text("gradingText")}>
                <div className={cn(stage.pair, "mt-[22px]")}>
                  <LiveScope lang={lang} name="waveform" alt={text("waveformAlt")} />
                  <LiveScope lang={lang} name="vectorscope" alt={text("vectorscopeAlt")} />
                </div>
              </StageText>
            </Enter>
            <Enter way="below" at={[0.52, 0.8]} className={LIFTED}>
              <MovingScreen lang={lang} name="grading" alt={text("gradingPanelAlt")} />
            </Enter>
          </div>
        </FilmStage>
      </section>

      <section {...section("lyric")}>
        <FilmStage length={120} film={<FilmVideo film="lyric" label={text("textFilmLabel")} />}>
          <Enter way="shade" at={[0.05, 0.4]} className={cn(stage.shade, SHADE.corner)} />
          <div className={cn(stage.layer, stage.lyric)}>
            <Enter way="text" at={[0.34, 0.6]} className={stage.text}>
              <StageText title={text("textTitle")} text={text("textText")} />
            </Enter>
            <Enter way="right" at={[0.24, 0.68]} className={LIFTED}>
              <MovingScreen
                lang={lang}
                name="lyric-text"
                alt={text("textPanelAlt")}
                follows="lyric"
                stillAt={5.7}
              />
            </Enter>
            <Enter way="below" at={[0.08, 0.5]} className={cn(stage.first, LIFTED)}>
              <MovingScreen
                lang={lang}
                name="lyric"
                alt={text("textTimelineAlt")}
                follows="lyric"
                stillAt={5.7}
                phone={[1034, 400]}
              />
            </Enter>
          </div>
        </FilmStage>
      </section>

      {/* On a phone the editor is too small to move back to, so it follows the film. */}
      <section {...section("shadows")}>
        <div className="flex flex-col">
          <FilmVideo
            film="shadows"
            label={text("timingFilmLabel")}
            className="min-[821px]:hidden"
          />
          <SectionHead below title={text("timingTitle")} text={text("timingText")} />
          <FilmIntoEditor
            lang={lang}
            film="shadows"
            screen={SCREENS.shadows}
            stillFrame={216}
            label={text("timingEditorLabel")}
            className="max-[820px]:mt-7 min-[821px]:order-first"
          />
        </div>
      </section>

      <section {...section("watch")}>
        <FilmStage length={120} film={<FilmVideo film="watch" label={text("sceneFilmLabel")} />}>
          <Enter way="shade" at={[0.05, 0.4]} className={cn(stage.shade, SHADE.left)} />
          <div className={cn(stage.layer, stage.scene)}>
            <Enter way="text" at={[0.4, 0.66]} className={stage.text}>
              <StageText title={text("sceneTitle")} text={text("sceneText")} />
            </Enter>
            <div
              className={stage.panels}
              style={{ "--camera-ratio": cameraHeight / cameraWidth } as CSSProperties}
            >
              <Enter way="turn" at={[0.08, 0.5]} className={cn(stage.first, LIFTED)}>
                <MovingScreen
                  lang={lang}
                  name="watch-scene"
                  alt={text("scenePanelAlt")}
                  follows="watch"
                  stillAt={9}
                />
              </Enter>
              <Enter way="turn" at={[0.24, 0.7]} className={LIFTED}>
                <MovingScreen
                  lang={lang}
                  name="watch-camera"
                  alt={text("sceneCameraAlt")}
                  follows="watch"
                  stillAt={9}
                />
              </Enter>
            </div>
          </div>
        </FilmStage>
        <div className="mt-[clamp(56px,7vw,110px)] grid items-center gap-7 min-[821px]:grid-cols-[minmax(0,.62fr)_minmax(0,1fr)] min-[821px]:gap-0">
          <div className={GUTTER}>
            <h2 className={HEADING}>
              <Phrases text={text("skyboxTitle")} />
            </h2>
            <p className={cn(BODY, "mt-4")}>{text("skyboxText")}</p>
          </div>
          <LightDial label={text("skyboxFilmLabel")} angleLabel={text("skyboxAngle")} />
        </div>
      </section>

      <section {...section("flowers")}>
        <FlowerMap
          lang={lang}
          texts={{
            map: text("dataMapLabel"),
            date: text("dataDate"),
            towns: Object.fromEntries(TOWNS.map(({ key }) => [key, text(`data${key}`)])) as Record<
              Town,
              string
            >,
            // Filled in by the component as the reader changes the values.
            dayComment: text("dataCodeDay", { date: "{{date}}" }),
            topComment: text("dataCodeHeight", { times: "{{times}}" }),
            sunComment: text("dataCodeSun"),
            dayValue: text("dataDayValue"),
            topValue: text("dataHeightValue"),
            sunValue: text("dataSunValue"),
            runsHere: text("dataRunsHere"),
            restart: text("dataRestart"),
          }}
        >
          <h2 className={HEADING}>
            <Phrases text={text("dataTitle")} />
          </h2>
          <p className={cn(BODY, "mt-4")}>{text("dataText")}</p>
        </FlowerMap>
      </section>

      <section {...section("tokyo")}>
        <FilmStage length={120} film={<FilmVideo film="tokyo" label={text("easingFilmLabel")} />}>
          <Enter way="shade" at={[0.05, 0.36]} className={cn(stage.shade, SHADE.high)} />
          <div className={cn(stage.layer, stage.easing)}>
            <Enter way="text" at={[0.4, 0.66]} className={stage.text}>
              <StageText title={text("easingTitle")} text={text("easingText")} />
            </Enter>
            <EasingDemo
              lang={lang}
              graphAlt={text("easingGraphAlt")}
              listAlt={text("easingListAlt")}
            />
          </div>
        </FilmStage>
      </section>

      <section {...section("nodes")}>
        <FilmStage
          length={120}
          film={
            <NodesFilm lang={lang} label={text("nodesFilmLabel")} alt={text("nodesGraphAlt")} />
          }
        >
          <div className={cn(stage.layer, stage.nodes)}>
            <Enter way="text" at={[0.55, 0.8]} className={stage.text}>
              <StageText title={text("nodesTitle")} text={text("nodesText")} />
            </Enter>
          </div>
        </FilmStage>
      </section>

      <section {...section("effects")}>
        <SectionHead title={text("effectsTitle")} text={text("effectsText")} />
        <Screens>
          <EffectsLibrary
            lang={lang}
            name="effects"
            alt={text("effectsListAlt")}
            className="max-[820px]:hidden"
          />
          <EffectsLibrary
            lang={lang}
            name="effects-narrow"
            alt={text("effectsListAlt")}
            className="min-[821px]:hidden"
          />
        </Screens>
      </section>

      <section {...section("audio")}>
        <SectionHead title={text("audioTitle")} text={text("audioText")} />
        {/* Both are as high as the other on a wide page. */}
        <Screens className="grid items-start gap-3 min-[821px]:grid-cols-[minmax(0,1.86fr)_minmax(0,.83fr)] min-[821px]:gap-4">
          <div className={PLAYING_WINDOW}>
            <PlayingEditor
              lang={lang}
              film="reel"
              name="audio"
              screen={SCREENS.audio}
              stillFrame={122}
              label={text("audioEditorAlt")}
            />
          </div>
          <MovingScreen lang={lang} name="equalizer" alt={text("audioEqualizerAlt")} />
        </Screens>
      </section>

      <section {...section("agent")}>
        <SectionHead title={text("agentTitle")} text={text("agentText")} />
        {/* On a phone the whole editor is too small to read, so there are its preview and the agent. */}
        <Screens>
          <div className={cn(PLAYING_WINDOW, "max-[820px]:hidden")}>
            <PlayingEditor
              lang={lang}
              film="agent"
              screen={SCREENS.agent}
              stillFrame={AGENT_STILL * 15}
              poster={filmPoster("agent")}
              label={text("agentEditorAlt")}
            />
          </div>
          <div className="grid gap-3 min-[821px]:hidden">
            <div className={WINDOW}>
              <FilmVideo film="agent" label={text("agentFilmLabel")} />
            </div>
            <MovingScreen
              lang={lang}
              name="agent-chat"
              alt={text("agentPanelAlt")}
              follows="agent"
              stillAt={AGENT_STILL}
            />
          </div>
          <p className="mt-3 text-xs leading-relaxed text-lp-muted [overflow-wrap:anywhere]">
            {text("agentCaption")}
          </p>
        </Screens>
      </section>

      <section className={cn(GUTTER, SECTION_GAP)}>
        <h2 className={HEADING}>{text("moreTitle")}</h2>
        <dl className="mt-9 grid gap-x-12 gap-y-6 min-[821px]:grid-cols-3 min-[821px]:gap-y-9">
          {MORE.map((name) => (
            <div key={name} className="min-w-0">
              <dt className="mb-1 text-[17px] font-bold">{text(`more${name}`)}</dt>
              <dd className="text-[15px] leading-[1.7] text-lp-muted">{text(`more${name}Text`)}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section {...section("store")}>
        <SectionHead title={text("storeTitle")} text={text("storeText")} />
        <Screens>
          <ExtensionList lang={lang} packages={packages} />
          <Link href={`/${lang}/store`} className={LP_BUTTON_GHOST}>
            {text("storeBrowse")}
          </Link>
        </Screens>
      </section>

      <section id={DOWNLOAD_SECTION_ID} className={cn(GUTTER, SECTION_GAP, ANCHOR, "text-lp-text")}>
        <h2 className={HEADING}>{text("downloadTitle")}</h2>
        <DownloadList
          t={t}
          version={cta.version}
          downloads={cta.downloads}
          releasesHref={releasesHref}
        />
      </section>

      <section className={cn(GUTTER, SECTION_GAP)}>
        <h2 className="mb-1.5 text-[15px] font-bold">{text("creditsTitle")}</h2>
        <p className="max-w-[64em] text-[13px] leading-[1.8] text-lp-muted">
          {text("creditsText")}
        </p>
      </section>
    </main>
  );
}

function ExtensionList({ lang, packages }: { lang: string; packages: LandingPackage[] }) {
  if (packages.length === 0) return null;
  return (
    <ul className="mb-8 grid gap-x-12 gap-y-6 min-[821px]:grid-cols-3">
      {packages.map((pkg) => (
        <li key={pkg.id} className="min-w-0">
          <Link
            href={`/${lang}/store/${pkg.name}`}
            className="group flex min-h-12 items-center gap-3.5 rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
          >
            {pkg.iconFileUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                {...contentImageSources(pkg.iconFileUrl, "icon")}
                width={48}
                height={48}
                alt=""
                loading="lazy"
                className="size-12 flex-none rounded-[10px] object-cover"
              />
            ) : (
              <span className="size-12 flex-none rounded-[10px] bg-lp-surface2" />
            )}
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <strong className="block text-[15px] leading-normal font-bold underline-offset-4 group-hover:underline">
                {pkg.displayName}
              </strong>
              <span className="line-clamp-2 text-[13px] leading-normal text-lp-muted">
                {pkg.shortDescription}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
