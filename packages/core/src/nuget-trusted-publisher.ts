import { InvalidNugetIdentityError, normalizeNugetId } from "./nuget";

/** A GitHub Actions workflow that may publish NuGet packages without a stored API key. */
export type NugetTrustedWorkflow = {
  repositoryOwner: string;
  repository: string;
  /** The file name in `.github/workflows`. */
  workflow: string;
  /** Null when any environment, or none, is accepted. */
  environment: string | null;
  /** The packages that it may publish. Empty for all packages of the account. */
  packageIds: string[];
};

const MAX_PACKAGE_IDS = 100;

const REPOSITORY_PATTERN =
  /^(?:https:\/\/github\.com\/)?([A-Za-z\d][\w-]{0,99})\/([\w.-]{1,100}?)(?:\.git)?\/?$/u;
const WORKFLOW_PATTERN = /^(?:\.github\/workflows\/)?([^/\\@\p{Cc}]{1,200}\.ya?ml)$/iu;

/** The distinct IDs in a list, ignoring case. Null when one is not a package ID. */
function parsePackageIds(input: string): string[] | null {
  const ids = new Map<string, string>();
  for (const id of input.split(/[\s,]+/u).filter(Boolean)) {
    try {
      ids.set(normalizeNugetId(id), id);
    } catch (error) {
      if (error instanceof InvalidNugetIdentityError) return null;
      throw error;
    }
  }
  return ids.size <= MAX_PACKAGE_IDS ? [...ids.values()] : null;
}

/** Reads what a publisher typed. A repository URL and a workflow path are accepted too. */
export function parseNugetTrustedWorkflow(input: {
  repository: string;
  workflow: string;
  environment: string;
  packageIds: string;
}): NugetTrustedWorkflow | null {
  const repository = REPOSITORY_PATTERN.exec(input.repository.trim());
  const workflow = WORKFLOW_PATTERN.exec(input.workflow.trim());
  const environment = input.environment.trim();
  const packageIds = parsePackageIds(input.packageIds);
  if (!repository || !workflow || !packageIds) return null;
  if (environment.length > 255 || /\p{Cc}/u.test(environment)) return null;
  // Path segments, not repository names: they would change the address that is looked up.
  if (/^\.{1,2}$/u.test(repository[2])) return null;
  return {
    repositoryOwner: repository[1],
    repository: repository[2],
    workflow: workflow[1],
    environment: environment || null,
    packageIds,
  };
}

/** The steps that publish from a trusted workflow, for the publisher to copy into it. */
export function nugetTrustedWorkflowExample({
  userName,
  environment,
  origin,
}: {
  userName: string;
  environment: string | null;
  origin: string;
}): string {
  // A JSON string is also a YAML string, whatever the name contains.
  return `jobs:
  publish:
    runs-on: ubuntu-latest
${environment ? `    environment: ${JSON.stringify(environment)}\n` : ""}    permissions:
      contents: read
      id-token: write
    steps:
      - uses: actions/checkout@v7
      - run: dotnet pack -c Release -o artifacts
      - uses: NuGet/login@v1
        id: login
        with:
          user: ${JSON.stringify(userName)}
          token-service-url: ${origin}/api/v2/token
          audience: ${origin}
      - run: dotnet nuget push "artifacts/*.nupkg" --source ${origin}/v3/index.json --api-key "\${{ steps.login.outputs.NUGET_API_KEY }}"
`;
}
