import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, signal, untracked } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import type { Map as MapLibreMap } from "maplibre-gl";
import { MapPointClusterLayerComponent } from "src/app/shared/components/map/map-point-cluster-layer/map-point-cluster-layer.component";
import { TreatmentBMPService } from "src/app/shared/generated/api/treatment-bmp.service";

export const INVENTORIED_BMPS_LAYER_TITLE = "Inventoried BMP Locations";

/** The API sends a list of features; the map wants a GeoJSON FeatureCollection. */
function asFeatureCollection(response: unknown): GeoJSON.FeatureCollection {
    if (Array.isArray(response)) {
        return { type: "FeatureCollection", features: response as GeoJSON.Feature[] };
    }
    return response as GeoJSON.FeatureCollection;
}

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

    /** What a screen reader calls a pin: the BMP's name. */
    public readonly pinLabel = (properties: Record<string, unknown>): string => `BMP ${String(properties["TreatmentBMPName"] ?? "")}`.trim();

    /** Built as DOM nodes: a BMP's name and type are typed by users, so they are never parsed as HTML. */
    public readonly popupContent = (properties: Record<string, unknown>): HTMLElement => {
        const content = document.createElement("div");

        const nameLine = document.createElement("div");
        const nameLabel = document.createElement("b");
        nameLabel.textContent = "Name: ";
        const link = document.createElement("a");
        link.href = `/treatment-bmps/${encodeURIComponent(String(properties["TreatmentBMPID"] ?? ""))}`;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = String(properties["TreatmentBMPName"] ?? "");
        nameLine.append(nameLabel, link);

        const typeLine = document.createElement("div");
        const typeLabel = document.createElement("b");
        typeLabel.textContent = "Type: ";
        typeLine.append(typeLabel, String(properties["TreatmentBMPTypeName"] ?? ""));

        content.append(nameLine, typeLine);
        return content;
    };
}
