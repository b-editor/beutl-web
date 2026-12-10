type SocialLink = {
  href: `https://${string}`;
  iconSrc: string;
  label: string;
};

export const socialLinks: SocialLink[] = [
  {
    href: "https://github.com/b-editor",
    iconSrc: "/img/github-color.svg",
    label: "GitHub",
  },
  {
    href: "https://x.com/yuto_daisensei",
    iconSrc: "/img/x.svg",
    label: "X",
  },
  {
    href: "https://discord.gg/Bm3pnVc928",
    iconSrc: "/img/discord.svg",
    label: "Discord",
  },
];

export type NavLinkKey =
  | "docs"
  | "store"
  | "dashboard"
  | "terms"
  | "privacy"
  | "commercialTransactions"
  | "telemetry";

export function navHref(key: NavLinkKey, lang: string) {
  switch (key) {
    case "docs":
      return `https://docs.beutl.beditor.net/${lang}` as const;
    case "store":
      return `/${lang}/store` as const;
    case "dashboard":
      return `/${lang}/dashboard` as const;
    case "terms":
      return `/${lang}/docs/terms` as const;
    case "privacy":
      return `/${lang}/docs/privacy` as const;
    case "commercialTransactions":
      return `/${lang}/docs/specified-commercial-transactions-act` as const;
    case "telemetry":
      return `/${lang}/docs/telemetry` as const;
  }
}
