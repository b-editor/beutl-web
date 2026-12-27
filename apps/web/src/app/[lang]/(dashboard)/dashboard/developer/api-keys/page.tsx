import { authOrSignIn } from "@/lib/auth-guard";
import { NUGET_ORIGIN } from "@beutl/core";
import { getPasskeysByUserId, getProfileByUserId } from "@beutl/db";
import { getTranslation } from "@beutl/i18n";
import { retrieveNugetApiKeys } from "../../account/security/api-key-actions";
import { ApiKeys } from "../../account/security/api-keys";
import { retrieveTrustedPublishers } from "./trusted-publisher-actions";
import { TrustedPublishers } from "./trusted-publishers";

export default async function Page({ params }: PageProps<"/[lang]/dashboard/developer/api-keys">) {
  const { lang } = await params;
  const session = await authOrSignIn();
  const [{ t }, passkeys, profile, apiKeys, trustedPublishers] = await Promise.all([
    getTranslation(lang),
    getPasskeysByUserId({ userId: session.user.id }),
    getProfileByUserId(session.user.id),
    retrieveNugetApiKeys(),
    retrieveTrustedPublishers(),
  ]);
  const nugetOrigin = (process.env.NUGET_PUBLIC_ORIGIN || NUGET_ORIGIN).replace(/\/$/u, "");
  const passkeyUserId = passkeys.length > 0 ? session.user.id : undefined;

  return (
    <div>
      <h1 className="text-2xl font-bold">{t("account:apiKeys.title")}</h1>
      <ApiKeys
        lang={lang}
        kind="nuget"
        initialResult={apiKeys}
        passkeyUserId={passkeyUserId}
        nugetSource={`${nugetOrigin}/v3/index.json`}
      />
      <TrustedPublishers
        lang={lang}
        initialResult={trustedPublishers}
        passkeyUserId={passkeyUserId}
        userName={profile?.userName ?? ""}
        nugetOrigin={nugetOrigin}
      />
    </div>
  );
}
