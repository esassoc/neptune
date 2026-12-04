import { ChangeDetectionStrategy, Component, effect, input, signal, untracked } from "@angular/core";
import { GeoJSONSource, Map as MapLibreMap, MapLayerMouseEvent, MapSourceDataEvent, Marker, Popup } from "maplibre-gl";
import { findLayerToInsertBelow, forgetStyleLayers, isMapUsable, rememberStyleLayers } from "src/app/shared/components/map/map-layer-order";
import { MAP_PIN_HEIGHT, MapPinColor, mapPinUrl } from "src/app/shared/components/map/map-marker/map-marker.component";
import { popupForPins } from "src/app/shared/components/map/map-pin-popup";

const EMPTY_FEATURE_COLLECTION: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

/** Points closer together than this on screen, in pixels, are drawn as one cluster. */
const CLUSTER_RADIUS_PIXELS = 60;
/** Past this zoom every point is drawn on its own. */
const CLUSTER_MAX_ZOOM = 16;

let nextInstanceNumber = 1;

/**
 * Many points on a MapLibre map, drawn as pins, with nearby pins gathered into a numbered cluster while
 * zoomed out. Clicking a cluster zooms in to open it; clicking a pin shows `popupContent` for that point,
 * and for any other points at the same spot.
 *
 * The pins are a map layer. The numbered clusters are HTML over the map, because the map draws no text yet
 * (it has no font files to draw text with); their look is in scss/components/_maplibre.scss.
 *
 * It renders nothing itself; it can sit anywhere in the page's template.
 */
@Component({
    selector: "map-point-cluster-layer",
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: "./map-point-cluster-layer.component.html",
    styleUrl: "./map-point-cluster-layer.component.scss",
})
export class MapPointClusterLayerComponent {
    /** The loaded map (the host's `map()` signal or its `mapReady` event). Nothing is added until it is set. */
    public readonly map = input<MapLibreMap | null>(null);
    /** Point features. Null draws nothing and keeps the layer in place for when data arrives. */
    public readonly data = input<GeoJSON.FeatureCollection | null>(null);
    public readonly pinColor = input<MapPinColor>("orange");
    /** What a cluster holds, for screen readers: "12 BMPs". */
    public readonly pluralNoun = input("locations");
    /** Builds what a pin's popup shows from the point's properties. Build DOM nodes, not HTML text, from anything a user typed. */
    public readonly popupContent = input<((properties: Record<string, unknown>) => HTMLElement) | null>(null);
    public readonly visible = input(true);
    /** Draw order among the layer components on the same map: a higher number is drawn above a lower one. */
    public readonly sortOrder = input(0);

    private readonly instanceNumber = nextInstanceNumber++;
    private readonly sourceID = `map-point-cluster-${this.instanceNumber}`;
    private readonly pinLayerID = `${this.sourceID}-pin`;
    private readonly layerIDs: readonly string[] = [this.pinLayerID];
    private readonly isAttached = signal(false);
    private attachedMap: MapLibreMap | null = null;
    private clusterMarkers = new Map<number, Marker>();
    private popup: Popup | null = null;

    constructor() {
        effect((onCleanup) => {
            const map = this.map();
            const pinColor = this.pinColor();
            if (!map) {
                return;
            }
            let cancelled = false;
            untracked(() => {
                void this.attach(map, pinColor, () => cancelled);
            });
            onCleanup(() => {
                cancelled = true;
                this.detach();
            });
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

    private async attach(map: MapLibreMap, pinColor: MapPinColor, isCancelled: () => boolean): Promise<void> {
        const imageID = `map-pin-${pinColor}`;
        if (!map.hasImage(imageID)) {
            try {
                const image = await map.loadImage(new URL(mapPinUrl(pinColor, true), document.baseURI).href);
                if (isCancelled() || !isMapUsable(map)) {
                    return;
                }
                // Another layer may have added the same pin while this one was loading.
                if (!map.hasImage(imageID)) {
                    map.addImage(imageID, image.data, { pixelRatio: 2 });
                }
            } catch (error) {
                console.error(`The map pin image for ${pinColor} could not be loaded.`, error);
                return;
            }
        }
        if (isCancelled() || !isMapUsable(map)) {
            return;
        }

        map.addSource(this.sourceID, {
            type: "geojson",
            data: this.data() ?? EMPTY_FEATURE_COLLECTION,
            cluster: true,
            clusterRadius: CLUSTER_RADIUS_PIXELS,
            clusterMaxZoom: CLUSTER_MAX_ZOOM,
        });
        map.addLayer(
            {
                id: this.pinLayerID,
                type: "symbol",
                source: this.sourceID,
                filter: ["!", ["has", "point_count"]],
                layout: {
                    "icon-image": imageID,
                    "icon-anchor": "bottom",
                    "icon-allow-overlap": true,
                    "visibility": this.visible() ? "visible" : "none",
                },
            },
            findLayerToInsertBelow(map, this.sortOrder())
        );
        this.attachedMap = map;
        rememberStyleLayers(map, this.layerIDs, this.sortOrder());

        map.on("sourcedata", this.onSourceData);
        map.on("moveend", this.updateClusterMarkers);
        map.on("click", this.pinLayerID, this.onPinClick);
        map.on("mouseenter", this.pinLayerID, this.onPinEnter);
        map.on("mouseleave", this.pinLayerID, this.onPinLeave);
        this.isAttached.set(true);
    }

    private detach(): void {
        const map = this.attachedMap;
        this.attachedMap = null;
        this.isAttached.set(false);
        this.clearClusterMarkers();
        this.popup?.remove();
        this.popup = null;
        if (!map) {
            return;
        }
        forgetStyleLayers(map, this.layerIDs);
        // The host may already have removed the map; then there is nothing to undo.
        if (!isMapUsable(map)) {
            return;
        }
        map.off("sourcedata", this.onSourceData);
        map.off("moveend", this.updateClusterMarkers);
        map.off("click", this.pinLayerID, this.onPinClick);
        map.off("mouseenter", this.pinLayerID, this.onPinEnter);
        map.off("mouseleave", this.pinLayerID, this.onPinLeave);
        if (map.getLayer(this.pinLayerID)) {
            map.removeLayer(this.pinLayerID);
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
        map.setLayoutProperty(this.pinLayerID, "visibility", visible ? "visible" : "none");
        if (visible) {
            this.updateClusterMarkers();
        } else {
            this.clearClusterMarkers();
            this.popup?.remove();
        }
    }

    private readonly onSourceData = (event: MapSourceDataEvent): void => {
        if (event.sourceId === this.sourceID && event.isSourceLoaded) {
            this.updateClusterMarkers();
        }
    };

    /** Bring the numbered cluster markers in line with the clusters the map has for the current view. */
    private readonly updateClusterMarkers = (): void => {
        const map = this.attachedMap;
        if (!map || !isMapUsable(map) || !this.visible()) {
            return;
        }
        // A cluster comes back once for each map tile it falls in; each is kept once.
        const current = new Map<number, GeoJSON.Feature<GeoJSON.Point>>();
        for (const feature of map.querySourceFeatures(this.sourceID, { filter: ["has", "point_count"] })) {
            const clusterID = feature.properties?.["cluster_id"] as number | undefined;
            if (clusterID != null && feature.geometry.type === "Point" && !current.has(clusterID)) {
                current.set(clusterID, feature as GeoJSON.Feature<GeoJSON.Point>);
            }
        }

        for (const [clusterID, marker] of this.clusterMarkers) {
            if (!current.has(clusterID)) {
                marker.remove();
                this.clusterMarkers.delete(clusterID);
            }
        }
        for (const [clusterID, feature] of current) {
            if (this.clusterMarkers.has(clusterID)) {
                continue;
            }
            const [longitude, latitude] = feature.geometry.coordinates;
            const count = Number(feature.properties?.["point_count"] ?? 0);
            const marker = new Marker({ element: this.createClusterElement(clusterID, count, [longitude, latitude]) }).setLngLat([longitude, latitude]).addTo(map);
            this.clusterMarkers.set(clusterID, marker);
        }
    };

    private createClusterElement(clusterID: number, count: number, center: [number, number]): HTMLElement {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "map-cluster";
        button.setAttribute("aria-label", `${count.toLocaleString()} ${this.pluralNoun()}. Zoom in to see them.`);
        const inner = document.createElement("span");
        inner.className = "map-cluster__count";
        inner.textContent = count.toLocaleString();
        button.appendChild(inner);
        button.addEventListener("click", (event) => {
            event.stopPropagation();
            void this.openCluster(clusterID, center);
        });
        return button;
    }

    private async openCluster(clusterID: number, center: [number, number]): Promise<void> {
        const map = this.attachedMap;
        const source = this.source();
        if (!map || !source) {
            return;
        }
        try {
            const zoom = await source.getClusterExpansionZoom(clusterID);
            if (this.attachedMap === map && isMapUsable(map)) {
                map.easeTo({ center, zoom });
            }
        } catch {
            // The cluster is gone (the data changed under the click); the next update redraws the markers.
        }
    }

    private clearClusterMarkers(): void {
        for (const marker of this.clusterMarkers.values()) {
            marker.remove();
        }
        this.clusterMarkers.clear();
    }

    private readonly onPinClick = (event: MapLayerMouseEvent): void => {
        const map = this.attachedMap;
        const buildContent = this.popupContent();
        const feature = event.features?.[0];
        if (!map || !buildContent || !feature || feature.geometry.type !== "Point") {
            return;
        }
        const [longitude, latitude] = feature.geometry.coordinates;
        this.popup?.remove();
        this.popup = new Popup({ offset: [0, -MAP_PIN_HEIGHT + 6] })
            .setLngLat([longitude, latitude])
            .setDOMContent(popupForPins(event.features ?? [], buildContent))
            .addTo(map);
    };

    private readonly onPinEnter = (): void => {
        const map = this.attachedMap;
        if (map && this.popupContent()) {
            map.getCanvas().style.cursor = "pointer";
        }
    };

    private readonly onPinLeave = (): void => {
        const map = this.attachedMap;
        if (map) {
            map.getCanvas().style.cursor = "";
        }
    };
}
