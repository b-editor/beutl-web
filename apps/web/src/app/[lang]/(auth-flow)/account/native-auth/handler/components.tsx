"use client";

import { useActionState, useEffect } from "react";
import SubmitButton from "@beutl/ui/submit-button";
import { confirmWithPasskey } from "@/lib/passkey-confirmation";
import { issueNativeAuthCodeAction, type NativeAuthIssueState } from "./actions";

export function NativeAuthConsentForm({
  identifier,
  userId,
  hasPasskeys,
  submitLabel,
  failureText,
}: {
  identifier: string;
  userId: string;
  hasPasskeys: boolean;
  submitLabel: string;
  failureText: string;
}) {
  const [state, dispatch, isPending] = useActionState<NativeAuthIssueState, FormData>(
    async (previous, formData) =>
      hasPasskeys && !(await confirmWithPasskey(userId))
        ? { status: "failed" }
        : issueNativeAuthCodeAction(previous, formData),
    { status: "idle" },
  );

  useEffect(() => {
    if (state.status === "ok") location.href = state.callbackUrl;
  }, [state]);

  return (
    <form action={dispatch}>
      <input type="hidden" name="identifier" value={identifier} />
      <input type="hidden" name="userId" value={userId} />
      {state.status === "failed" && (
        <p className="text-sm font-medium text-destructive" role="alert">
          {failureText}
        </p>
      )}
      <SubmitButton
        className="w-full"
        forceSpinner={isPending}
        disabled={isPending || state.status === "ok"}
      >
        {submitLabel}
      </SubmitButton>
    </form>
  );
}
