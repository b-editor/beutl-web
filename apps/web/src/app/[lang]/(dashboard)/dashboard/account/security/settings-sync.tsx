"use client";

import { useState } from "react";
import { formatBytes } from "@beutl/core";
import { useTranslation } from "@beutl/ui/i18n-client";
import { Button } from "@beutl/ui/ui/button";
import { Separator } from "@beutl/ui/ui/separator";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@beutl/ui/ui/alert-dialog";
import { deleteAllSyncedData, removeEnvironment } from "./settings-sync-actions";
import type { SettingsSyncActionResult, SettingsSyncOverview } from "./settings-sync-overview";

type Failure = "removeFailed" | "deleteAllFailed";

// The desktop app stores the name of its platform, which is "OSX" on a Mac.
function osName(os: string) {
  const names: Record<string, string> = { WINDOWS: "Windows", OSX: "macOS", LINUX: "Linux" };
  const key = os.toUpperCase();
  return Object.hasOwn(names, key) ? names[key] : os;
}

export function SettingsSync({
  lang,
  initialOverview,
}: {
  lang: string;
  initialOverview: SettingsSyncOverview;
}) {
  const { t } = useTranslation(lang);
  const [overview, setOverview] = useState(initialOverview);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  // Names and dates are rendered as text, so i18next must not escape them.
  const text = (key: string, values?: Record<string, unknown>) =>
    t(`account:settingsSync.${key}`, { ...values, interpolation: { escapeValue: false } });
  // UTC, so that the server and the browser render the same day.
  const date = (value: string) =>
    new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value));

  async function run(action: () => Promise<SettingsSyncActionResult>, failed: Failure) {
    setPending(true);
    setFailure(null);
    try {
      const result = await action();
      if (!result.success) throw new Error("Settings sync action failed");
      setOverview(result.overview);
    } catch {
      // The list stays as it is, so the user can retry. A retry also finishes
      // a removal that stopped between the two documents.
      setFailure(failed);
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      className="mt-4 rounded-lg border text-card-foreground"
      aria-labelledby="settings-sync-heading"
    >
      <h3 id="settings-sync-heading" className="m-6 mb-4 font-bold">
        {text("title")}
      </h3>
      <Separator />
      {failure && (
        <p role="alert" className="px-6 pt-4 text-sm text-destructive">
          {text(failure)}
        </p>
      )}
      {!overview.hasData && (
        <p className="px-6 py-4 text-sm text-muted-foreground">{text("empty")}</p>
      )}
      {/* Lines only between the parts that are there. */}
      <div className="divide-y">
        {overview.rows.length > 0 && (
          <div className="px-6 py-4">
            <h4 className="text-sm font-medium text-muted-foreground">{text("data")}</h4>
            <ul className="mt-3 space-y-3">
              {overview.rows.map((row) => (
                <li key={row.id}>
                  <p className="font-medium wrap-anywhere">
                    {row.category
                      ? text(`categories.${row.category}`, { count: row.count })
                      : row.id}
                  </p>
                  <p className="text-sm text-muted-foreground wrap-anywhere">
                    {formatBytes(row.size)} ·{" "}
                    {row.deviceName
                      ? text("changedFrom", { date: date(row.updatedAt), device: row.deviceName })
                      : text("changed", { date: date(row.updatedAt) })}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        )}
        {overview.environments.length > 0 && (
          <div className="px-6 py-4">
            <h4 className="text-sm font-medium text-muted-foreground">{text("environments")}</h4>
            <ul className="mt-3 space-y-4">
              {overview.environments.map((environment) => (
                <li
                  key={environment.id}
                  className="flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-medium wrap-anywhere">{environment.name}</p>
                    <p className="text-sm text-muted-foreground wrap-anywhere">
                      {[
                        environment.os && osName(environment.os),
                        environment.clientVersion && `Beutl ${environment.clientVersion}`,
                        environment.lastSyncAt
                          ? text("lastSynced", { date: date(environment.lastSyncAt) })
                          : text("neverSynced"),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <AlertDialog>
                    <AlertDialogTrigger
                      render={
                        <Button
                          variant="outline"
                          disabled={pending}
                          aria-label={`${text("remove")} ${environment.name}`}
                        />
                      }
                    >
                      {text("remove")}
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle className="wrap-anywhere">
                          {text("removeConfirm", { name: environment.name })}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                          {text("removeDescription")}
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                        <AlertDialogAction
                          onClick={() =>
                            void run(() => removeEnvironment(environment.id), "removeFailed")
                          }
                        >
                          {text("remove")}
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </li>
              ))}
            </ul>
          </div>
        )}
        {overview.hasData && (
          <div className="flex justify-end px-6 py-4">
            <AlertDialog>
              <AlertDialogTrigger render={<Button variant="outline" disabled={pending} />}>
                {text("deleteAll")}
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{text("deleteAllConfirm")}</AlertDialogTitle>
                  <AlertDialogDescription>{text("deleteAllDescription")}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                  <AlertDialogAction
                    className="bg-destructive text-white hover:bg-destructive/90"
                    onClick={() => void run(deleteAllSyncedData, "deleteAllFailed")}
                  >
                    {text("deleteAll")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        )}
      </div>
    </section>
  );
}
