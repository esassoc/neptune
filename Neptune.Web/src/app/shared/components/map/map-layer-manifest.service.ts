import { inject, Injectable } from "@angular/core";
import { AuthService as Auth0Service } from "@auth0/auth0-angular";
import { addProtocol } from "maplibre-gl";
import type { GetResourceResponse, VectorSourceSpecification } from "maplibre-gl";
import { FetchSource, PMTiles, Protocol } from "pmtiles";
import type { RangeResponse } from "pmtiles";
import { catchError, defer, firstValueFrom, map, Observable, of, shareReplay, switchMap, take, throwError } from "rxjs";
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
 * The scheme of a limited layer's tile URLs (`neptune-signed://https://…`). Its tiles are fetched here and
 * not by the map library, so that each one waits for the user's sign-in as it is at that moment: a token
 * that ran out while the tab sat idle is renewed before the request, not sent and answered as signed out.
 */
export const SIGNED_TILE_PROTOCOL = "neptune-signed";
const signedTilePrefix = `${SIGNED_TILE_PROTOCOL}://`;

/** Like the PMTiles protocol, registered once; it fetches through the service that registered it last. */
let signedTileFetch: ((url: string, abortController: AbortController) => Promise<GetResourceResponse<ArrayBuffer>>) | null = null;
let signedTileProtocolRegistered = false;

function registerSignedTileProtocol(fetchTile: (url: string, abortController: AbortController) => Promise<GetResourceResponse<ArrayBuffer>>): void {
    signedTileFetch = fetchTile;
    if (!signedTileProtocolRegistered) {
        signedTileProtocolRegistered = true;
        addProtocol(SIGNED_TILE_PROTOCOL, (request, abortController) => signedTileFetch!(request.url.substring(signedTilePrefix.length), abortController));
    }
}

/** A PMTiles file read with the user's sign-in as it is at each byte-range read, for the same reason. */
class SignedFetchSource extends FetchSource {
    constructor(
        url: string,
        private readonly signInHeaders: () => Promise<Record<string, string>>
    ) {
        super(url);
    }

    override async getBytes(offset: number, length: number, passedSignal?: AbortSignal, etag?: string): Promise<RangeResponse> {
        const headers = await this.signInHeaders();
        // The read copies the headers as it starts, so a read begun alongside this one keeps its own.
        this.customHeaders = new Headers(headers);
        return super.getBytes(offset, length, passedSignal, etag);
    }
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

/**
 * The map layers the API serves (`GET map-layers`): which layers exist, how each is served, and their URLs.
 * One read is shared by every layer that asks within `MANIFEST_MAX_AGE_MS`.
 *
 * Some layers' rows depend on who is asking (`LimitedByCaller`: data that belongs to a jurisdiction goes to
 * that jurisdiction's people). The map library fetches tiles and files itself, outside the app's sign-in
 * handling, so a limited layer's tiles and PMTiles file are fetched here instead, each request with the
 * user's sign-in (`SIGNED_TILE_PROTOCOL`, `SignedFetchSource`). Other layers' requests go as they always have.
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

    private readonly protocol: Protocol;

    constructor() {
        this.protocol = registerPmtilesProtocol();
        registerSignedTileProtocol((url, abortController) => this.fetchSignedTile(url, abortController));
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

    /**
     * A limited layer's tile (`SIGNED_TILE_PROTOCOL`), fetched with the user's sign-in. An empty tile (204) is
     * an empty buffer; any other failure is an error, as the map library's own fetch would report it.
     */
    public async fetchSignedTile(url: string, abortController: AbortController): Promise<GetResourceResponse<ArrayBuffer>> {
        const headers = await this.signInHeaders();
        const response = await fetch(url, { headers, signal: abortController.signal });
        if (response.status === 204) {
            return { data: new ArrayBuffer(0) };
        }
        if (!response.ok) {
            throw new Error(`Map tile request failed with ${response.status}: ${url}`);
        }
        return { data: await response.arrayBuffer(), cacheControl: response.headers.get("Cache-Control"), expires: response.headers.get("Expires") };
    }

    /**
     * The user's sign-in, as a header, read when a request is about to go. The sign-in library keeps the token
     * and renews it when it is about to run out, so this is cheap. None when signed out or when it can't be read.
     */
    private signInHeaders(): Promise<Record<string, string>> {
        const auth0 = this.auth0;
        if (!auth0) {
            return Promise.resolve({});
        }
        return firstValueFrom(
            defer(() => auth0.isAuthenticated$.pipe(take(1))).pipe(
                switchMap((isAuthenticated) => (isAuthenticated ? auth0.getAccessTokenSilently().pipe(catchError(() => of(null))) : of(null))),
                map((token): Record<string, string> => (token ? { Authorization: `Bearer ${token}` } : {}))
            )
        );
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

    /**
     * The layer's tile URL template. It carries the layer's data version, so a new version is a new URL. A
     * limited layer's tiles are fetched with the user's sign-in (`SIGNED_TILE_PROTOCOL`).
     */
    public tilesUrl(layer: MapLayerManifestItemDto): string {
        const url = this.absoluteUrl(layer.TilesUrl);
        return layer.LimitedByCaller ? `${signedTilePrefix}${url}` : url;
    }

    /**
     * The `pmtiles://` URL of a layer's built file. A limited layer's file is sent only to a user who may read
     * all of it, so it is read with the user's sign-in; each new version's file is set up for that here.
     */
    public pmtilesUrl(layer: MapLayerManifestItemDto): string {
        const fileUrl = this.absoluteUrl(layer.PmtilesUrl);
        if (layer.LimitedByCaller && !this.protocol.get(fileUrl)) {
            this.protocol.add(new PMTiles(new SignedFetchSource(fileUrl, () => this.signInHeaders())));
        }
        return `pmtiles://${fileUrl}`;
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
