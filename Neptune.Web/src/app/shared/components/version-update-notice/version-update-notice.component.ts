import { Component, computed, inject, signal } from "@angular/core";
import { VersionCheckService } from "src/app/shared/services/version-check.service";

/**
 * Bottom-right prompt shown when a newer build has been deployed than the one this tab is running
 * (NPT-1164). Hosted once in the app root so it survives navigation; the page-level alerts are
 * cleared whenever a page is destroyed, which is why this is not an `AlertService` alert.
 */
@Component({
    selector: "version-update-notice",
    templateUrl: "./version-update-notice.component.html",
    styleUrl: "./version-update-notice.component.scss",
})
export class VersionUpdateNoticeComponent {
    private readonly versionCheckService = inject(VersionCheckService);

    /** Dismissing lasts for the life of the tab: the next page load starts on the new build anyway. */
    private readonly dismissed = signal(false);

    public readonly visible = computed(() => this.versionCheckService.updateAvailable() && !this.dismissed());

    public reload(): void {
        window.location.reload();
    }

    public dismiss(): void {
        this.dismissed.set(true);
    }
}
