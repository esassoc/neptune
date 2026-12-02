import { DestroyRef, Injectable, Signal, inject, signal } from "@angular/core";
import { HttpContext } from "@angular/common/http";
import { catchError, of } from "rxjs";
import { BACKGROUND_REQUEST } from "src/app/shared/interceptors/httpErrorInterceptor";
import { SystemInfoService } from "src/app/shared/generated/api/system-info.service";
import { VERSION_POLL_INTERVAL_MS, nextBaselineVersion, shouldPromptForReload } from "src/app/shared/services/version-check";

/**
 * Notices that the deployed build has moved on from the one this tab is running (NPT-1164).
 * `VersionUpdateNoticeComponent` shows the prompt and offers a reload.
 *
 * Reads the anonymous system-info endpoint, so the check works signed out and never depends on a
 * token that may have expired while the tab sat idle.
 */
@Injectable({ providedIn: "root" })
export class VersionCheckService {
    private readonly systemInfoService = inject(SystemInfoService);
    private readonly destroyRef = inject(DestroyRef);

    /** The version this tab loaded against; null until the first successful read. */
    private loadedVersion: string | null = null;
    private started = false;

    private readonly _updateAvailable = signal(false);
    /** True once a different build has been seen. Latched: it stays true until the tab reloads. */
    public readonly updateAvailable: Signal<boolean> = this._updateAvailable.asReadonly();

    start(): void {
        if (this.started) {
            return;
        }
        this.started = true;

        this.check();

        // Returning to the tab is when a reload costs the user least and matters most. The interval
        // is only a backstop for a tab left open and visible.
        const onVisible = () => {
            if (document.visibilityState === "visible") {
                this.check();
            }
        };
        document.addEventListener("visibilitychange", onVisible);
        const timer = setInterval(() => this.check(), VERSION_POLL_INTERVAL_MS);
        this.destroyRef.onDestroy(() => {
            document.removeEventListener("visibilitychange", onVisible);
            clearInterval(timer);
        });
    }

    private check(): void {
        // Nothing left to learn once an update has been seen, so stop asking.
        if (this._updateAvailable()) {
            return;
        }

        // BACKGROUND_REQUEST: the user didn't start this request, so a failure (the API is briefly
        // unavailable mid-deploy, say) must not redirect them or push an alert. It is just "no reading".
        this.systemInfoService
            .getSystemInfoSystemInfo("body", false, { context: new HttpContext().set(BACKGROUND_REQUEST, true) })
            .pipe(catchError(() => of(null)))
            .subscribe((info) => {
                const current = info?.FullInformationalVersion;
                if (shouldPromptForReload(this.loadedVersion, current)) {
                    this._updateAvailable.set(true);
                    return;
                }
                this.loadedVersion = nextBaselineVersion(this.loadedVersion, current);
            });
    }
}
