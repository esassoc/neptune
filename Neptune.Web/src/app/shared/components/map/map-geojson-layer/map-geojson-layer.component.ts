import { ChangeDetectionStrategy, Component, effect, input, signal, untracked } from "@angular/core";
import type { GeoJSONSource, LayerSpecification, Map as MapLibreMap } from "maplibre-gl";
import { findLayerToInsertBelow, forgetStyleLayers, isMapUsable, rememberStyleLayers } from "src/app/shared/components/map/map-layer-order";
import { MapLayerStyleLayer } from "src/app/shared/components/map/map-layer-styles";

const EMPTY_FEATURE_COLLECTION: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

let nextInstanceNumber = 1;

/**
 * GeoJSON the page already holds, drawn on a MapLibre map: one record's boundary on its detail page, a
 * selection highlight, a search result. For a layer the API serves as tiles, use `map-layer` instead.
 *
 * It renders nothing itself; it can sit anywhere in the page's template.
 */
@Component({
    selector: "map-geojson-layer",
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: "./map-geojson-layer.component.html",
    styleUrl: "./map-geojson-layer.component.scss",
})
export class MapGeojsonLayerComponent {
    /** The loaded map (the host's `map()` signal or its `mapReady` event). Nothing is added until it is set. */
    public readonly map = input<MapLibreMap | null>(null);
    /** What to draw. Null draws nothing and keeps the layer in place for when data arrives. */
    public readonly data = input<GeoJSON.GeoJSON | null>(null);
    /** How to draw it: MapLibre style layers without a source, as in map-layer-styles.ts. See `outlineStyleLayers`. */
    public readonly styleLayers = input.required<MapLayerStyleLayer[]>();
    public readonly visible = input(true);
    /** Draw order among the layer components on the same map: a higher number is drawn above a lower one. */
    public readonly sortOrder = input(0);

    private readonly instanceNumber = nextInstanceNumber++;
    private readonly sourceID = `map-geojson-${this.instanceNumber}`;
    private readonly isAttached = signal(false);
    private attachedMap: MapLibreMap | null = null;
    private layerIDs: string[] = [];

    constructor() {
        effect((onCleanup) => {
            const map = this.map();
            const styleLayers = this.styleLayers();
            if (!map) {
                return;
            }
            untracked(() => this.attach(map, styleLayers));
            onCleanup(() => this.detach());
        });

        effect(() => {
            const data = this.data();
            if (this.isAttached()) {
                untracked(() => this.source()?.setData(data ?? EMPTY_FEATURE_COLLECTION));
            }
        });

        effect(() => {
            const visible = this.visible();
            if (this.isAttached()) {
                untracked(() => this.applyVisibility(visible));
            }
        });
    }

    private source(): GeoJSONSource | undefined {
        const map = this.attachedMap;
        return map && isMapUsable(map) ? (map.getSource(this.sourceID) as GeoJSONSource | undefined) : undefined;
    }

    private attach(map: MapLibreMap, styleLayers: MapLayerStyleLayer[]): void {
        if (!isMapUsable(map)) {
            return;
        }
        map.addSource(this.sourceID, { type: "geojson", data: this.data() ?? EMPTY_FEATURE_COLLECTION });
        const beforeID = findLayerToInsertBelow(map, this.sortOrder());
        const layerIDs: string[] = [];
        for (const styleLayer of styleLayers) {
            const layer = {
                ...styleLayer,
                id: `${this.sourceID}-${styleLayer.id}`,
                source: this.sourceID,
                layout: { ...styleLayer.layout, visibility: this.visible() ? "visible" : "none" },
            } as LayerSpecification;
            map.addLayer(layer, beforeID);
            layerIDs.push(layer.id);
        }
        this.attachedMap = map;
        this.layerIDs = layerIDs;
        rememberStyleLayers(map, layerIDs, this.sortOrder());
        this.isAttached.set(true);
    }

    private detach(): void {
        const map = this.attachedMap;
        const layerIDs = this.layerIDs;
        this.attachedMap = null;
        this.layerIDs = [];
        this.isAttached.set(false);
        if (!map) {
            return;
        }
        forgetStyleLayers(map, layerIDs);
        // The host may already have removed the map; then there is nothing to undo.
        if (!isMapUsable(map)) {
            return;
        }
        for (const layerID of layerIDs) {
            if (map.getLayer(layerID)) {
                map.removeLayer(layerID);
            }
        }
        if (map.getSource(this.sourceID)) {
            map.removeSource(this.sourceID);
        }
    }

    private applyVisibility(visible: boolean): void {
        const map = this.attachedMap;
        if (!map || !isMapUsable(map)) {
            return;
        }
        for (const layerID of this.layerIDs) {
            map.setLayoutProperty(layerID, "visibility", visible ? "visible" : "none");
        }
    }
}
