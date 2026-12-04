import { ChangeDetectionStrategy, Component, effect, input, signal, untracked } from "@angular/core";
import { GeoJSONSource, Map as MapLibreMap, MapSourceDataEvent, Marker, Popup } from "maplibre-gl";
import { findLayerToInsertBelow, forgetStyleLayers, isMapUsable, rememberStyleLayers } from "src/app/shared/components/map/map-layer-order";
import { createMapPinElement, MAP_PIN_HEIGHT, MapPinColor, togglePopupFromKeyboard } from "src/app/shared/components/map/map-marker/map-marker.component";
import { ClusterSighting, groupPinsByPosition, isSameCluster, PIN_INDEX_PROPERTY, PinGroup, withPinIndex } from "src/app/shared/components/map/map-pin-groups";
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
 * Pins and clusters are both HTML over the map, not part of the map's drawing, so each one can be reached
 * and opened from the keyboard and is announced by a screen reader. Their look is in
 * scss/components/_maplibre.scss. The map does the clustering: the points are a map source, and this
 * component asks it which clusters and which single points the current view holds.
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
    /** What a screen reader calls one pin, from the point's properties: a record's name. */
    public readonly pinLabel = input<((properties: Record<string, unknown>) => string) | null>(null);
    /** Builds what a pin's popup shows from the point's properties. Build DOM nodes, not HTML text, from anything a user typed. */
    public readonly popupContent = input<((properties: Record<string, unknown>) => HTMLElement) | null>(null);
    public readonly visible = input(true);
    /** Draw order among the layer components on the same map: a higher number is drawn above a lower one. */
    public readonly sortOrder = input(0);

    private readonly instanceNumber = nextInstanceNumber++;
    private readonly sourceID = `map-point-cluster-${this.instanceNumber}`;
    /**
     * A map only loads a source that some layer draws, so the points get a layer that draws nothing.
     * It also gives the pins and clusters their place in the page's draw order.
     */
    private readonly sourceLayerID = `${this.sourceID}-points`;
    private readonly layerIDs: readonly string[] = [this.sourceLayerID];
    private readonly isAttached = signal(false);
    private attachedMap: MapLibreMap | null = null;
    private clusterMarkers = new Map<number, { marker: Marker; sighting: ClusterSighting }>();
    private pinMarkers = new Map<string, Marker>();
    private updateQueued = false;

    constructor() {
        effect((onCleanup) => {
            const map = this.map();
            if (!map) {
                return;
            }
            untracked(() => this.attach(map));
            onCleanup(() => this.detach());
        });

        effect(() => {
            const data = this.data();
            if (this.isAttached()) {
                untracked(() => {
                    // The pins and clusters on the map belong to the old list.
                    this.clearPinMarkers();
                    this.clearClusterMarkers();
                    this.source()?.setData(data ? withPinIndex(data) : EMPTY_FEATURE_COLLECTION);
                });
            }
        });

        effect(() => {
            const visible = this.visible();
            if (this.isAttached()) {
                untracked(() => this.applyVisibility(visible));
            }
        });

        // A pin is built with these, so a change to any of them rebuilds the pins.
        effect(() => {
            this.pinColor();
            this.pinLabel();
            this.popupContent();
            if (this.isAttached()) {
                untracked(() => {
                    this.clearPinMarkers();
                    this.updateMarkers();
                });
            }
        });
    }

    private source(): GeoJSONSource | undefined {
        const map = this.attachedMap;
        return map && isMapUsable(map) ? (map.getSource(this.sourceID) as GeoJSONSource | undefined) : undefined;
    }

    private attach(map: MapLibreMap): void {
        if (!isMapUsable(map)) {
            return;
        }
        const data = this.data();
        map.addSource(this.sourceID, {
            type: "geojson",
            data: data ? withPinIndex(data) : EMPTY_FEATURE_COLLECTION,
            cluster: true,
            clusterRadius: CLUSTER_RADIUS_PIXELS,
            clusterMaxZoom: CLUSTER_MAX_ZOOM,
        });
        map.addLayer(
            {
                id: this.sourceLayerID,
                type: "circle",
                source: this.sourceID,
                paint: { "circle-radius": 0, "circle-opacity": 0 },
                layout: { visibility: this.visible() ? "visible" : "none" },
            },
            findLayerToInsertBelow(map, this.sortOrder())
        );
        this.attachedMap = map;
        rememberStyleLayers(map, this.layerIDs, this.sortOrder());

        map.on("sourcedata", this.onSourceData);
        map.on("move", this.queueUpdate);
        map.on("moveend", this.updateMarkers);
        // While new tiles load after a zoom, the map still holds the old zoom level's tiles, and answers
        // with their clusters as well. Once it has settled it holds only the current ones, so the markers
        // are brought up to date once more then.
        map.on("idle", this.updateMarkers);
        this.isAttached.set(true);
    }

    private detach(): void {
        const map = this.attachedMap;
        this.attachedMap = null;
        this.isAttached.set(false);
        this.clearClusterMarkers();
        this.clearPinMarkers();
        if (!map) {
            return;
        }
        forgetStyleLayers(map, this.layerIDs);
        // The host may already have removed the map; then there is nothing to undo.
        if (!isMapUsable(map)) {
            return;
        }
        map.off("sourcedata", this.onSourceData);
        map.off("move", this.queueUpdate);
        map.off("moveend", this.updateMarkers);
        map.off("idle", this.updateMarkers);
        if (map.getLayer(this.sourceLayerID)) {
            map.removeLayer(this.sourceLayerID);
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
        map.setLayoutProperty(this.sourceLayerID, "visibility", visible ? "visible" : "none");
        if (visible) {
            this.updateMarkers();
        } else {
            this.clearClusterMarkers();
            this.clearPinMarkers();
        }
    }

    private readonly onSourceData = (event: MapSourceDataEvent): void => {
        if (event.sourceId === this.sourceID && event.isSourceLoaded) {
            this.updateMarkers();
        }
    };

    /** While the map is being dragged or zoomed, bring the pins up to date once a frame at most. */
    private readonly queueUpdate = (): void => {
        if (this.updateQueued) {
            return;
        }
        this.updateQueued = true;
        requestAnimationFrame(() => {
            this.updateQueued = false;
            this.updateMarkers();
        });
    };

    /** Bring the cluster and pin markers in line with what the map has for the current view. */
    private readonly updateMarkers = (): void => {
        const map = this.attachedMap;
        if (!map || !isMapUsable(map) || !this.visible()) {
            return;
        }
        this.updateClusterMarkers(map);
        this.updatePinMarkers(map);
    };

    private updateClusterMarkers(map: MapLibreMap): void {
        // A cluster comes back once for each map tile it falls in; each is kept once.
        const current = new Map<number, GeoJSON.Feature<GeoJSON.Point>>();
        for (const feature of map.querySourceFeatures(this.sourceID, { filter: ["has", "point_count"] })) {
            const clusterID = feature.properties?.["cluster_id"] as number | undefined;
            if (clusterID != null && feature.geometry.type === "Point" && !current.has(clusterID)) {
                current.set(clusterID, feature as GeoJSON.Feature<GeoJSON.Point>);
            }
        }

        // A marker is kept only while its cluster is the same one: the same id, in the same place, holding
        // the same number of points. The map numbers clusters afresh for each list of points, so after the
        // data changes an id can come back meaning a different cluster. "The same place" allows two screen
        // pixels, because a cluster's position comes back rounded to the tile it was read from.
        const sighting = (feature: GeoJSON.Feature<GeoJSON.Point>): ClusterSighting => ({
            pointCount: Number(feature.properties?.["point_count"] ?? 0),
            coordinates: [feature.geometry.coordinates[0], feature.geometry.coordinates[1]],
        });
        const twoPixelsInDegrees = (360 / (512 * 2 ** map.getZoom())) * 2;

        for (const [clusterID, shown] of this.clusterMarkers) {
            const feature = current.get(clusterID);
            if (!feature || !isSameCluster(shown.sighting, sighting(feature), twoPixelsInDegrees)) {
                shown.marker.remove();
                this.clusterMarkers.delete(clusterID);
            }
        }
        for (const [clusterID, feature] of current) {
            if (this.clusterMarkers.has(clusterID)) {
                continue;
            }
            const seen = sighting(feature);
            const center: [number, number] = [seen.coordinates[0], seen.coordinates[1]];
            const marker = new Marker({ element: this.createClusterElement(clusterID, seen.pointCount, center) }).setLngLat(center).addTo(map);
            this.clusterMarkers.set(clusterID, { marker, sighting: seen });
        }
    }

    private updatePinMarkers(map: MapLibreMap): void {
        const data = this.data();
        if (!data) {
            this.clearPinMarkers();
            return;
        }
        // The single points in view, by their place in the page's list. The positions and properties
        // are then taken from that list, which has them exactly; the map's copies are rounded to its tiles.
        const indices = map
            .querySourceFeatures(this.sourceID, { filter: ["!", ["has", "point_count"]] })
            .map((feature) => feature.properties?.[PIN_INDEX_PROPERTY] as number | undefined)
            .filter((index): index is number => index != null);
        const current = new Map(groupPinsByPosition(data, indices).map((group) => [group.key, group] as const));

        for (const [key, marker] of this.pinMarkers) {
            if (!current.has(key)) {
                marker.remove();
                this.pinMarkers.delete(key);
            }
        }
        for (const [key, group] of current) {
            if (!this.pinMarkers.has(key)) {
                this.pinMarkers.set(key, this.createPinMarker(group).addTo(map));
            }
        }
    }

    /**
     * One pin for the points at one position. With `popupContent` it acts as a button: the map's own
     * marker handling makes it focusable and opens its popup on a click, and `togglePopupFromKeyboard`
     * opens it on Enter or Space when the pin has the keyboard focus. It is not a `<button>` element,
     * because a button also turns a key into a click, which would open the popup and close it again.
     */
    private createPinMarker(group: PinGroup): Marker {
        const buildContent = this.popupContent();
        const label = this.describe(group);
        const image = createMapPinElement(this.pinColor(), buildContent ? "" : label);
        if (!buildContent) {
            return new Marker({ element: image, anchor: "bottom" }).setLngLat(group.coordinates);
        }

        const button = document.createElement("div");
        button.className = "map-pin";
        button.setAttribute("role", "button");
        button.setAttribute("aria-label", label);
        button.appendChild(image);

        const popup = new Popup({ offset: [0, -MAP_PIN_HEIGHT + 6] }).setDOMContent(popupForPins(group.features, buildContent));
        // Opening the popup moves the focus into it; Escape closes it from there.
        popup.on("open", () => {
            popup.getElement()?.addEventListener("keydown", (event) => {
                if (event.key === "Escape") {
                    popup.remove();
                }
            });
        });
        // Closing the popup removes what had the focus, so hand the focus back to the pin, unless the
        // user has already put it somewhere else.
        popup.on("close", () => {
            if (button.isConnected && (!document.activeElement || document.activeElement === document.body)) {
                button.focus();
            }
        });
        const marker = new Marker({ element: button, anchor: "bottom" }).setLngLat(group.coordinates).setPopup(popup);
        togglePopupFromKeyboard(marker);
        return marker;
    }

    private describe(group: PinGroup): string {
        if (group.features.length > 1) {
            return `${group.features.length.toLocaleString()} ${this.pluralNoun()} at this spot`;
        }
        return this.pinLabel()?.((group.features[0].properties ?? {}) as Record<string, unknown>) || "Map pin";
    }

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
        for (const shown of this.clusterMarkers.values()) {
            shown.marker.remove();
        }
        this.clusterMarkers.clear();
    }

    private clearPinMarkers(): void {
        for (const marker of this.pinMarkers.values()) {
            marker.getPopup()?.remove();
            marker.remove();
        }
        this.pinMarkers.clear();
    }
}
