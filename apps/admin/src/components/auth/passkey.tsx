"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import { authClient } from "@/lib/auth-client";
import { useToast } from "@beutl/ui/use-toast";
import { useTranslation } from "@beutl/ui/i18n-client";
import { resolveSafeRedirectPath } from "@beutl/core";

export function usePasskeySignIn({ returnUrl, lang }: { returnUrl?: string; lang: string }) {
  const { t } = useTranslation(lang);
  const { toast } = useToast();
  const router = useRouter();
  const [passkeyVerifying, setPasskeyVerifying] = useState(false);
  // 手動ボタンでのサインインが始まったら、並行する Conditional UI 側の成功処理は行わない。
  const manualStartedRef = useRef(false);

  const redirectAfterSignIn = useCallback(() => {
    // returnUrl comes from the query and is checked at runtime.
    router.push(
      (resolveSafeRedirectPath(returnUrl, window.location.origin) ?? `/${lang}/admin`) as Route,
    );
  }, [lang, returnUrl, router]);

  const handlePasskeySignIn = useCallback(async () => {
    manualStartedRef.current = true;
    setPasskeyVerifying(true);
    try {
      const result = await authClient.signIn.passkey();
      if (result?.error) {
        throw new Error(result.error.message);
      }
      redirectAfterSignIn();
    } catch (error) {
      console.error("Passkey sign-in failed", error);
      toast({
        title: t("admin:common.error"),
        description: t("auth:errors.passkey"),
        variant: "destructive",
      });
    } finally {
      setPasskeyVerifying(false);
    }
  }, [redirectAfterSignIn, t, toast]);

  // Conditional UI (form autofill): 対応ブラウザではマウント時に passkey を予備呼出しし、
  // ユーザーが `autocomplete="username webauthn"` の入力欄にフォーカスしたときに
  // ブラウザの autofill 候補として提示されるようにする。
  // 受動的な予備呼出しのため、中断・キャンセル・失敗ではトーストを出さず、成功時のみ遷移する。
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        if (
          typeof PublicKeyCredential === "undefined" ||
          typeof PublicKeyCredential.isConditionalMediationAvailable !== "function"
        ) {
          return;
        }
        const conditionalMediationAvailable =
          await PublicKeyCredential.isConditionalMediationAvailable();
        // await の間にアンマウントされた・手動サインインが始まった場合は開始しない。
        if (cancelled || manualStartedRef.current || !conditionalMediationAvailable) {
          return;
        }
        const result = await authClient.signIn.passkey({ autoFill: true });
        if (cancelled || manualStartedRef.current || result?.error) {
          return;
        }
        redirectAfterSignIn();
      } catch {
        // 対応ブラウザでない・RP が無効などの場合は通常のフォーム利用に影響させない。
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [redirectAfterSignIn]);

  return { passkeyVerifying, handlePasskeySignIn };
}
