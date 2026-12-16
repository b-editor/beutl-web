"use client";

import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { useTranslation } from "@beutl/ui/i18n-client";
import { Button } from "@beutl/ui/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@beutl/ui/ui/dialog";
import { Input } from "@beutl/ui/ui/input";
import { Label } from "@beutl/ui/ui/label";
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
import { removeRemoteDevice, renameRemoteDevice } from "./remote-device-actions";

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
  const [renaming, setRenaming] = useState<RemoteDevice | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameFailed, setRenameFailed] = useState(false);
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

  function startRename(device: RemoteDevice) {
    setRenaming(device);
    setRenameValue(device.name);
    setRenameFailed(false);
  }

  async function rename(event: FormEvent) {
    event.preventDefault();
    if (!renaming || pending !== null) return;
    setPending(renaming.fingerprint);
    setRenameFailed(false);
    try {
      const result = await renameRemoteDevice(renaming.fingerprint, renameValue);
      if (!result.success || !result.name) throw new Error("Remote device rename failed");
      const name = result.name;
      setDevices((items) =>
        items.map((item) => (item.fingerprint === renaming.fingerprint ? { ...item, name } : item)),
      );
      setRenaming(null);
    } catch {
      // Keep the dialog open so the user can correct the name or retry.
      setRenameFailed(true);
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
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                disabled={pending !== null}
                onClick={() => startRename(device)}
              >
                {t("account:remoteDevices.rename")}
              </Button>
              <AlertDialog>
                <AlertDialogTrigger
                  render={<Button variant="outline" disabled={pending !== null} />}
                >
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
          </div>
        ))}
      </div>
      <Dialog
        open={renaming !== null}
        onOpenChange={(open) => {
          if (!open && pending === null) setRenaming(null);
        }}
      >
        <DialogContent>
          <form onSubmit={(event) => void rename(event)}>
            <DialogHeader className="text-left">
              <DialogTitle>{t("account:remoteDevices.renameTitle")}</DialogTitle>
            </DialogHeader>
            <div className="space-y-2 py-4">
              <Label htmlFor="remote-device-name">{t("account:remoteDevices.name")}</Label>
              <Input
                id="remote-device-name"
                value={renameValue}
                onChange={(event) => setRenameValue(event.target.value)}
                maxLength={100}
                disabled={pending !== null}
                autoFocus
              />
            </div>
            {renameFailed && (
              <p role="alert" className="text-sm text-destructive">
                {t("account:remoteDevices.renameFailed")}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={pending !== null}
                onClick={() => setRenaming(null)}
              >
                {t("cancel")}
              </Button>
              <Button type="submit" disabled={pending !== null || !renameValue.trim()}>
                {pending !== null && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {t("save")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
