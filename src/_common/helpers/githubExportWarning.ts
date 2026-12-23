// The backend refuses the same incomplete setups when an export starts, with its own copy of these
// instructions (assertGithubReady in weweb-back core/deploy/exportConfig.core.js): keep them aligned.
export const GITHUB_ZIP_ONLY_HINT = 'For a ZIP-only export, turn off Push code to GitHub.';

/**
 * Why GitHub push can't run yet, or '' once the Interface repository and, for a project with a
 * backend, the Server repository are set. Project settings omit where to go, since the user is there.
 */
export function githubExportWarning({
    hasInterface,
    hasServer,
    needsServer,
    inProjectSettings = false,
}: {
    hasInterface: boolean;
    hasServer: boolean;
    needsServer: boolean;
    inProjectSettings?: boolean;
}): string {
    const where = inProjectSettings ? '' : ' in Project settings → GitHub';
    if (!hasInterface) return `Choose an Interface repository and branch${where} to export to GitHub.`;
    if (needsServer && !hasServer) {
        return `This project has a backend. Choose a Server repository and branch${where} to export to GitHub.`;
    }
    return '';
}
