"use client";

import { useState } from "react";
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
import { removeRemoteDevice } from "./remote-device-actions";

type RemoteDevice = {
  fingerprint: string;
  role: "host" | "client";
  name: string;
  platform: string;
  version: string;
  lastSeenAt: string;
};

export function RemoteDevices({
  lang,
  initialDevices,
}: {
  lang: string;
  initialDevices: RemoteDevice[];
}) {
  const { t } = useTranslation(lang);
  const [devices, setDevices] = useState(initialDevices);
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // UTC, so that the server and the browser render the same day.
  const date = (value: string) =>
    new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value));

  async function remove(fingerprint: string) {
    setPending(fingerprint);
    setFailed(false);
    try {
      const result = await removeRemoteDevice(fingerprint);
      if (!result.success) throw new Error("Remote device removal failed");
      setDevices((items) => items.filter((item) => item.fingerprint !== fingerprint));
    } catch {
      // Preserve the device in the list and let the user retry the failed action.
      setFailed(true);
    } finally {
      setPending(null);
    }
  }

  return (
    <section
      className="mt-4 rounded-lg border text-card-foreground"
      aria-labelledby="remote-devices-heading"
    >
      <h3 id="remote-devices-heading" className="m-6 mb-4 font-bold">
        {t("account:remoteDevices.title")}
      </h3>
      <Separator />
      <div className="space-y-4 px-6 py-4">
        <p className="text-sm text-muted-foreground">{t("account:remoteDevices.description")}</p>
        {failed && (
          <p role="alert" className="text-sm text-destructive">
            {t("account:remoteDevices.removeFailed")}
          </p>
        )}
        {devices.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("account:remoteDevices.empty")}</p>
        )}
        {devices.map((device) => (
          <div
            key={device.fingerprint}
            className="flex flex-wrap items-center justify-between gap-3"
          >
            <div className="min-w-0 flex-1">
              <p className="font-medium wrap-anywhere">{device.name}</p>
              <p className="text-sm text-muted-foreground wrap-anywhere">
                {device.role === "client" ? "Beutl Mobile" : "Beutl Desktop"} · {device.platform}{" "}
                {device.version}
              </p>
              <p className="text-sm text-muted-foreground">
                {t("account:remoteDevices.lastSeen", { date: date(device.lastSeenAt) })}
              </p>
            </div>
            <AlertDialog>
              <AlertDialogTrigger render={<Button variant="outline" disabled={pending !== null} />}>
                {t("account:remoteDevices.remove")}
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle className="wrap-anywhere">
                    {t("account:remoteDevices.removeConfirm", {
                      name: device.name,
                      // The name is rendered as text by React, so i18next must not escape it.
                      interpolation: { escapeValue: false },
                    })}
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    {t("account:remoteDevices.removeNote")}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                  <AlertDialogAction onClick={() => void remove(device.fingerprint)}>
                    {t("account:remoteDevices.remove")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        ))}
      </div>
    </section>
  );
}
