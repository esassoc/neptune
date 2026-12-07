import { inject, Injectable } from "@angular/core";
import { addProtocol } from "maplibre-gl";
import type { VectorSourceSpecification } from "maplibre-gl";
import { Protocol } from "pmtiles";
import { catchError, map, Observable, shareReplay, throwError } from "rxjs";
import { MapLayersService } from "src/app/shared/generated/api/map-layers.service";
import { Configuration } from "src/app/shared/generated/configuration";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { MapLayerManifestDto } from "src/app/shared/generated/model/map-layer-manifest-dto";
import { MapLayerManifestItemDto } from "src/app/shared/generated/model/map-layer-manifest-item-dto";
import { ServingMode } from "src/app/shared/generated/model/serving-mode";
import { environment } from "src/environments/environment";

/** MapLibre's addProtocol is global, so the PMTiles protocol is registered once for the whole app. */
let pmtilesProtocol: Protocol | null = null;

function registerPmtilesProtocol(): void {
    if (!pmtilesProtocol) {
        pmtilesProtocol = new Protocol();
        addProtocol("pmtiles", pmtilesProtocol.tile);
    }
}

/** The generated client types these responses as a list of features; the API sends a GeoJSON FeatureCollection. */
function toFeatureCollection(response: unknown): GeoJSON.FeatureCollection {
    const body = typeof response === "string" ? JSON.parse(response) : response;
    if (Array.isArray(body)) {
        return { type: "FeatureCollection", features: body as GeoJSON.Feature[] };
    }
    return (body as GeoJSON.FeatureCollection | null) ?? { type: "FeatureCollection", features: [] };
}

/**
 * How long a manifest that has been read is handed to new callers. Long enough that the layers of one page,
 * which all ask as the map loads, share one request; short enough that a page opened later reads it again,
 * and so picks up a layer's new version or newly built PMTiles file.
 */
export const MANIFEST_MAX_AGE_MS = 30000;

/**
 * The map layers the API serves (`GET map-layers`): which layers exist, how each is served, and their URLs.
 * One read is shared by every layer that asks within `MANIFEST_MAX_AGE_MS`.
 */
@Injectable({
    providedIn: "root",
})
export class MapLayerManifestService {
    private readonly mapLayersService = inject(MapLayersService);
    /** The same base path the generated API client uses. */
    private readonly apiBaseUrl = inject(Configuration, { optional: true })?.basePath ?? environment.mainAppApiUrl;

    private manifest$: Observable<MapLayerManifestDto> | null = null;
    private manifestRequestedAt = 0;

    constructor() {
        registerPmtilesProtocol();
    }

    public getManifest(): Observable<MapLayerManifestDto> {
        // This service lives as long as the app does, so a manifest kept forever would point a map opened
        // an hour later at versions, and PMTiles files, that have since been replaced.
        if (this.manifest$ && Date.now() - this.manifestRequestedAt > MANIFEST_MAX_AGE_MS) {
            this.manifest$ = null;
        }
        if (!this.manifest$) {
            this.manifestRequestedAt = Date.now();
            this.manifest$ = this.mapLayersService.getManifestMapLayers().pipe(
                catchError((error) => {
                    // Don't keep a failed read: the next map to ask tries again.
                    this.manifest$ = null;
                    return throwError(() => error);
                }),
                shareReplay(1)
            );
        }
        return this.manifest$;
    }

    /**
     * Forget the manifest, so the next read picks up new versions (after a save or a PMTiles build, say).
     *
     * @param keepIfNewerThanMs keep a manifest asked for within this many milliseconds. Layers that check for
     * new versions on a timer pass it, so several layers checking at the same moment share one request.
     */
    public refresh(keepIfNewerThanMs = 0): void {
        if (keepIfNewerThanMs > 0 && Date.now() - this.manifestRequestedAt < keepIfNewerThanMs) {
            return;
        }
        this.manifest$ = null;
    }

    /** The manifest entry for a layer, or null when the API doesn't list it. */
    public getLayer(layerKey: MapLayerKey): Observable<MapLayerManifestItemDto | null> {
        return this.getManifest().pipe(map((manifest) => manifest.Layers?.find((layer) => layer.Key === layerKey) ?? null));
    }

    /**
     * An absolute URL for a path the manifest gives relative to the API. The path is appended as text and not
     * parsed, because tile URLs carry the `{z}/{x}/{y}` placeholders that URL parsing would escape.
     */
    public absoluteUrl(relativeUrl: string): string {
        const base = new URL(this.apiBaseUrl, document.baseURI).href.replace(/\/+$/, "");
        return `${base}/${relativeUrl.replace(/^\/+/, "")}`;
    }

    public isServedAsPmtiles(layer: MapLayerManifestItemDto): boolean {
        return layer.Serving === ServingMode.Pmtiles && !!layer.PmtilesUrl;
    }

    /** The layer's tile URL template. It carries the layer's data version, so a new version is a new URL. */
    public tilesUrl(layer: MapLayerManifestItemDto): string {
        return this.absoluteUrl(layer.TilesUrl);
    }

    /** The `pmtiles://` URL of a layer's built file. */
    public pmtilesUrl(layer: MapLayerManifestItemDto): string {
        return `pmtiles://${this.absoluteUrl(layer.PmtilesUrl)}`;
    }

    /**
     * The MapLibre source for a layer: its PMTiles file when one has been built, and otherwise (and for every
     * layer served as tiles) the API's tile endpoint. The map overzooms past the layer's maximum zoom.
     *
     * Each feature's id is its id attribute, which is what lets the map keep state against a feature (the
     * shape under the pointer). A dot standing in for a shape too small to draw has no id attribute, and no id.
     */
    public buildSource(layer: MapLayerManifestItemDto): VectorSourceSpecification {
        const promoteId = layer.IDAttribute ? { promoteId: layer.IDAttribute } : {};
        if (this.isServedAsPmtiles(layer)) {
            return { type: "vector", url: this.pmtilesUrl(layer), ...promoteId };
        }
        return { type: "vector", tiles: [this.tilesUrl(layer)], minzoom: layer.MinZoom, maxzoom: layer.MaxZoom, ...promoteId };
    }

    /** Whole features by id (`GET map-layers/{key}/features?ids=`). Features read from tiles are clipped to the tile. */
    public getFeatures(layerKey: MapLayerKey, ids: number[]): Observable<GeoJSON.FeatureCollection> {
        return this.mapLayersService.getFeaturesMapLayers(layerKey, ids.join(",")).pipe(map(toFeatureCollection));
    }

    /**
     * The layer's whole features at a point (`GET map-layers/{key}/at`): what a click on the map landed on,
     * whether or not the layer is switched on, and with the attributes tiles leave out.
     */
    public getFeaturesAt(layerKey: MapLayerKey, longitude: number, latitude: number): Observable<GeoJSON.FeatureCollection> {
        return this.mapLayersService.getFeaturesAtMapLayers(layerKey, longitude, latitude).pipe(map(toFeatureCollection));
    }
}
