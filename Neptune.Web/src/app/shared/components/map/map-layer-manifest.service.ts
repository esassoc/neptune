import { inject, Injectable } from "@angular/core";
import { AuthService as Auth0Service } from "@auth0/auth0-angular";
import { addProtocol } from "maplibre-gl";
import type { RequestParameters, VectorSourceSpecification } from "maplibre-gl";
import { FetchSource, PMTiles, Protocol } from "pmtiles";
import { catchError, defer, map, Observable, of, shareReplay, switchMap, take, tap, throwError } from "rxjs";
import { MapLayersService } from "src/app/shared/generated/api/map-layers.service";
import { Configuration } from "src/app/shared/generated/configuration";
import { MapLayerFeatureCollectionDto } from "src/app/shared/generated/model/map-layer-feature-collection-dto";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { MapLayerManifestDto } from "src/app/shared/generated/model/map-layer-manifest-dto";
import { MapLayerManifestItemDto } from "src/app/shared/generated/model/map-layer-manifest-item-dto";
import { ServingMode } from "src/app/shared/generated/model/serving-mode";
import { environment } from "src/environments/environment";

/** MapLibre's addProtocol is global, so the PMTiles protocol is registered once for the whole app. */
let pmtilesProtocol: Protocol | null = null;

function registerPmtilesProtocol(): Protocol {
    if (!pmtilesProtocol) {
        pmtilesProtocol = new Protocol();
        addProtocol("pmtiles", pmtilesProtocol.tile);
    }
    return pmtilesProtocol;
}

/**
 * The API sends a GeoJSON FeatureCollection. The generated type has the same shape with looser members
 * (a geometry of any kind), so it is narrowed here to the type the map components use.
 */
function toFeatureCollection(response: MapLayerFeatureCollectionDto): GeoJSON.FeatureCollection {
    return response as GeoJSON.FeatureCollection;
}

/**
 * How long a manifest that has been read is handed to new callers. Long enough that the layers of one page,
 * which all ask as the map loads, share one request; short enough that a page opened later reads it again,
 * and so picks up a layer's new version or newly built PMTiles file.
 */
export const MANIFEST_MAX_AGE_MS = 30000;

/** How often the sign-in sent with map requests is read again while the app is open, so it never goes stale. */
export const MAP_SIGN_IN_REFRESH_MS = 4 * 60 * 1000;

/**
 * The map layers the API serves (`GET map-layers`): which layers exist, how each is served, and their URLs.
 * One read is shared by every layer that asks within `MANIFEST_MAX_AGE_MS`.
 *
 * Some layers' rows depend on who is asking (`LimitedByCaller`: data that belongs to a jurisdiction goes to
 * that jurisdiction's people). The map library fetches tiles and files itself, outside the app's sign-in
 * handling, so this service holds the user's sign-in for those requests: `requestParameters` adds it to a
 * limited layer's tile requests, and a limited layer's PMTiles file is read with it.
 */
@Injectable({
    providedIn: "root",
})
export class MapLayerManifestService {
    private readonly mapLayersService = inject(MapLayersService);
    /** The same base path the generated API client uses. */
    private readonly apiBaseUrl = inject(Configuration, { optional: true })?.basePath ?? environment.mainAppApiUrl;

    private readonly auth0 = inject(Auth0Service, { optional: true });

    private manifest$: Observable<MapLayerManifestDto> | null = null;
    private manifestRequestedAt = 0;

    /** The user's access token, sent with the map library's requests for limited layers; null when signed out. */
    private accessToken: string | null = null;
    private accessTokenReadAt = 0;
    /** Sent with every byte-range request for a limited layer's PMTiles file. The reader copies it each time. */
    private readonly pmtilesHeaders = new Headers();
    /** The keys of the layers the last manifest said are limited by caller. */
    private readonly limitedLayerKeys = new Set<string>();
    private readonly protocol: Protocol;

    constructor() {
        this.protocol = registerPmtilesProtocol();
    }

    public getManifest(): Observable<MapLayerManifestDto> {
        // This service lives as long as the app does, so a manifest kept forever would point a map opened
        // an hour later at versions, and PMTiles files, that have since been replaced.
        if (this.manifest$ && Date.now() - this.manifestRequestedAt > MANIFEST_MAX_AGE_MS) {
            this.manifest$ = null;
        }
        if (!this.manifest$) {
            this.manifestRequestedAt = Date.now();
            // The sign-in is read first, so the map's own requests carry the same user as the manifest's URLs.
            this.manifest$ = this.readSignIn().pipe(
                switchMap(() => this.mapLayersService.getManifestMapLayers()),
                tap((manifest) => {
                    this.limitedLayerKeys.clear();
                    for (const layer of manifest.Layers ?? []) {
                        if (layer.LimitedByCaller) {
                            this.limitedLayerKeys.add(String(layer.Key));
                        }
                    }
                }),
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

    /**
     * The request the map library makes for a URL (its `transformRequest`): a limited layer's tiles carry the
     * user's sign-in; anything else goes as it is, so a request needs no preflight it didn't need before.
     */
    public requestParameters(url: string): RequestParameters {
        if (this.accessToken && this.isLimitedLayerUrl(url)) {
            if (Date.now() - this.accessTokenReadAt > MAP_SIGN_IN_REFRESH_MS) {
                // Read again in the background; this request goes with the token in hand.
                this.readSignIn().subscribe();
            }
            return { url, headers: { Authorization: `Bearer ${this.accessToken}` } };
        }
        return { url };
    }

    private isLimitedLayerUrl(url: string): boolean {
        const prefix = this.absoluteUrl("map-layers/");
        if (!url.startsWith(prefix)) {
            return false;
        }
        const key = url.substring(prefix.length).split(/[/?]/)[0];
        return this.limitedLayerKeys.has(decodeURIComponent(key));
    }

    /** Reads the user's access token for the map library's requests; none when signed out or when it can't be read. */
    private readSignIn(): Observable<void> {
        const auth0 = this.auth0;
        if (!auth0) {
            return of(undefined);
        }
        return defer(() => auth0.isAuthenticated$.pipe(take(1))).pipe(
            switchMap((isAuthenticated) => (isAuthenticated ? auth0.getAccessTokenSilently().pipe(catchError(() => of(null))) : of(null))),
            tap((token) => this.setAccessToken(token)),
            map(() => undefined)
        );
    }

    private setAccessToken(token: string | null): void {
        this.accessToken = token;
        this.accessTokenReadAt = Date.now();
        if (token) {
            this.pmtilesHeaders.set("Authorization", `Bearer ${token}`);
        } else {
            this.pmtilesHeaders.delete("Authorization");
        }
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
            if (layer.LimitedByCaller) {
                // The file is sent only to a user who may read all of it, so it is read with the user's sign-in.
                const fileUrl = this.absoluteUrl(layer.PmtilesUrl);
                if (!this.protocol.get(fileUrl)) {
                    this.protocol.add(new PMTiles(new FetchSource(fileUrl, this.pmtilesHeaders)));
                }
            }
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
