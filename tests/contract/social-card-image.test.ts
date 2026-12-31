import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({ serveContent: vi.fn(), fetch: vi.fn() }));
vi.mock("next/og", () => ({ ImageResponse: class extends Response {} }));
vi.mock("@/lib/serve-content", () => ({ serveContent: mocks.serveContent }));

import { renderSocialCard, titleSize } from "@/lib/social-card-image";
import type { SocialCard } from "@/lib/social-card";

/** 大きさだけを持つ PNG。 */
function png(width: number, height: number, length = 24) {
  const bytes = new Uint8Array(length);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return () => new Response(bytes, { headers: { "Content-Length": String(length) } });
}

const card = (rest: Partial<SocialCard>): SocialCard => ({
  lang: "ja",
  title: "集中線",
  text: "集中線を描く",
  ...rest,
});
const five = ["a", "b", "c", "d", "e"].map((id) => `/api/contents/${id}`);
const isComplete = async (rest: Partial<SocialCard>) =>
  (await renderSocialCard(card(rest), "https://beutl.example")).complete;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.fetch.mockImplementation(async (input: URL | string) =>
    String(input).startsWith("https://fonts.googleapis.com/")
      ? new Response("src: url(https://fonts.gstatic.com/l/font) format('truetype');")
      : new Response(new Uint8Array(4)),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("social card pictures", () => {
  it("asks for the preset that the renderer can draw", async () => {
    mocks.serveContent.mockImplementation(async () => png(592, 333)());
    expect(await isComplete({ icon: five[0], picture: five[1] })).toBe(true);
    const [request, fileId] = mocks.serveContent.mock.calls[0] as [Request, string];
    expect(request.url).toBe("https://beutl.example/api/contents/a?image=card-592");
    expect(fileId).toBe("a");
  });

  // 変換の上限に達すると元の画像が返る。まとめて展開するので、合計で抑える。
  it("limits the untransformed pictures of a card together, not one by one", async () => {
    mocks.serveContent.mockImplementation(async () => png(1600, 1600)());
    expect(await isComplete({ picture: five[0] })).toBe(true);
    expect(await isComplete({ icons: five })).toBe(false);
  });

  it("does not read a picture that is too large, or no PNG", async () => {
    const cancel = vi.fn();
    mocks.serveContent.mockResolvedValueOnce(
      new Response(new ReadableStream({ cancel }), {
        headers: { "Content-Length": String(9 * 1024 * 1024) },
      }),
    );
    expect(await isComplete({ picture: five[0] })).toBe(false);
    expect(cancel).toHaveBeenCalled();

    mocks.serveContent.mockResolvedValueOnce(
      new Response("RIFF....WEBP", { headers: { "Content-Length": "12" } }),
    );
    expect(await isComplete({ picture: five[0] })).toBe(false);
  });

  it("fails without a font, since the text would be missing", async () => {
    mocks.fetch.mockResolvedValue(new Response(null, { status: 503 }));
    await expect(isComplete({})).rejects.toThrow("Google Fonts");
  });
});

describe("social card title", () => {
  it("shrinks to one line, down to the smallest size", () => {
    expect(titleSize("集中線", 460, 56, 40)).toBe(56);
    expect(titleSize("モーショントラッキング", 460, 56, 40)).toBe(41);
    expect(titleSize("Contoso.SequentialImageExporter", 460, 56, 40)).toBe(40);
  });
});
