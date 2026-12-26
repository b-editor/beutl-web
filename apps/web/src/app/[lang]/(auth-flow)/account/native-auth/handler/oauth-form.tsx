"use client";

import { startTransition, useActionState } from "react";
import { Button } from "@beutl/ui/ui/button";
import { useTranslation } from "@beutl/ui/i18n-client";
import { confirmWithPasskey } from "@/lib/passkey-confirmation";
import { consentToNativeOAuth } from "./oauth-actions";

export function OAuthConsentForm({
  oauthQuery,
  userId,
  hasPasskeys,
  lang,
}: {
  oauthQuery: string;
  userId: string;
  hasPasskeys: boolean;
  lang: string;
}) {
  const { t } = useTranslation(lang);
  const [failed, submit, busy] = useActionState(async (_failed: boolean, accept: boolean) => {
    // Reauthenticate without resuming OAuth before the explicit consent action.
    if (accept && hasPasskeys && !(await confirmWithPasskey(userId))) return true;
    // The redirect must reach React, which handles it as navigation.
    const result = await consentToNativeOAuth(oauthQuery, userId, accept);
    return !result.success;
  }, false);
  return (
    <div className="space-y-3">
      {failed && !busy && (
        <p role="alert" className="text-sm text-destructive">
          {t("auth:nativeAuth.issueFailed")}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => startTransition(() => submit(true))}>
          {t(
            hasPasskeys
              ? "auth:deviceAuthorization.approveWithPasskey"
              : "auth:deviceAuthorization.approve",
          )}
        </Button>
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => startTransition(() => submit(false))}
        >
          {t("auth:deviceAuthorization.deny")}
        </Button>
      </div>
    </div>
  );
}
