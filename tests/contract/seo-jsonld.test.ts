import { describe, expect, it, vi } from "vite-plus/test";
import { breadcrumbJsonLd, JsonLd } from "@/components/json-ld";

// siteOrigin は環境変数を都度読むため、開発者のローカル設定に左右されないよう
// テスト内では未設定にして本番オリジンへ寄せる。
vi.stubEnv("METADATA_BASE_URL", "");
vi.stubEnv("PUBLIC_ORIGIN", "");

describe("JsonLd", () => {
  it("escapes script-terminating sequences in package-authored text", () => {
    const element = JsonLd({ data: { name: "</script><script>alert(1)</script>" } });
    expect(element.type).toBe("script");
    expect(element.props.type).toBe("application/ld+json");
    const html = element.props.dangerouslySetInnerHTML.__html as string;
    expect(html).not.toContain("</script>");
    expect(html).toContain("\\u003c/script>");
  });

  it("builds absolute breadcrumb items in order", () => {
    const data = breadcrumbJsonLd([
      { name: "Beutl", path: "/en" },
      { name: "Store", path: "/en/store" },
    ]);
    expect(data).toEqual({
      "@type": "BreadcrumbList",
      itemListElement: [
        {
          "@type": "ListItem",
          position: 1,
          name: "Beutl",
          item: "https://beutl.beditor.net/en",
        },
        {
          "@type": "ListItem",
          position: 2,
          name: "Store",
          item: "https://beutl.beditor.net/en/store",
        },
      ],
    });
  });
});
