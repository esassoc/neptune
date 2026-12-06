import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, model, output, signal, untracked } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import type { LngLatBoundsLike, Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
import { forkJoin } from "rxjs";
import { boundsOfGeoJSON } from "src/app/shared/components/map/map-bounds";
import { inBatches } from "src/app/shared/components/map/map-id-batches";
import { MapGeojsonLayerComponent } from "src/app/shared/components/map/map-geojson-layer/map-geojson-layer.component";
import { MapLayerManifestService } from "src/app/shared/components/map/map-layer-manifest.service";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";
import { highlightStyleLayers, MapLayerStyleLayer } from "src/app/shared/components/map/map-layer-styles";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

/** A shape the user clicked to add to the selection or take out of it. */
export interface MapLayerSelectionToggle {
    id: number;
    /** True when the click added it. */
    selected: boolean;
    /** The shape's attributes, as the layer's `at` lookup gives them. */
    properties: Record<string, unknown>;
}

/** A map that opens on a small selection stops zooming in here. */
const CLOSEST_FIT_ZOOM = 18;

/**
 * The id a served layer's feature carries: its GeoJSON id, or failing that the layer's id attribute, or
 * failing that (the layer list hasn't been read yet) the `id` the API also writes among the attributes.
 */
export function selectionIDOf(feature: GeoJSON.Feature, idAttribute: string | null | undefined): number | null {
    const raw = feature.id ?? (idAttribute ? feature.properties?.[idAttribute] : undefined) ?? feature.properties?.["id"];
    const id = Number(raw);
    return raw == null || raw === "" || !Number.isFinite(id) ? null : id;
}

/**
 * A set of a served layer's shapes that the user builds by clicking the map: the parcels of a plan, the
 * land use blocks or parcels of an assessment area. A click on a shape adds it; a click on one already
 * chosen takes it out. The chosen shapes are fetched whole and drawn over the layer.
 *
 * The page binds `ids` both ways and may change it itself (a "remove" button in a list, a search result
 * added): the map follows.
 *
 * It renders nothing itself; it can sit anywhere in the page's template.
 */
@Component({
    selector: "map-layer-selection",
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MapGeojsonLayerComponent],
    templateUrl: "./map-layer-selection.component.html",
    styleUrl: "./map-layer-selection.component.scss",
})
export class MapLayerSelectionComponent {
    private readonly manifestService = inject(MapLayerManifestService);
    private readonly destroyRef = inject(DestroyRef);

    /** The loaded map (the host's `map()` signal). */
    public readonly map = input<MapLibreMap | null>(null);
    public readonly layerKey = input.required<MapLayerKey>();
    /** The ids of the chosen shapes. */
    public readonly ids = model<number[]>([]);
    /** Whether a click on the map adds or removes the shape under it. Off, the selection is only shown. */
    public readonly clickable = input(true);
    /**
     * Says whether a clicked shape may be added, from its attributes: another jurisdiction's block may not.
     * A refused shape is reported through `refused`. Null lets every shape in.
     */
    public readonly canSelect = input<((properties: Record<string, unknown>) => boolean) | null>(null);
    /** How the chosen shapes are drawn. */
    public readonly styleLayers = input<MapLayerStyleLayer[]>(highlightStyleLayers());
    public readonly visible = input(true);
    /** Draw order among the layer components on the same map: a higher number is drawn above a lower one. */
    public readonly sortOrder = input(0);
    /** Move the map to the selection the first time its shapes arrive. */
    public readonly fitBoundsOnLoad = input(false);

    /** A click added or removed a shape. `ids` has already changed. */
    public readonly toggled = output<MapLayerSelectionToggle>();
    /** A click landed on a shape `canSelect` turned away. */
    public readonly refused = output<Record<string, unknown>>();

    /** The chosen shapes, whole. Shapes still on their way are missing from it until they arrive. */
    public readonly features = signal<GeoJSON.FeatureCollection>({ type: "FeatureCollection", features: [] });
    /** Set when the chosen shapes, or what is under a click, could not be read. */
    public readonly error = signal<string | null>(null);

    /** Every shape fetched so far, by id, so taking one out and putting it back asks nothing. */
    private readonly known = new Map<number, GeoJSON.Feature>();
    /**
     * Every id asked for so far. An id the API gives no shape for (a parcel with no geometry) would
     * otherwise be asked for again each time the others arrive, without end.
     */
    private readonly asked = new Set<number>();
    private idAttribute: string | null = null;
    private hasFitted = false;

    constructor() {
        effect((onCleanup) => {
            const layerKey = this.layerKey();
            const subscription = this.manifestService.getLayer(layerKey).subscribe({
                next: (layer) => (this.idAttribute = layer?.IDAttribute ?? null),
                error: () => (this.idAttribute = null),
            });
            onCleanup(() => subscription.unsubscribe());
        });

        effect(() => {
            const ids = this.ids();
            const layerKey = this.layerKey();
            untracked(() => this.show(layerKey, ids));
        });

        effect((onCleanup) => {
            const map = this.map();
            if (!map || !isMapUsable(map)) {
                return;
            }
            map.on("click", this.onMapClick);
            onCleanup(() => {
                if (isMapUsable(map)) {
                    map.off("click", this.onMapClick);
                }
            });
        });

        effect(() => {
            const map = this.map();
            const features = this.features();
            if (!map || !this.fitBoundsOnLoad() || this.hasFitted || features.features.length === 0 || !isMapUsable(map)) {
                return;
            }
            const bounds = boundsOfGeoJSON(features);
            if (bounds) {
                this.hasFitted = true;
                untracked(() => map.fitBounds(bounds as LngLatBoundsLike, { padding: 20, maxZoom: CLOSEST_FIT_ZOOM, animate: false }));
            }
        });
    }

    /** Draw the chosen shapes that are already known, and fetch the rest. */
    private show(layerKey: MapLayerKey, ids: readonly number[]): void {
        this.features.set({ type: "FeatureCollection", features: ids.map((id) => this.known.get(id)).filter((feature): feature is GeoJSON.Feature => !!feature) });
        const missing = ids.filter((id) => !this.known.has(id) && !this.asked.has(id));
        if (missing.length === 0) {
            return;
        }
        for (const id of missing) {
            this.asked.add(id);
        }
        // A long selection (a plan covering thousands of parcels) is fetched in several requests: the
        // ids travel in the URL, and the API takes only so many at once.
        forkJoin(inBatches(missing).map((batch) => this.manifestService.getFeatures(layerKey, batch)))
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: (batches) => {
                    this.error.set(null);
                    for (const feature of batches.flatMap((fetched) => fetched.features)) {
                        const id = selectionIDOf(feature, this.idAttribute);
                        if (id != null) {
                            this.known.set(id, feature);
                        }
                    }
                    // Draw the selection as it stands now, which may not be the one these were asked for.
                    this.show(layerKey, this.ids());
                },
                error: () => {
                    // Not fetched, so they may be asked for again when the selection next changes.
                    for (const id of missing) {
                        this.asked.delete(id);
                    }
                    this.error.set("The selected shapes could not be loaded.");
                },
            });
    }

    private readonly onMapClick = (event: MapMouseEvent): void => {
        if (!this.clickable() || !this.visible()) {
            return;
        }
        // A click on a pin or in a popup over the map is for that pin.
        const target = event.originalEvent?.target as Element | null;
        if (target && !target.classList?.contains("maplibregl-canvas")) {
            return;
        }
        this.manifestService
            .getFeaturesAt(this.layerKey(), event.lngLat.lng, event.lngLat.lat)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: (found) => {
                    this.error.set(null);
                    // Stacked shapes (the units of one building) are all under the click; each is toggled.
                    for (const feature of found.features) {
                        this.toggle(feature);
                    }
                },
                error: () => this.error.set("What is at that spot could not be read."),
            });
    };

    private toggle(feature: GeoJSON.Feature): void {
        const id = selectionIDOf(feature, this.idAttribute);
        if (id == null) {
            return;
        }
        const properties = (feature.properties ?? {}) as Record<string, unknown>;
        const isSelected = this.ids().includes(id);
        if (!isSelected && this.canSelect() && !this.canSelect()!(properties)) {
            this.refused.emit(properties);
            return;
        }
        this.known.set(id, feature);
        this.ids.update((ids) => (isSelected ? ids.filter((x) => x !== id) : [...ids, id]));
        this.toggled.emit({ id, selected: !isSelected, properties });
    }
}
