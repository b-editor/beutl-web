import { authOrSignIn } from "@/lib/auth-guard";
import { getPasskeysByUserId } from "@beutl/db";
import { retrieveRepositories } from "./actions";
import { RepositoryManager } from "./repository-manager";

export default async function Page({ params }: PageProps<"/[lang]/dashboard/repositories">) {
  const { lang } = await params;
  const session = await authOrSignIn();
  const [result, passkeys] = await Promise.all([
    retrieveRepositories(),
    getPasskeysByUserId({ userId: session.user.id }),
  ]);
  return (
    <RepositoryManager
      lang={lang}
      userId={session.user.id}
      hasPasskeys={passkeys.length > 0}
      initialResult={result}
    />
  );
}
