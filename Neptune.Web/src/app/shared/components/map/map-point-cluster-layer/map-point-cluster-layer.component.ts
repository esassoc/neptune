import { ChangeDetectionStrategy, Component, effect, input, output, signal, untracked } from "@angular/core";
import { GeoJSONSource, Map as MapLibreMap, MapSourceDataEvent, Marker, Popup } from "maplibre-gl";
import { findLayerToInsertBelow, forgetStyleLayers, isMapUsable, rememberStyleLayers } from "src/app/shared/components/map/map-layer-order";
import { createMapPinElement, MAP_PIN_HEIGHT, MapPinColor, setMapPinColor, togglePopupFromKeyboard } from "src/app/shared/components/map/map-marker/map-marker.component";
import {
    ClusterSighting,
    coverageOfPoints,
    findPinByID,
    groupPinsByPosition,
    isSameCluster,
    PIN_INDEX_PROPERTY,
    PinGroup,
    pinGroupHoldsID,
    pinGroupID,
    withPinIndex,
} from "src/app/shared/components/map/map-pin-groups";
import { popupForPins } from "src/app/shared/components/map/map-pin-popup";

const EMPTY_FEATURE_COLLECTION: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

/** Points closer together than this on screen, in pixels, are drawn as one cluster. */
const CLUSTER_RADIUS_PIXELS = 60;
/** Past this zoom every point is drawn on its own. */
const CLUSTER_MAX_ZOOM = 16;
/** The zoom the map goes to for one chosen point: the first at which it is sure to have a pin of its own. */
const SINGLE_PIN_ZOOM = CLUSTER_MAX_ZOOM + 1;

/** The ground a cluster's pins cover, shown while the pointer is on the cluster: the blue of the Leaflet maps' clusters. */
const COVERAGE_COLOR = "#3388ff";
const COVERAGE_FILL_OPACITY = 0.2;
const COVERAGE_OUTLINE_WIDTH = 3;

let nextInstanceNumber = 1;

/** A click on a pin whose points have ids (`idProperty`). */
export interface MapPinClick {
    id: number | string;
    properties: Record<string, unknown>;
}

/** A pin on the map, with what is needed to recolour it and to open its popup. */
interface ShownPin {
    marker: Marker;
    group: PinGroup;
    image: HTMLImageElement;
}

/**
 * Many points on a MapLibre map, drawn as pins, with nearby pins gathered into a numbered cluster while
 * zoomed out. Clicking a cluster zooms in to open it; clicking a pin shows `popupContent` for that point,
 * and for any other points at the same spot. While the pointer, or the keyboard focus, is on a cluster the
 * map outlines the ground its pins cover (`showCoverageOnHover`).
 *
 * With `idProperty` the points are records one of which can be the selected one: its pin is drawn in
 * `selectedPinColor`, a click on a pin emits `pinClick`, and with `goToSelected` the map goes to the
 * selected record's pin and opens its popup (a record picked in a grid beside the map).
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
    /**
     * A pin's colour from its point's properties, for points coloured by something about them (a BMP's
     * trash capture status). Points sharing a pin take the first one's colour. Null gives every pin `pinColor`.
     */
    public readonly pinColorFor = input<((properties: Record<string, unknown>) => MapPinColor) | null>(null);
    /** What a cluster holds, for screen readers: "12 BMPs". */
    public readonly pluralNoun = input("locations");
    /** What a screen reader calls one pin, from the point's properties: a record's name. */
    public readonly pinLabel = input<((properties: Record<string, unknown>) => string) | null>(null);
    /** Builds what a pin's popup shows from the point's properties. Build DOM nodes, not HTML text, from anything a user typed. */
    public readonly popupContent = input<((properties: Record<string, unknown>) => HTMLElement) | null>(null);
    public readonly visible = input(true);
    /** Draw order among the layer components on the same map: a higher number is drawn above a lower one. */
    public readonly sortOrder = input(0);
    /**
     * Gather nearby pins into numbered clusters while zoomed out. False draws every point as a pin at every
     * zoom: right for a handful of points the page is about, each of which the user came to see.
     */
    public readonly cluster = input(true);
    /** Outline the ground a cluster's pins cover while the pointer or the keyboard focus is on it. */
    public readonly showCoverageOnHover = input(true);
    /** The property that holds a point's id. Null when the points are not records to pick between. */
    public readonly idProperty = input<string | null>(null);
    /** The id of the selected record; its pin is drawn in `selectedPinColor`. */
    public readonly selectedID = input<number | string | null>(null);
    public readonly selectedPinColor = input<MapPinColor>("blue");
    /**
     * Go to the selected record's pin, and open its popup, each time the selection changes. True for a
     * record picked somewhere else (a grid row); false for one picked on the map, which is already in view.
     */
    public readonly goToSelected = input(false);

    /** A pin was clicked, or opened from the keyboard, and it is not the selected record's. */
    public readonly pinClick = output<MapPinClick>();

    private readonly instanceNumber = nextInstanceNumber++;
    private readonly sourceID = `map-point-cluster-${this.instanceNumber}`;
    /**
     * A map only loads a source that some layer draws, so the points get a layer that draws nothing.
     * It also gives the pins and clusters their place in the page's draw order.
     */
    private readonly sourceLayerID = `${this.sourceID}-points`;
    /** The ground the cluster under the pointer covers; empty the rest of the time. */
    private readonly coverageSourceID = `${this.sourceID}-coverage`;
    private readonly coverageFillLayerID = `${this.coverageSourceID}-fill`;
    private readonly coverageLineLayerID = `${this.coverageSourceID}-line`;
    private readonly layerIDs: readonly string[] = [this.coverageFillLayerID, this.coverageLineLayerID, this.sourceLayerID];
    /** The cluster the pointer is on, and the cluster with the keyboard focus. Either keeps its coverage shown; the pointer's comes first. */
    private hoveredCluster: { id: number; count: number } | null = null;
    private focusedCluster: { id: number; count: number } | null = null;
    /** The cluster whose coverage is shown, or was last asked for. */
    private coveredClusterID: number | null = null;
    /** Counts up each time the coverage is shown or cleared, so an answer that comes back late is dropped. */
    private coverageRequest = 0;
    private readonly isAttached = signal(false);
    private attachedMap: MapLibreMap | null = null;
    private clusterMarkers = new Map<number, { marker: Marker; sighting: ClusterSighting }>();
    private pinMarkers = new Map<string, ShownPin>();
    private updateQueued = false;
    /** The record the map last went to, so the same selection seen again doesn't move the map again. */
    private wentToID: number | string | null = null;
    /** The record whose popup opens as soon as its pin is on the map: the map may still be loading it. */
    private popupOwedToID: number | string | null = null;

    constructor() {
        effect((onCleanup) => {
            const map = this.map();
            // The map's source is built as clustered or not, so a change here builds it again.
            this.cluster();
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
            this.pinColorFor();
            this.pinLabel();
            this.popupContent();
            if (this.isAttached()) {
                untracked(() => {
                    this.clearPinMarkers();
                    this.updateMarkers();
                });
            }
        });

        // The selection: recolour the pins already on the map (rebuilding them would close an open popup),
        // and go to the selected record when asked to.
        effect(() => {
            const selectedID = this.selectedID();
            const goToSelected = this.goToSelected();
            this.idProperty();
            this.selectedPinColor();
            if (!this.isAttached()) {
                return;
            }
            untracked(() => {
                for (const shown of this.pinMarkers.values()) {
                    this.paintPin(shown);
                }
                if (goToSelected && selectedID !== null && selectedID !== this.wentToID) {
                    this.goTo(selectedID);
                } else if (!goToSelected || selectedID === null) {
                    this.popupOwedToID = null;
                }
                this.wentToID = goToSelected ? selectedID : null;
            });
        });
    }

    /** A pin is in the selected colour, and above its neighbours, while one of its points is the selected record. */
    private paintPin(shown: ShownPin): void {
        const isSelected = pinGroupHoldsID(shown.group, this.idProperty(), this.selectedID());
        setMapPinColor(shown.image, isSelected ? this.selectedPinColor() : this.colorOf(shown.group));
        const element = shown.marker.getElement();
        element.style.zIndex = isSelected ? "1" : "";
        // The colour says which pin is the selected record's; this says it to a screen reader.
        if (this.idProperty() && element.getAttribute("role") === "button") {
            element.setAttribute("aria-pressed", String(isSelected));
        }
    }

    /** The colour of a pin that is not the selected record's. */
    private colorOf(group: PinGroup): MapPinColor {
        const colorFor = this.pinColorFor();
        return colorFor ? colorFor((group.features[0]?.properties ?? {}) as Record<string, unknown>) : this.pinColor();
    }

    /** Put the record's point in the middle of the map, close enough that it has a pin of its own. */
    private goTo(id: number | string): void {
        const map = this.attachedMap;
        const point = findPinByID(this.data(), this.idProperty(), id);
        if (!map || !isMapUsable(map) || !point) {
            // A record with no position, or one the page's list leaves out, has no pin to go to.
            this.popupOwedToID = null;
            return;
        }
        for (const shown of this.pinMarkers.values()) {
            const popup = shown.marker.getPopup();
            if (popup?.isOpen() && !pinGroupHoldsID(shown.group, this.idProperty(), id)) {
                popup.remove();
            }
        }
        this.popupOwedToID = id;
        const [longitude, latitude] = point.geometry.coordinates;
        map.jumpTo({ center: [longitude, latitude], zoom: Math.max(map.getZoom(), SINGLE_PIN_ZOOM) });
        this.updateMarkers();
    }

    /** Open the popup owed to a record, once its pin is on the map. */
    private openOwedPopup(): void {
        const id = this.popupOwedToID;
        if (id === null) {
            return;
        }
        for (const shown of this.pinMarkers.values()) {
            if (!pinGroupHoldsID(shown.group, this.idProperty(), id)) {
                continue;
            }
            this.popupOwedToID = null;
            const popup = shown.marker.getPopup();
            if (popup && !popup.isOpen()) {
                // The record was picked somewhere else on the page, and the keyboard focus stays there.
                const focusAfterOpen = popup.options.focusAfterOpen;
                popup.options.focusAfterOpen = false;
                shown.marker.togglePopup();
                popup.options.focusAfterOpen = focusAfterOpen;
            }
            return;
        }
    }

    /** A click on a pin picks its record, unless that record is the selected one already. */
    private pick(group: PinGroup): void {
        const idProperty = this.idProperty();
        if (!idProperty || pinGroupHoldsID(group, idProperty, this.selectedID())) {
            return;
        }
        const id = pinGroupID(group, idProperty);
        const picked = group.features.find((feature) => feature.properties?.[idProperty] === id);
        if (id !== null && picked) {
            this.pinClick.emit({ id, properties: (picked.properties ?? {}) as Record<string, unknown> });
        }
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
            ...(this.cluster() ? { cluster: true, clusterRadius: CLUSTER_RADIUS_PIXELS, clusterMaxZoom: CLUSTER_MAX_ZOOM } : {}),
        });
        const beforeID = findLayerToInsertBelow(map, this.sortOrder());
        map.addSource(this.coverageSourceID, { type: "geojson", data: EMPTY_FEATURE_COLLECTION });
        map.addLayer(
            {
                id: this.coverageFillLayerID,
                type: "fill",
                source: this.coverageSourceID,
                filter: ["==", ["geometry-type"], "Polygon"],
                paint: { "fill-color": COVERAGE_COLOR, "fill-opacity": COVERAGE_FILL_OPACITY },
            },
            beforeID
        );
        map.addLayer(
            {
                id: this.coverageLineLayerID,
                type: "line",
                source: this.coverageSourceID,
                layout: { "line-join": "round", "line-cap": "round" },
                paint: { "line-color": COVERAGE_COLOR, "line-width": COVERAGE_OUTLINE_WIDTH },
            },
            beforeID
        );
        map.addLayer(
            {
                id: this.sourceLayerID,
                type: "circle",
                source: this.sourceID,
                paint: { "circle-radius": 0, "circle-opacity": 0 },
                layout: { visibility: this.visible() ? "visible" : "none" },
            },
            beforeID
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
        for (const layerID of this.layerIDs) {
            if (map.getLayer(layerID)) {
                map.removeLayer(layerID);
            }
        }
        for (const sourceID of [this.sourceID, this.coverageSourceID]) {
            if (map.getSource(sourceID)) {
                map.removeSource(sourceID);
            }
        }
    }

    /** Outline the ground a cluster's pins cover. The map is asked for the cluster's points, which it holds. */
    private async showCoverage(clusterID: number, pointCount: number): Promise<void> {
        const map = this.attachedMap;
        const source = this.source();
        if (!map || !source || !this.showCoverageOnHover()) {
            return;
        }
        const request = ++this.coverageRequest;
        this.coveredClusterID = clusterID;
        try {
            const points = await source.getClusterLeaves(clusterID, pointCount, 0);
            if (request !== this.coverageRequest || this.attachedMap !== map || !isMapUsable(map)) {
                return;
            }
            const coverage = coverageOfPoints(points.flatMap((point) => (point.geometry.type === "Point" ? [point.geometry.coordinates] : [])));
            const coverageSource = map.getSource(this.coverageSourceID) as GeoJSONSource | undefined;
            coverageSource?.setData(coverage ? { type: "Feature", geometry: coverage, properties: {} } : EMPTY_FEATURE_COLLECTION);
        } catch {
            // The cluster is gone (the data changed under the pointer); there is nothing to outline.
        }
    }

    /**
     * Show the coverage of the cluster the pointer is on, or failing that of the one with the keyboard focus,
     * and none when there is neither. The pointer leaving a cluster that still has the focus, or the focus
     * leaving one the pointer is still on, changes nothing.
     */
    private refreshCoverage(): void {
        const cluster = this.hoveredCluster ?? this.focusedCluster;
        if (!cluster) {
            this.hideCoverage();
        } else if (cluster.id !== this.coveredClusterID) {
            void this.showCoverage(cluster.id, cluster.count);
        }
    }

    /** A cluster taken off the map from under the pointer or the focus never sees either leave. */
    private forgetCluster(clusterID: number): void {
        if (this.hoveredCluster?.id === clusterID) {
            this.hoveredCluster = null;
        }
        if (this.focusedCluster?.id === clusterID) {
            this.focusedCluster = null;
        }
        this.refreshCoverage();
    }

    private hideCoverage(): void {
        this.coverageRequest++;
        if (this.coveredClusterID === null) {
            return;
        }
        this.coveredClusterID = null;
        const map = this.attachedMap;
        if (map && isMapUsable(map)) {
            (map.getSource(this.coverageSourceID) as GeoJSONSource | undefined)?.setData(EMPTY_FEATURE_COLLECTION);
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
                this.forgetCluster(clusterID);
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

        for (const [key, shown] of this.pinMarkers) {
            if (!current.has(key)) {
                shown.marker.remove();
                this.pinMarkers.delete(key);
            }
        }
        for (const [key, group] of current) {
            if (!this.pinMarkers.has(key)) {
                const shown = this.createPin(group);
                shown.marker.addTo(map);
                this.paintPin(shown);
                this.pinMarkers.set(key, shown);
            }
        }
        this.openOwedPopup();
    }

    /**
     * One pin for the points at one position. With `popupContent` it acts as a button: the map's own
     * marker handling makes it focusable and opens its popup on a click, and `togglePopupFromKeyboard`
     * opens it on Enter or Space when the pin has the keyboard focus. It is not a `<button>` element,
     * because a button also turns a key into a click, which would open the popup and close it again.
     */
    private createPin(group: PinGroup): ShownPin {
        const buildContent = this.popupContent();
        const isSelectable = !!this.idProperty();
        const label = this.describe(group);
        const image = createMapPinElement(this.colorOf(group), buildContent || isSelectable ? "" : label);
        if (!buildContent && !isSelectable) {
            // Only a picture: nothing happens when it is clicked.
            return { marker: new Marker({ element: image, anchor: "bottom" }).setLngLat(group.coordinates), group, image };
        }

        const button = document.createElement("div");
        button.className = "map-pin";
        button.setAttribute("role", "button");
        button.setAttribute("aria-label", label);
        button.appendChild(image);
        // Opening a pin, with the mouse or from the keyboard, also picks its record.
        button.addEventListener("click", () => this.pick(group));
        button.addEventListener("keydown", (event) => {
            if (event.key === "Enter" || event.key === " ") {
                this.pick(group);
            }
        });

        if (!buildContent) {
            // A pin that picks its record and shows no popup. The map only makes a marker focusable when
            // it has a popup, so this one is given its place in the tab order here, and Space is kept
            // from scrolling the page.
            button.tabIndex = 0;
            button.addEventListener("keydown", (event) => {
                if (event.key === " ") {
                    event.preventDefault();
                }
            });
            return { marker: new Marker({ element: button, anchor: "bottom" }).setLngLat(group.coordinates), group, image };
        }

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
        return { marker, group, image };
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
        const cluster = { id: clusterID, count };
        button.addEventListener("mouseenter", () => {
            this.hoveredCluster = cluster;
            this.refreshCoverage();
        });
        button.addEventListener("mouseleave", () => {
            if (this.hoveredCluster === cluster) {
                this.hoveredCluster = null;
            }
            this.refreshCoverage();
        });
        button.addEventListener("focus", () => {
            this.focusedCluster = cluster;
            this.refreshCoverage();
        });
        button.addEventListener("blur", () => {
            if (this.focusedCluster === cluster) {
                this.focusedCluster = null;
            }
            this.refreshCoverage();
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
        this.hoveredCluster = null;
        this.focusedCluster = null;
        this.hideCoverage();
    }

    private clearPinMarkers(): void {
        for (const shown of this.pinMarkers.values()) {
            shown.marker.getPopup()?.remove();
            shown.marker.remove();
        }
        this.pinMarkers.clear();
    }
}
