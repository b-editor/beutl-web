"use client";

import { useActionState } from "react";
import SubmitButton from "@beutl/ui/submit-button";
import { useTranslation } from "@beutl/ui/i18n-client";
import { Alert, AlertDescription, AlertTitle } from "@beutl/ui/ui/alert";
import { Input } from "@beutl/ui/ui/input";
import { Label } from "@beutl/ui/ui/label";
import { Separator } from "@beutl/ui/ui/separator";
import { updateDisplayName } from "./display-name-actions";

export function DisplayNameForm({ displayName, lang }: { displayName?: string; lang: string }) {
  const [state, dispatch] = useActionState(updateDisplayName, {});
  const { t } = useTranslation(lang);

  return (
    <form action={dispatch} className="mt-4 rounded-lg border text-card-foreground">
      <h2 className="font-bold text-md m-6 mb-4">
        <Label className="text-base font-bold" htmlFor="displayName">
          {t("account:profile.displayName")}
        </Label>
      </h2>
      <Separator />
      <div className="mx-6 my-4 flex flex-col gap-4">
        <div className="flex max-w-xs flex-col space-y-1.5">
          <Input
            type="text"
            id="displayName"
            name="displayName"
            autoComplete="name"
            defaultValue={displayName}
            maxLength={50}
            aria-describedby="displayName-hint"
          />
          <p id="displayName-hint" className="text-sm text-muted-foreground">
            {t("account:profile.maxCharacters", { max: 50 })}
          </p>
        </div>
        {state.message && (
          <Alert variant={state.success ? "default" : "destructive"}>
            <AlertTitle>{state.success ? t("success") : t("error")}</AlertTitle>
            <AlertDescription>{state.message}</AlertDescription>
          </Alert>
        )}
        <SubmitButton className="mb-2 self-start">{t("save")}</SubmitButton>
      </div>
    </form>
  );
}
