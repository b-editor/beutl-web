import "server-only";
import { ImageResponse } from "next/og";
import { CONTENT_IMAGE_VARIANTS } from "./content-image";
import { serveContent } from "./serve-content";
import { type SocialCard, SOCIAL_CARD_SIZE } from "./social-card";
import { LOGO_HEIGHT, LOGO_SVG, LOGO_WIDTH } from "./social-card-logo";

const BACKGROUND = "#0e0e0f";
const MUTED = "#b9bac0";
const ACCENT = "#7ea6ff";
const PICTURE = CONTENT_IMAGE_VARIANTS["card-592"];

/**
 * カード 1 枚に載せる画像の合計の上限。1 枚あたりは、これを載せる枚数で割る。
 *
 * 変換できているあいだは届かない。変換の上限に達すると元の画像が返り、描画はそれを
 * 展開してまとめて持つので、1 枚ごとの上限だけでは Worker のメモリの上限に届きうる。
 */
const MAX_CARD_PIXELS = 5_000_000;
const MAX_CARD_BYTES = 8 * 1024 * 1024;

const FETCH_TIMEOUT_MS = 5000;

/**
 * Noto Sans JP に字の無い言語。無い字は描画が標準の太さで補うので、太字の題名で浮いて見える。
 * Noto Sans JP の欧文は Source Sans から作られている。
 */
const FONT_FAMILIES: Record<string, string> = {
  ko: "Noto Sans KR",
  pl: "Source Sans 3",
  tr: "Source Sans 3",
  "zh-CN": "Noto Sans SC",
};

interface Font {
  name: string;
  data: ArrayBuffer;
  weight: 400 | 700;
  style: "normal";
}

interface Picture {
  src: string;
  width: number;
  height: number;
}

/** 使う字だけを含むフォント。User-Agent を名乗らないと、描画が読める TrueType が返る。 */
async function loadFont(family: string, weight: Font["weight"], text: string): Promise<Font> {
  const url = new URL("https://fonts.googleapis.com/css2");
  url.searchParams.set("family", `${family}:wght@${weight}`);
  url.searchParams.set("text", [...new Set(text)].sort().join(""));
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const css = await fetch(url, { signal });
  const source = css.ok
    ? /src: url\((https:[^)]+)\) format\('(?:truetype|opentype)'\)/u.exec(await css.text())
    : null;
  if (!source) throw new Error(`Google Fonts returned no font for ${family} (${css.status})`);
  const font = await fetch(source[1], { signal });
  if (!font.ok) throw new Error(`Could not download ${family} (${font.status})`);
  return { name: family, data: await font.arrayBuffer(), weight, style: "normal" };
}

function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.byteLength < 24 || signature.some((byte, i) => bytes[i] !== byte)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/**
 * 公開中の画像を、カードの枠に収まる大きさの PNG で読む。誰でも見られるかの判定、縮小、
 * キャッシュは、画像を配る経路に任せる。変換の上限に達していると元の画像が返るので、
 * 描けるものだけを使う。
 */
async function loadPicture(
  origin: string,
  path: string,
  { pixels, bytes: maxBytes }: { pixels: number; bytes: number },
): Promise<Picture | null> {
  const url = new URL(path, origin);
  url.searchParams.set("image", "card-592");
  const fileId = url.pathname.split("/").at(-1)!;
  const response = await serveContent(new Request(url), fileId);
  const length = Number(response.headers.get("Content-Length") ?? Number.NaN);
  if (response.status !== 200 || !(length <= maxBytes)) {
    void response.body?.cancel().catch(() => {
      // 読まない本文を閉じるだけなので、失敗しても結果は変わらない。
    });
    return null;
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const size = pngSize(bytes);
  if (!size || size.width * size.height > pixels) return null;
  return { src: `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`, ...size };
}

/** 欧文は全角のおよそ 0.6 文字ぶんの幅を取る。 */
const widthInEms = (text: string) =>
  [...text].reduce((width, char) => width + (char.codePointAt(0)! < 0x1100 ? 0.6 : 1), 0);

/** `Contoso.SequentialExporter` のような空白の無い名前を、語の境目で折り返せるようにする。 */
const breakable = (title: string) => title.replace(/(?<=[a-z\d.])(?=[A-Z])/gu, "\u200b");

/** 1 行に収まる大きさ。`min` でも収まらなければ、`min` のまま折り返す。 */
export function titleSize(title: string, width: number, max: number, min: number): number {
  return Math.max(min, Math.min(max, Math.floor(width / widthInEms(title))));
}

function Logo({ height }: { height: number }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      alt=""
      src={`data:image/svg+xml;base64,${btoa(LOGO_SVG)}`}
      width={Math.round((height * LOGO_WIDTH) / LOGO_HEIGHT)}
      height={height}
      style={{ position: "absolute", left: 64, bottom: 60 }}
    />
  );
}

function Icon({ picture, size }: { picture: Picture; size: number }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      alt=""
      src={picture.src}
      width={size}
      height={size}
      style={{ borderRadius: Math.round(size * 0.18), objectFit: "cover" }}
    />
  );
}

/** 折り返す文。`lines` 行を超えたら省く。 */
function Lines({
  text,
  lines,
  size,
  lineHeight,
  color,
  bold,
  marginTop = 0,
}: {
  text: string;
  lines: number;
  size: number;
  lineHeight: number;
  color?: string;
  bold?: boolean;
  marginTop?: number;
}) {
  return (
    <div
      style={{
        display: "block",
        lineClamp: lines,
        wordBreak: "break-word",
        marginTop,
        fontSize: size,
        fontWeight: bold ? 700 : 400,
        lineHeight,
        color,
      }}
    >
      {text}
    </div>
  );
}

/** 左に名前と説明、右に画像。スクリーンショットが無ければアイコンを大きく置く。 */
function PictureCard({
  card,
  icon,
  picture,
}: {
  card: SocialCard;
  icon: Picture | null;
  picture: Picture | null;
}) {
  const width = 460;
  const size = titleSize(card.title, width, 56, 40);
  const wraps = widthInEms(card.title) * size > width;
  const scale = picture
    ? Math.min(1, PICTURE.width / picture.width, PICTURE.height / picture.height)
    : 1;
  return (
    <>
      <div
        style={{
          position: "absolute",
          left: 64,
          top: 64,
          width,
          display: "flex",
          flexDirection: "column",
        }}
      >
        {icon ? <Icon picture={icon} size={104} /> : null}
        <Lines
          text={breakable(card.title)}
          lines={2}
          size={size}
          lineHeight={1.25}
          bold
          marginTop={icon ? 28 : 0}
        />
        <Lines
          text={card.text}
          lines={wraps ? 3 : 4}
          size={25}
          lineHeight={1.6}
          color={MUTED}
          marginTop={18}
        />
      </div>
      <div
        style={{
          position: "absolute",
          left: 560,
          top: 48,
          width: PICTURE.width,
          height: PICTURE.height,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {picture ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            alt=""
            src={picture.src}
            width={Math.round(picture.width * scale)}
            height={Math.round(picture.height * scale)}
            style={{ borderRadius: 12, border: "1px solid rgba(255,255,255,0.14)" }}
          />
        ) : icon ? (
          <Icon picture={icon} size={400} />
        ) : null}
      </div>
    </>
  );
}

/** 名前と文を幅いっぱいに置き、アイコンがあれば下に並べる。 */
function TextCard({ card, icons }: { card: SocialCard; icons: Picture[] }) {
  const width = SOCIAL_CARD_SIZE.width - 64 * 2;
  const size = titleSize(card.title, width, icons.length > 0 ? 68 : 88, 56);
  return (
    <div
      style={{
        position: "absolute",
        left: 64,
        top: 72,
        width,
        display: "flex",
        flexDirection: "column",
      }}
    >
      {card.label ? (
        <div style={{ display: "flex", marginBottom: 28, fontSize: 28, color: ACCENT }}>
          {card.label}
        </div>
      ) : null}
      <Lines
        text={breakable(card.title)}
        lines={icons.length > 0 ? 1 : 2}
        size={size}
        lineHeight={1.25}
        bold
      />
      <Lines text={card.text} lines={3} size={30} lineHeight={1.55} color={MUTED} marginTop={20} />
      {icons.length > 0 ? (
        <div style={{ display: "flex", marginTop: 40, gap: 30 }}>
          {icons.map((icon, i) => (
            <Icon key={i} picture={icon} size={190} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * カードを PNG で描く。フォントが取れないと文字が出ないので、そのときは失敗させる。
 * `complete` は、載せるはずの画像がすべて入ったか。画像を読むので withOwnDb の中で呼ぶ。
 */
export async function renderSocialCard(
  card: SocialCard,
  origin: string,
): Promise<{ bytes: ArrayBuffer; complete: boolean }> {
  const iconPaths = card.icons ?? [];
  const count = [card.icon, card.picture, ...iconPaths].filter(Boolean).length;
  const share = { pixels: MAX_CARD_PIXELS / count, bytes: MAX_CARD_BYTES / count };
  const load = (path: string | undefined) => (path ? loadPicture(origin, path, share) : null);
  const families = [FONT_FAMILIES[card.lang], "Noto Sans JP"].filter((name) => name !== undefined);
  const [icon, picture, icons, fonts] = await Promise.all([
    load(card.icon),
    load(card.picture),
    Promise.all(iconPaths.map(load)),
    Promise.all(
      families.flatMap((family) => [
        loadFont(family, 700, `${card.title}…`),
        loadFont(family, 400, `${card.label ?? ""}${card.text}…`),
      ]),
    ),
  ]);

  const response = new ImageResponse(
    <div
      style={{
        position: "relative",
        display: "flex",
        width: "100%",
        height: "100%",
        color: "#ffffff",
        backgroundColor: BACKGROUND,
        fontFamily: families.map((family) => `"${family}"`).join(", "),
      }}
    >
      {icon || picture ? (
        <PictureCard card={card} icon={icon} picture={picture} />
      ) : (
        <TextCard card={card} icons={icons.filter((item) => item !== null)} />
      )}
      <Logo height={46} />
    </div>,
    { ...SOCIAL_CARD_SIZE, fonts },
  );
  return {
    bytes: await response.arrayBuffer(),
    complete:
      (!card.icon || icon !== null) &&
      (!card.picture || picture !== null) &&
      icons.every((item) => item !== null),
  };
}
