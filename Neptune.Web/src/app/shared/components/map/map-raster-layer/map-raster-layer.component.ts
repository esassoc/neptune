import { ChangeDetectionStrategy, Component, effect, input, signal, untracked } from "@angular/core";
import type { Map as MapLibreMap } from "maplibre-gl";
import { findLayerToInsertBelow, forgetStyleLayers, isMapUsable, rememberStyleLayers } from "src/app/shared/components/map/map-layer-order";

let nextInstanceNumber = 1;

/**
 * Pictures from another server drawn over the basemap: a tile URL template with `{z}/{x}/{y}` or
 * `{bbox-epsg-3857}` in it (map-raster-sources.ts has the ones in use). Nothing is requested while the
 * layer is hidden.
 *
 * It renders nothing itself; it can sit anywhere in the page's template.
 */
@Component({
    selector: "map-raster-layer",
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: "./map-raster-layer.component.html",
    styleUrl: "./map-raster-layer.component.scss",
})
export class MapRasterLayerComponent {
    /** The loaded map (the host's `map()` signal or its `mapReady` event). Nothing is added until it is set. */
    public readonly map = input<MapLibreMap | null>(null);
    public readonly tiles = input.required<string>();
    public readonly tileSize = input(256);
    public readonly attribution = input<string | null>(null);
    public readonly opacity = input(1);
    public readonly visible = input(true);
    /** Draw order among the layer components on the same map: a higher number is drawn above a lower one. */
    public readonly sortOrder = input(0);

    private readonly instanceNumber = nextInstanceNumber++;
    private readonly sourceID = `map-raster-${this.instanceNumber}`;
    private readonly layerIDs: readonly string[] = [this.sourceID];
    private readonly isAttached = signal(false);
    private attachedMap: MapLibreMap | null = null;

    constructor() {
        effect((onCleanup) => {
            const map = this.map();
            const tiles = this.tiles();
            const tileSize = this.tileSize();
            if (!map) {
                return;
            }
            untracked(() => this.attach(map, tiles, tileSize));
            onCleanup(() => this.detach());
        });

        effect(() => {
            const visible = this.visible();
            const opacity = this.opacity();
            const map = this.attachedMap;
            if (this.isAttached() && map && isMapUsable(map)) {
                map.setLayoutProperty(this.sourceID, "visibility", visible ? "visible" : "none");
                map.setPaintProperty(this.sourceID, "raster-opacity", opacity);
            }
        });
    }

    private attach(map: MapLibreMap, tiles: string, tileSize: number): void {
        if (!isMapUsable(map)) {
            return;
        }
        const attribution = this.attribution();
        map.addSource(this.sourceID, { type: "raster", tiles: [tiles], tileSize, ...(attribution ? { attribution } : {}) });
        map.addLayer(
            {
                id: this.sourceID,
                type: "raster",
                source: this.sourceID,
                layout: { visibility: this.visible() ? "visible" : "none" },
                paint: { "raster-opacity": this.opacity() },
            },
            findLayerToInsertBelow(map, this.sortOrder())
        );
        this.attachedMap = map;
        rememberStyleLayers(map, this.layerIDs, this.sortOrder());
        this.isAttached.set(true);
    }

    private detach(): void {
        const map = this.attachedMap;
        this.attachedMap = null;
        this.isAttached.set(false);
        if (!map) {
            return;
        }
        forgetStyleLayers(map, this.layerIDs);
        // The host may already have removed the map; then there is nothing to undo.
        if (!isMapUsable(map)) {
            return;
        }
        if (map.getLayer(this.sourceID)) {
            map.removeLayer(this.sourceID);
        }
        if (map.getSource(this.sourceID)) {
            map.removeSource(this.sourceID);
        }
    }
}
