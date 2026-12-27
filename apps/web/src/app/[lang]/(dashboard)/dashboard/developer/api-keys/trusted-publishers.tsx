"use client";

import { useState, useTransition, type FormEvent } from "react";
import { Copy, FileCode2, Loader2, Plus, Trash2 } from "lucide-react";
import { nugetTrustedWorkflowExample, type ActionResult } from "@beutl/core";
import { useTranslation } from "@beutl/ui/i18n-client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@beutl/ui/ui/alert-dialog";
import { Badge } from "@beutl/ui/ui/badge";
import { Button } from "@beutl/ui/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@beutl/ui/ui/dialog";
import { Input } from "@beutl/ui/ui/input";
import { Label } from "@beutl/ui/ui/label";
import { Separator } from "@beutl/ui/ui/separator";
import { actionFailureKey } from "@/lib/action-error";
import { confirmWithPasskey } from "@/lib/passkey-confirmation";
import { addTrustedPublisher, removeTrustedPublisher } from "./trusted-publisher-actions";
import type { TrustedPublisherSettings, TrustedPublisherSummary } from "./trusted-publisher-types";

const RAW = { interpolation: { escapeValue: false } };

/** GitHub Actions workflows that publish NuGet packages without a stored API key. */
export function TrustedPublishers({
  lang,
  initialResult,
  passkeyUserId,
  userName,
  nugetOrigin,
}: {
  lang: string;
  initialResult: ActionResult<TrustedPublisherSummary[]>;
  /** Set for an account that has passkeys: it confirms with one before each addition. */
  passkeyUserId?: string;
  userName: string;
  nugetOrigin: string;
}) {
  const { t } = useTranslation(lang);
  const [publishers, setPublishers] = useState((initialResult.success && initialResult.data) || []);
  const [adding, setAdding] = useState(false);
  const [showing, setShowing] = useState<TrustedPublisherSummary>();
  const [removing, setRemoving] = useState<TrustedPublisherSummary>();
  const [removeError, setRemoveError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const date = (value: string) =>
    new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value));
  const remove = () => {
    if (!removing || pending) return;
    const { id } = removing;
    startTransition(async () => {
      setRemoveError(undefined);
      try {
        const result = await removeTrustedPublisher(id);
        if (!result.success) {
          setRemoveError(result.message);
          return;
        }
        setPublishers((rows) => rows.filter((row) => row.id !== id));
        setRemoving(undefined);
      } catch (error) {
        setRemoveError(
          t(actionFailureKey(error, "developer:trustedPublishing.errors.requestFailed")),
        );
      }
    });
  };

  return (
    <section
      id="trusted-publishing"
      className="mt-6 scroll-mt-6 rounded-lg border text-card-foreground"
      aria-labelledby="trusted-publishing-heading"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
        <div className="min-w-0 flex-1 basis-64 space-y-1">
          <h3 id="trusted-publishing-heading" className="font-bold text-md">
            Trusted Publishing
          </h3>
          <p className="text-sm text-muted-foreground">
            {t("developer:trustedPublishing.description")}
          </p>
        </div>
        <Button size="sm" disabled={!initialResult.success} onClick={() => setAdding(true)}>
          <Plus className="size-4" aria-hidden />
          {t("developer:trustedPublishing.add")}
        </Button>
      </div>
      <Separator />
      {!initialResult.success && (
        <p role="alert" className="px-6 py-4 text-sm text-destructive">
          {initialResult.message}
        </p>
      )}
      {initialResult.success && publishers.length === 0 && (
        <p className="px-6 py-4 text-sm text-muted-foreground">
          {t("developer:trustedPublishing.empty")}
        </p>
      )}
      {publishers.length > 0 && (
        <ul className="divide-y">
          {publishers.map((publisher) => (
            <li key={publisher.id} className="flex items-start gap-1 px-6 py-4">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <a
                    href={`https://github.com/${publisher.repository}`}
                    target="_blank"
                    rel="noreferrer"
                    className="break-all text-sm font-medium hover:underline"
                  >
                    {publisher.repository}
                  </a>
                  {publisher.confirmation && (
                    <Badge variant={publisher.confirmation.expired ? "destructive" : "secondary"}>
                      {t(
                        publisher.confirmation.expired
                          ? "developer:trustedPublishing.expired"
                          : "developer:trustedPublishing.unconfirmed",
                      )}
                    </Badge>
                  )}
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 break-all text-xs">
                  <span>{publisher.workflow}</span>
                  {publisher.environment && (
                    <span className="text-muted-foreground">
                      {t("developer:trustedPublishing.environmentName", {
                        name: publisher.environment,
                        ...RAW,
                      })}
                    </span>
                  )}
                </div>
                <p className="break-words text-xs text-muted-foreground">
                  {publisher.packageIds.length > 0
                    ? t("developer:trustedPublishing.packages", {
                        names: publisher.packageIds.join(", "),
                        ...RAW,
                      })
                    : t("developer:trustedPublishing.allPackages")}
                </p>
                <p className="text-xs text-muted-foreground">
                  {publisher.confirmation
                    ? t(
                        publisher.confirmation.expired
                          ? "developer:trustedPublishing.expiredHelp"
                          : "developer:trustedPublishing.unconfirmedHelp",
                        { date: date(publisher.confirmation.deadline), ...RAW },
                      )
                    : publisher.lastUsedAt
                      ? t("account:apiKeys.lastUsedAt", {
                          date: date(publisher.lastUsedAt),
                          ...RAW,
                        })
                      : t("account:apiKeys.neverUsed")}
                </p>
              </div>
              <Button
                size="icon"
                variant="ghost"
                aria-label={`${t("developer:trustedPublishing.example")} ${publisher.repository}`}
                onClick={() => setShowing(publisher)}
              >
                <FileCode2 className="size-4" aria-hidden />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label={`${t("developer:common.delete")} ${publisher.repository}`}
                onClick={() => {
                  setRemoveError(undefined);
                  setRemoving(publisher);
                }}
              >
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {adding && (
        <AddDialog
          lang={lang}
          passkeyUserId={passkeyUserId}
          onAdded={(publisher) => {
            setPublishers((rows) => [publisher, ...rows]);
            setAdding(false);
            setShowing(publisher);
          }}
          onClose={() => setAdding(false)}
        />
      )}
      {showing && (
        <ExampleDialog
          lang={lang}
          publisher={showing}
          code={nugetTrustedWorkflowExample({
            userName,
            environment: showing.environment,
            origin: nugetOrigin,
          })}
          onClose={() => setShowing(undefined)}
        />
      )}
      <AlertDialog
        open={!!removing}
        onOpenChange={(open) => {
          if (!open && !pending) setRemoving(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="break-all">
              {t("developer:trustedPublishing.confirmDelete", {
                name: `${removing?.repository} (${removing?.workflow})`,
                ...RAW,
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("developer:trustedPublishing.deleteDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {removeError && (
            <p role="alert" className="text-sm text-destructive">
              {removeError}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              disabled={pending}
              onClick={(event) => {
                event.preventDefault();
                remove();
              }}
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {t("developer:common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

const FIELDS = [
  { name: "repository", placeholder: "owner/repository", required: true },
  { name: "workflow", placeholder: "release.yml", required: true },
  { name: "environment", placeholder: "release", required: false },
  { name: "packageIds", placeholder: "Example.Library, Example.Extension", required: false },
] as const;

function AddDialog({
  lang,
  passkeyUserId,
  onAdded,
  onClose,
}: {
  lang: string;
  passkeyUserId?: string;
  onAdded: (publisher: TrustedPublisherSummary) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(lang);
  const [input, setInput] = useState<TrustedPublisherSettings>({
    repository: "",
    workflow: "",
    environment: "",
    packageIds: "",
  });
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const add = (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    startTransition(async () => {
      setError(undefined);
      const failed = "developer:trustedPublishing.errors.requestFailed";
      try {
        if (passkeyUserId && !(await confirmWithPasskey(passkeyUserId))) {
          setError(t(failed));
          return;
        }
        const result = await addTrustedPublisher(input);
        if (result.success && result.data) onAdded(result.data);
        else setError(result.message ?? t(failed));
      } catch (error) {
        setError(t(actionFailureKey(error, failed)));
      }
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent aria-describedby="trusted-publisher-scope">
        <DialogHeader className="text-left">
          <DialogTitle>{t("developer:trustedPublishing.add")}</DialogTitle>
          <DialogDescription id="trusted-publisher-scope">
            {t("developer:trustedPublishing.scope")}
          </DialogDescription>
        </DialogHeader>
        <form id="add-trusted-publisher" onSubmit={add} className="space-y-4">
          {FIELDS.map(({ name, placeholder, required }) => (
            <div key={name} className="space-y-2">
              <Label htmlFor={`trusted-publisher-${name}`}>
                {t(`developer:trustedPublishing.${name}`)}
              </Label>
              <Input
                id={`trusted-publisher-${name}`}
                aria-describedby={`trusted-publisher-${name}-help`}
                value={input[name]}
                placeholder={placeholder}
                required={required}
                maxLength={name === "packageIds" ? 12000 : 255}
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                disabled={pending}
                onChange={(event) =>
                  setInput((previous) => ({ ...previous, [name]: event.target.value }))
                }
              />
              <p id={`trusted-publisher-${name}-help`} className="text-xs text-muted-foreground">
                {t(`developer:trustedPublishing.${name}Help`)}
              </p>
            </div>
          ))}
        </form>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button type="submit" form="add-trusted-publisher" disabled={pending}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {t("developer:common.add")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ExampleDialog({
  lang,
  publisher,
  code,
  onClose,
}: {
  lang: string;
  publisher: TrustedPublisherSummary;
  code: string;
  onClose: () => void;
}) {
  const { t } = useTranslation(lang);
  const [notice, setNotice] = useState<string>();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setNotice(t("account:apiKeys.copied"));
    } catch {
      // Without the clipboard permission the text can still be selected.
      setNotice(t("account:apiKeys.copyFailed"));
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="grid-cols-[minmax(0,1fr)] sm:max-w-2xl"
        aria-describedby="trusted-publisher-example-help"
      >
        <DialogHeader className="text-left">
          <DialogTitle>{t("developer:trustedPublishing.example")}</DialogTitle>
          <DialogDescription id="trusted-publisher-example-help" className="break-words">
            {t("developer:trustedPublishing.exampleHelp", {
              file: `.github/workflows/${publisher.workflow}`,
              ...RAW,
            })}
          </DialogDescription>
        </DialogHeader>
        <pre
          tabIndex={0}
          className="overflow-x-auto rounded-md bg-muted p-3 text-xs leading-relaxed"
        >
          <code>{code}</code>
        </pre>
        {notice && (
          <p role="status" className="text-sm text-muted-foreground">
            {notice}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("account:apiKeys.close")}
          </Button>
          <Button onClick={copy}>
            <Copy className="size-4" aria-hidden />
            {t("developer:trustedPublishing.copy")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
