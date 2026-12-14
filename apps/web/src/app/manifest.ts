import type { MetadataRoute } from "next";

// vinext serves this at /manifest.webmanifest. The site is used as an
// installed web app entry (account/store) often enough that the icon and
// theme metadata are worth declaring; colors match the dark default theme.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Beutl",
    short_name: "Beutl",
    description: "Beutl — free and open source video editor.",
    start_url: "/",
    display: "standalone",
    background_color: "#0a0a0c",
    theme_color: "#0a0a0c",
    icons: [
      { src: "/img/logo_mark.png", sizes: "256x256", type: "image/png" },
      { src: "/img/logo.png", sizes: "128x128", type: "image/png" },
    ],
  };
}
