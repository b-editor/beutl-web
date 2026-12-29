import type { Translator } from "@beutl/i18n";
import { cn } from "@beutl/core";
import type { AppDownload } from "@/lib/app-download";
import { PLATFORMS } from "./platform-logos";

export const DOWNLOAD_SECTION_ID = "download";

const ARCH_NAMES = { x64: "x64", arm64: "ARM64" } as const;

/** The heading already names the platform, so a label only tells its files apart. */
function downloadLabel(download: AppDownload, t: Translator): string {
  switch (download.type) {
    case "installer":
      return t("main:downloadInstaller", { arch: ARCH_NAMES[download.arch] });
    case "app":
      return t(download.arch === "arm64" ? "main:downloadAppleSilicon" : "main:downloadIntelMac");
    case "flatpak":
      return t("main:downloadFlatpak", { arch: ARCH_NAMES[download.arch] });
    case "zip":
      return t("main:downloadZip", { arch: ARCH_NAMES[download.arch] });
  }
}

const FILE_LINK =
  "inline-flex min-h-11 items-center rounded-sm text-[15px] underline decoration-white/30 underline-offset-[5px] outline-none hover:decoration-white focus-visible:ring-[3px] focus-visible:ring-ring";

/** Every file of the latest release, or the releases page when none is registered. */
export default function DownloadList({
  t,
  version,
  downloads,
  releasesHref,
}: {
  t: Translator;
  version: string | null;
  downloads: AppDownload[];
  releasesHref: string;
}) {
  return (
    <>
      {downloads.length > 0 ? (
        <div className="mt-9 grid gap-x-12 gap-y-7 min-[821px]:grid-cols-3">
          {PLATFORMS.map(({ os, nameKey }) => {
            const files = downloads.filter((download) => download.os === os);
            if (files.length === 0) return null;
            return (
              <div key={os}>
                <h3 className="mb-1.5 text-[17px] font-bold">{t(`main:${nameKey}`)}</h3>
                <ul>
                  {files.map((file) => (
                    <li key={`${file.type}-${file.arch}`}>
                      <a href={file.url} className={FILE_LINK}>
                        {downloadLabel(file, t)}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      ) : (
        <a href={`${releasesHref}/latest`} className={cn(FILE_LINK, "mt-6")}>
          {t("main:download")}
        </a>
      )}
      <p className="mt-7 text-[13px] leading-relaxed text-lp-muted">
        {version && (
          <>
            v{version}
            {" · "}
            <a
              href={`${releasesHref}/tag/v${version}`}
              className="underline underline-offset-4 hover:text-lp-text"
            >
              {t("main:releaseNotes")}
            </a>
            {" · "}
          </>
        )}
        <a href={releasesHref} className="underline underline-offset-4 hover:text-lp-text">
          {t("main:moreDownloads")}
        </a>
        <br />
        {t("main:platformVerified")}
      </p>
    </>
  );
}
