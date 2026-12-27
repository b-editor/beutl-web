import { listNativeDevices, listRemoteDevices } from "@beutl/db";
import { ConnectedDevices } from "./devices";
import { RemoteDevices } from "./remote-devices";
import { SettingsSync } from "./settings-sync";
import { loadSettingsSyncOverview } from "./settings-sync-overview";
import { getAuthenticatorName } from "@better-auth/passkey";
import { Form, List, PasskeysList } from "./components";
import { authOrSignIn } from "@/lib/auth-guard";
import * as jose from "jose";
import type { ComponentProps } from "react";
import { Separator } from "@beutl/ui/ui/separator";
import { getTranslation } from "@beutl/i18n";
import { retrieveAccountsWithIdToken } from "@beutl/db";
import { getPasskeysByUserId } from "@beutl/db";
import { ApiKeys } from "./api-keys";
import { retrieveApiKeys } from "./api-key-actions";
import { NUGET_ORIGIN } from "@beutl/core";
import { firstSearchParam } from "@/lib/search-params";

export default async function Page(props: PageProps<"/[lang]/dashboard/account/security">) {
  const params = await props.params;

  const { lang } = params;

  const session = await authOrSignIn();

  // Better Auth: accounts use providerId and accountId
  const [
    accounts,
    passkeys,
    { t },
    apiKeys,
    devices,
    rawRemoteDevices,
    settingsSync,
    searchParams,
  ] = await Promise.all([
    retrieveAccountsWithIdToken({ userId: session.user.id }),
    getPasskeysByUserId({ userId: session.user.id }),
    getTranslation(lang),
    retrieveApiKeys(),
    listNativeDevices(session.user.id),
    listRemoteDevices(session.user.id),
    loadSettingsSyncOverview(session.user.id),
    props.searchParams,
  ]);

  const safeAccounts = await Promise.all(
    accounts.map(async (account) => {
      let emailOrUserName: string | undefined;
      if (account.idToken) {
        const payload = jose.decodeJwt(account.idToken);
        emailOrUserName = payload.email as string;
      }
      if (!emailOrUserName && account.providerId === "github") {
        try {
          // Workers の fetch は User-Agent を付けないため明示する。
          // 無いと GitHub は JSON ではなくテキストの 403 を返す。
          const res = await fetch(`https://api.github.com/user/${account.accountId}`, {
            headers: {
              Accept: "application/vnd.github+json",
              "User-Agent": "beutl-web",
              ...(process.env.GITHUB_PAT
                ? { Authorization: `Bearer ${process.env.GITHUB_PAT}` }
                : {}),
            },
          });

          if (res.ok) {
            emailOrUserName = (await res.json()).login;
          } else {
            console.error(
              "Failed to fetch GitHub username",
              res.status,
              (await res.text()).slice(0, 200),
            );
          }
        } catch (err) {
          console.error("Failed to fetch GitHub username", err);
        }
      }
      return {
        providerId: account.providerId,
        accountId: account.accountId,
        emailOrUserName,
      };
    }),
  );

  // Better Auth: Passkeys are stored in a separate table
  const passkeysList = passkeys.map((passkey) => ({
    id: passkey.credentialID,
    deviceType: passkey.deviceType as "singleDevice" | "multiDevice",
    backedUp: passkey.backedUp,
    name: passkey.name || getAuthenticatorName(passkey.aaguid) || "Unnamed",
    createdAt: passkey.createdAt,
    usedAt: passkey.usedAt ?? passkey.createdAt,
  })) as ComponentProps<typeof PasskeysList>["authenticators"];

  const passkeyUserId = passkeysList.length > 0 ? session.user.id : undefined;
  const remoteDevices = rawRemoteDevices.map((device) => ({
    fingerprint: device.fingerprint,
    role: device.role === "client" ? ("client" as const) : ("host" as const),
    name: device.name,
    platform: device.platform,
    version: device.version,
    lastSeenAt: device.lastSeenAt.toISOString(),
  }));
  const nugetOrigin = (process.env.NUGET_PUBLIC_ORIGIN || NUGET_ORIGIN).replace(/\/$/u, "");
  const repository = firstSearchParam(searchParams.repository);

  return (
    <div>
      <h1 className="text-2xl font-bold">{t("account:security.title")}</h1>

      <div className="mt-4 rounded-lg border text-card-foreground">
        <h2 className="font-bold text-md m-6 mb-4">{t("account:security.addSignInMethod")}</h2>
        <Separator />
        <Form className="py-4 px-6" lang={lang} passkeyUserId={passkeyUserId} />
      </div>

      <div className="mt-4 rounded-lg border text-card-foreground">
        <h2 className="font-bold text-md m-6 mb-4">{t("account:security.linkedAccounts")}</h2>
        <Separator />
        <List lang={lang} accounts={safeAccounts} />
        {passkeysList.length !== 0 && <Separator />}
        <PasskeysList lang={lang} authenticators={passkeysList} />
      </div>
      <ConnectedDevices lang={lang} initialDevices={devices} />
      <RemoteDevices lang={lang} initialDevices={remoteDevices} />
      <SettingsSync lang={lang} initialOverview={settingsSync} />
      <ApiKeys
        lang={lang}
        initialResult={apiKeys}
        initialRepositoryId={repository}
        passkeyUserId={passkeyUserId}
        nugetSource={`${nugetOrigin}/v3/index.json`}
      />
    </div>
  );
}
