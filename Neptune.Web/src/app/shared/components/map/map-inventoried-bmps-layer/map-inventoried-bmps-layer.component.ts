import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, signal, untracked } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import type { Map as MapLibreMap } from "maplibre-gl";
import { asFeatureCollection } from "src/app/shared/components/map/map-feature-collection";
import { MapPointClusterLayerComponent } from "src/app/shared/components/map/map-point-cluster-layer/map-point-cluster-layer.component";
import { treatmentBMPPinLabel, treatmentBMPPopupContent } from "src/app/shared/components/map/map-treatment-bmp-popup";
import { TreatmentBMPService } from "src/app/shared/generated/api/treatment-bmp.service";

export const INVENTORIED_BMPS_LAYER_TITLE = "Inventoried BMP Locations";

/**
 * Every inventory-verified Treatment BMP the user can see, as clustered pins. A pin's popup names the BMP,
 * links to its page, and gives its type.
 *
 * The list is fetched the first time the layer is shown, so a page that leaves it switched off never asks.
 */
@Component({
    selector: "map-inventoried-bmps-layer",
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MapPointClusterLayerComponent],
    templateUrl: "./map-inventoried-bmps-layer.component.html",
    styleUrl: "./map-inventoried-bmps-layer.component.scss",
})
export class MapInventoriedBmpsLayerComponent {
    private readonly treatmentBMPService = inject(TreatmentBMPService);
    private readonly destroyRef = inject(DestroyRef);

    /** The loaded map (the host's `map()` signal or its `mapReady` event). */
    public readonly map = input<MapLibreMap | null>(null);
    public readonly visible = input(true);
    public readonly sortOrder = input(0);

    public readonly treatmentBMPs = signal<GeoJSON.FeatureCollection | null>(null);
    /** Set when the list could not be fetched; the layer then draws nothing. */
    public readonly error = signal<string | null>(null);
    private isRequested = false;

    constructor() {
        effect(() => {
            if (this.visible() && this.map() && !this.isRequested) {
                this.isRequested = true;
                untracked(() => this.load());
            }
        });
    }

    private load(): void {
        this.treatmentBMPService
            .listInventoryVerifiedTreatmentBMPsAsFeatureCollectionTreatmentBMP()
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: (response) => {
                    this.error.set(null);
                    this.treatmentBMPs.set(asFeatureCollection(response));
                },
                error: () => {
                    // Ask again the next time the layer is switched on.
                    this.isRequested = false;
                    this.error.set("The BMP locations could not be loaded.");
                },
            });
    }

    public readonly pinLabel = treatmentBMPPinLabel;

    /** The map shows BMPs from all over, so a BMP's page opens in a new tab and the map stays where it is. */
    public readonly popupContent = (properties: Record<string, unknown>): HTMLElement => treatmentBMPPopupContent(properties);
}
