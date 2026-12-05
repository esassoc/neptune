import { ChangeDetectionStrategy, Component, effect, inject, input, signal, untracked } from "@angular/core";
import type { LngLatBoundsLike, Map as MapLibreMap, PaddingOptions } from "maplibre-gl";
import { boundsOfGeoJSON } from "src/app/shared/components/map/map-bounds";
import { MapGeojsonLayerComponent } from "src/app/shared/components/map/map-geojson-layer/map-geojson-layer.component";
import { MapLayerManifestService } from "src/app/shared/components/map/map-layer-manifest.service";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";
import { MapLayerStyleLayer } from "src/app/shared/components/map/map-layer-styles";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

/** A map that opens on one small shape stops zooming in here; closer than this the basemap is a blur. */
const CLOSEST_FIT_ZOOM = 18;

/**
 * Some of a served layer's shapes, fetched whole by id and drawn on a MapLibre map: the record a page is
 * about, or the rows picked in a grid. With `fitBounds` the map also moves to them.
 *
 * `map-layer` draws the same shapes from tiles, but a tile cuts a shape at its edge and thins or drops it
 * when zoomed out, which is no way to show the one shape the user came for.
 *
 * It renders nothing itself; it can sit anywhere in the page's template.
 */
@Component({
    selector: "map-layer-features",
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MapGeojsonLayerComponent],
    templateUrl: "./map-layer-features.component.html",
    styleUrl: "./map-layer-features.component.scss",
})
export class MapLayerFeaturesComponent {
    private readonly manifestService = inject(MapLayerManifestService);

    /** The loaded map (the host's `map()` signal or its `mapReady` event). */
    public readonly map = input<MapLibreMap | null>(null);
    public readonly layerKey = input.required<MapLayerKey>();
    /** The shapes to show. An empty list shows none. */
    public readonly ids = input.required<readonly number[]>();
    /** How to draw them: see `highlightStyleLayers` and `outlineStyleLayers` in map-layer-styles.ts. */
    public readonly styleLayers = input.required<MapLayerStyleLayer[]>();
    public readonly visible = input(true);
    /** Draw order among the layer components on the same map: a higher number is drawn above a lower one. */
    public readonly sortOrder = input(0);
    /** Move the map to the shapes each time a new set arrives. */
    public readonly fitBounds = input(false);
    /** Room left around the shapes when the map moves to them, in pixels. */
    public readonly fitPadding = input<number | PaddingOptions>(20);

    /** The shapes, once fetched. Null while they are on their way, and when there are none to show. */
    public readonly features = signal<GeoJSON.FeatureCollection | null>(null);
    public readonly isLoading = signal(false);
    /** Set when the shapes could not be fetched; nothing is drawn then. */
    public readonly error = signal<string | null>(null);

    /** The set the map was last moved to, so the map arriving later, or a redraw, doesn't move it again. */
    private fittedTo: GeoJSON.FeatureCollection | null = null;

    constructor() {
        effect((onCleanup) => {
            const layerKey = this.layerKey();
            const ids = this.ids();
            this.error.set(null);
            if (ids.length === 0) {
                this.features.set(null);
                this.isLoading.set(false);
                return;
            }
            this.isLoading.set(true);
            // The shapes on the map belong to the ids before these. Left in place they would be fitted to
            // as if they were the new ones, and stay if the new ones have no shape or fail to load.
            this.features.set(null);
            const request = this.manifestService.getFeatures(layerKey, [...ids]).subscribe({
                next: (features) => {
                    this.isLoading.set(false);
                    this.features.set(features);
                },
                error: () => {
                    this.isLoading.set(false);
                    this.features.set(null);
                    this.error.set("The shape could not be loaded.");
                },
            });
            // A newer set of ids, or the page closing, drops an answer still on its way.
            onCleanup(() => request.unsubscribe());
        });

        effect(() => {
            const map = this.map();
            const features = this.features();
            if (!map || !features || !this.fitBounds() || features === this.fittedTo || !isMapUsable(map)) {
                return;
            }
            const bounds = boundsOfGeoJSON(features);
            if (!bounds) {
                return;
            }
            this.fittedTo = features;
            untracked(() => map.fitBounds(bounds as LngLatBoundsLike, { padding: this.fitPadding(), maxZoom: CLOSEST_FIT_ZOOM, animate: false }));
        });
    }
}
