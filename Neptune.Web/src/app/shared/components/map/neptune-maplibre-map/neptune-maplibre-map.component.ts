import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, input, OnDestroy, output, signal, viewChild } from "@angular/core";
import { FullscreenControl, LngLatBoundsLike, Map as MapLibreMap, NavigationControl, PaddingOptions, ScaleControl, setWorkerUrl, StyleSpecification } from "maplibre-gl";

/** [west, south, east, north] in longitude/latitude. */
export type MapBounds = [number, number, number, number];

/**
 * Orange County, CA: the same box as LeafletHelperService.defaultBoundingBox, with west and east the right
 * way round (that DTO has Left and Right swapped).
 */
export const ORANGE_COUNTY_BOUNDS: MapBounds = [-118.09341430664051, 33.46459577300336, -117.5193786621095, 33.844679670212059];

export type BasemapKey = "aerial" | "street" | "terrain";

interface Basemap {
    key: BasemapKey;
    label: string;
    tiles: string;
}

/** The Esri raster basemaps the Leaflet maps offer (LeafletHelperService.GetDefaultTileLayers), same URLs. */
const BASEMAPS: readonly Basemap[] = [
    { key: "aerial", label: "Aerial", tiles: "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}" },
    { key: "street", label: "Street", tiles: "https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}" },
    { key: "terrain", label: "Terrain", tiles: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}" },
];

/** Esri serves these basemaps to zoom 18; past that the map stretches the last level, up to MAX_ZOOM. */
const BASEMAP_MAX_NATIVE_ZOOM = 18;
const MAX_ZOOM = 22;

const basemapLayerID = (key: BasemapKey) => `basemap-${key}`;

function buildBasemapStyle(visibleBasemap: BasemapKey): StyleSpecification {
    return {
        version: 8,
        // No `glyphs` on purpose: the map draws no text yet, so no layer with a text label may be added to it.
        // Labels arrive once the glyph ranges are built and served from the app's assets.
        sources: Object.fromEntries(
            BASEMAPS.map((basemap) => [
                basemapLayerID(basemap.key),
                { type: "raster", tiles: [basemap.tiles], tileSize: 256, maxzoom: BASEMAP_MAX_NATIVE_ZOOM, attribution: "Tiles &copy; Esri" },
            ])
        ),
        // Every basemap is in the style from the start and switched by visibility, so changing basemap never
        // disturbs the layers added on top.
        layers: BASEMAPS.map((basemap) => ({
            id: basemapLayerID(basemap.key),
            type: "raster",
            source: basemapLayerID(basemap.key),
            layout: { visibility: basemap.key === visibleBasemap ? "visible" : "none" },
        })),
    };
}

/** MapLibre GL JS 6 draws with WebGL2 only. */
function isWebGLAvailable(): boolean {
    try {
        return !!document.createElement("canvas").getContext("webgl2");
    } catch {
        return false;
    }
}

let workerUrlIsSet = false;

/**
 * MapLibre loads its worker as a module from a URL beside its own module, which a bundled build no longer has.
 * angular.json copies the worker and the chunk it imports to assets/maplibre/, and this points MapLibre there.
 */
function setWorkerUrlOnce(): void {
    if (!workerUrlIsSet) {
        setWorkerUrl(new URL("assets/maplibre/maplibre-gl-worker.mjs", document.baseURI).href);
        workerUrlIsSet = true;
    }
}

/**
 * A MapLibre GL map on the Esri basemaps, with a basemap picker and the standard controls. It emits the map
 * once the style has loaded; the page then adds layers with `map-layer` components or directly.
 *
 * MapLibre maps and Leaflet maps are separate: nothing in this folder touches a Leaflet map.
 *
 * The app runs without zone.js change detection, so state lives in signals that MapLibre callbacks set directly.
 */
@Component({
    selector: "neptune-maplibre-map",
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: "./neptune-maplibre-map.component.html",
    styleUrl: "./neptune-maplibre-map.component.scss",
})
export class NeptuneMaplibreMapComponent implements AfterViewInit, OnDestroy {
    private readonly frame = viewChild<ElementRef<HTMLDivElement>>("frame");
    private readonly container = viewChild<ElementRef<HTMLDivElement>>("container");

    /** Any CSS height. */
    public readonly height = input("600px");
    /** Where the map opens: [west, south, east, north]. */
    public readonly bounds = input<MapBounds>(ORANGE_COUNTY_BOUNDS);
    /**
     * Room left between `bounds` and the map's edge, in pixels. Give more at the top when a pin sits on the
     * top edge of the bounds: a pin is drawn above the point it marks.
     */
    public readonly boundsPadding = input<number | PaddingOptions>(20);
    public readonly initialBasemap = input<BasemapKey>("terrain");

    /** The map, once its style has loaded and layers can be added. */
    public readonly mapReady = output<MapLibreMap>();

    public readonly basemaps = BASEMAPS;
    public readonly activeBasemap = signal<BasemapKey>("terrain");
    public readonly webglAvailable = signal(isWebGLAvailable());
    /** Null until the style has loaded. */
    public readonly map = signal<MapLibreMap | null>(null);

    private mapInstance: MapLibreMap | null = null;
    private resizeObserver: ResizeObserver | null = null;

    public ngAfterViewInit(): void {
        const container = this.container()?.nativeElement;
        if (!this.webglAvailable() || !container) {
            return;
        }

        setWorkerUrlOnce();
        this.activeBasemap.set(this.initialBasemap());

        let map: MapLibreMap;
        try {
            map = new MapLibreMap({
                container,
                style: buildBasemapStyle(this.activeBasemap()),
                bounds: this.bounds() as LngLatBoundsLike,
                fitBoundsOptions: { padding: this.boundsPadding() },
                maxZoom: MAX_ZOOM,
                attributionControl: { compact: true },
                // North stays up, as on the Leaflet maps.
                dragRotate: false,
                pitchWithRotate: false,
                touchPitch: false,
                // On a touch device one finger scrolls the page and two move the map; a mouse keeps plain wheel zoom.
                cooperativeGestures: window.matchMedia("(pointer: coarse)").matches,
            });
        } catch (error) {
            // A browser can offer WebGL2 and still refuse a context (blocked GPU, too many contexts).
            console.error("The map could not be created.", error);
            this.webglAvailable.set(false);
            return;
        }
        this.mapInstance = map;
        map.touchZoomRotate.disableRotation();

        map.addControl(new NavigationControl({ showCompass: false }), "top-left");
        // Fullscreen takes the whole frame, so the basemap picker and anything projected over the map come along.
        map.addControl(new FullscreenControl({ container: this.frame()?.nativeElement }), "top-left");
        map.addControl(new ScaleControl({ unit: "imperial" }), "bottom-left");

        map.on("load", () => {
            this.map.set(map);
            this.applyBasemap();
            this.mapReady.emit(map);
        });

        // The map measures its container once, when created. If the layout settles later it has to measure again.
        this.resizeObserver = new ResizeObserver(() => this.mapInstance?.resize());
        this.resizeObserver.observe(container);
    }

    public setBasemap(key: BasemapKey): void {
        this.activeBasemap.set(key);
        // Before the style has loaded there are no layers to switch; the load handler applies the choice.
        if (this.map()) {
            this.applyBasemap();
        }
    }

    private applyBasemap(): void {
        const active = this.activeBasemap();
        for (const basemap of BASEMAPS) {
            this.mapInstance?.setLayoutProperty(basemapLayerID(basemap.key), "visibility", basemap.key === active ? "visible" : "none");
        }
    }

    public ngOnDestroy(): void {
        this.resizeObserver?.disconnect();
        this.resizeObserver = null;
        this.mapInstance?.remove();
        this.mapInstance = null;
    }
}
