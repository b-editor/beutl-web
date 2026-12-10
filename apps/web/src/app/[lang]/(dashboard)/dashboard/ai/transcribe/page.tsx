import { getTranslation } from "@beutl/i18n";
import { authOrSignIn } from "@/lib/auth-guard";
import { AiPageHeader } from "../shared";
import { TranscribeForm } from "../transcribe-form";
import { languageOptions } from "../languages";
import { getAiScreenState } from "../queries";

export const dynamic = "force-dynamic";

export default async function Page(props: PageProps<"/[lang]/dashboard/ai/transcribe">) {
  const { lang } = await props.params;
  const session = await authOrSignIn();
  const { t } = await getTranslation(lang);
  const { access, balance } = await getAiScreenState(session.user.id);

  return (
    <div className="flex flex-col gap-6">
      <AiPageHeader
        lang={lang}
        title={t("dashboard:ai.transcription")}
        description={t("dashboard:ai.transcriptionDescription")}
        balance={balance}
      />
      <TranscribeForm
        lang={lang}
        userId={session.user.id}
        access={access}
        languages={languageOptions(lang)}
      />
    </div>
  );
}
