import { ChangeDetectionStrategy, Component, effect, input, output, signal, untracked } from "@angular/core";
import type { GeoJSONSource, LayerSpecification, LngLat, Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
import { findLayerToInsertBelow, forgetStyleLayers, isMapUsable, rememberStyleLayers } from "src/app/shared/components/map/map-layer-order";
import { MapLayerStyleLayer } from "src/app/shared/components/map/map-layer-styles";
import { addStyleImages } from "src/app/shared/components/map/map-style-images";

const EMPTY_FEATURE_COLLECTION: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

let nextInstanceNumber = 1;

/** A click on a shape of an interactive layer: the topmost shape's properties, as the page's GeoJSON gave them. */
export interface MapGeojsonFeatureClick {
    properties: Record<string, unknown>;
    lngLat: LngLat;
}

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
    /** Whether clicks on the shapes emit `featureClick` and the pointer shows over them. */
    public readonly interactive = input(false);

    public readonly featureClick = output<MapGeojsonFeatureClick>();

    private readonly instanceNumber = nextInstanceNumber++;
    private readonly sourceID = `map-geojson-${this.instanceNumber}`;
    private readonly isAttached = signal(false);
    private attachedMap: MapLibreMap | null = null;
    private layerIDs: string[] = [];
    private isOverFeature = false;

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
        // Before the layers, not after: shapes laid out while a hatch or arrowhead is missing are drawn without it.
        addStyleImages(map, styleLayers);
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
        map.on("click", this.onMapClick);
        map.on("mousemove", this.onMapMouseMove);
        this.isAttached.set(true);
    }

    private takesClicks(): boolean {
        return this.interactive() && this.visible() && this.layerIDs.length > 0;
    }

    private readonly onMapClick = (event: MapMouseEvent): void => {
        const map = this.attachedMap;
        if (!map || !this.takesClicks()) {
            return;
        }
        // A click on a pin or in a popup over the shape is for that pin, not for the shape under it.
        const target = event.originalEvent?.target as Element | null;
        if (target && !target.classList?.contains("maplibregl-canvas")) {
            return;
        }
        // The first shape is the one drawn on top.
        const feature = map.queryRenderedFeatures(event.point, { layers: this.layerIDs })[0];
        if (feature) {
            this.featureClick.emit({ properties: (feature.properties ?? {}) as Record<string, unknown>, lngLat: event.lngLat });
        }
    };

    private readonly onMapMouseMove = (event: MapMouseEvent): void => {
        const map = this.attachedMap;
        if (!map) {
            return;
        }
        const isOver = this.takesClicks() && map.queryRenderedFeatures(event.point, { layers: this.layerIDs }).length > 0;
        if (isOver !== this.isOverFeature) {
            this.isOverFeature = isOver;
            map.getCanvas().style.cursor = isOver ? "pointer" : "";
        }
    };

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
        map.off("click", this.onMapClick);
        map.off("mousemove", this.onMapMouseMove);
        if (this.isOverFeature) {
            map.getCanvas().style.cursor = "";
            this.isOverFeature = false;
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
