/**
 * The rule behind "a new version is available": has the deployed build changed since this tab loaded?
 *
 * Capture-and-compare, ported from the other ESA apps (biochar-atlas, wave-runup, Beacon). The web and
 * API images are built and deployed together under one build number, so a changed API version means
 * the bundle this tab is running predates the deployed one. No separate frontend build stamp is needed.
 *
 * Compares `FullInformationalVersion`, not `Version`, because it carries the commit sha
 * (`<semver>+Branch.develop.Sha.<sha>`). Plain `Version` would miss every QA deploy that did not
 * change the semver, which is most of them.
 *
 * Angular-free so the rule can be read, and unit tested, on its own.
 */

/** Backstop poll. Returning to the tab does most of the work; this covers a tab left open and visible. */
export const VERSION_POLL_INTERVAL_MS = 20 * 60 * 1000;

/**
 * Whether to prompt, given the version this tab loaded against and the one just read.
 *
 * "No baseline yet" and "the read failed" both return false. A null or blank reading is what a failed
 * or half-deployed API looks like, and asking someone to reload because a poll errored would teach
 * them to ignore the prompt.
 */
export function shouldPromptForReload(loadedVersion: string | null, currentVersion: string | null | undefined): boolean {
    if (!loadedVersion || !currentVersion) {
        return false;
    }
    return currentVersion !== loadedVersion;
}

/**
 * The baseline to keep after a reading, or null while there is still nothing to compare against.
 *
 * The first successful read sets the baseline and it never moves again: re-baselining on each poll
 * would swallow the change this exists to notice.
 */
export function nextBaselineVersion(loadedVersion: string | null, currentVersion: string | null | undefined): string | null {
    if (loadedVersion) {
        return loadedVersion;
    }
    return currentVersion && currentVersion.length > 0 ? currentVersion : null;
}
