import { TestBed } from "@angular/core/testing";
import { AuthService as Auth0Service } from "@auth0/auth0-angular";
import { firstValueFrom, of } from "rxjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";

import { MapLayerManifestService, SIGNED_TILE_PROTOCOL } from "src/app/shared/components/map/map-layer-manifest.service";
import { MapLayersService } from "src/app/shared/generated/api/map-layers.service";
import { Configuration } from "src/app/shared/generated/configuration";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { MapLayerManifestDto } from "src/app/shared/generated/model/map-layer-manifest-dto";
import { MapLayerManifestItemDto } from "src/app/shared/generated/model/map-layer-manifest-item-dto";
import { ServingMode } from "src/app/shared/generated/model/serving-mode";

const API = "https://api.example.test";

const delineations: MapLayerManifestItemDto = {
    Key: MapLayerKey.Delineations,
    TilesUrl: "map-layers/Delineations/tiles/{z}/{x}/{y}.pbf?v=1&s=abc",
    Serving: ServingMode.Tiles,
    LimitedByCaller: true,
};
const parcels: MapLayerManifestItemDto = { Key: MapLayerKey.Parcels, TilesUrl: "map-layers/Parcels/tiles/{z}/{x}/{y}.pbf?v=1", Serving: ServingMode.Tiles, LimitedByCaller: false };
const landUseBlocks: MapLayerManifestItemDto = {
    Key: MapLayerKey.LandUseBlocks,
    TilesUrl: "map-layers/LandUseBlocks/tiles/{z}/{x}/{y}.pbf?v=7",
    PmtilesUrl: "map-layers/LandUseBlocks/pmtiles?v=7",
    Serving: ServingMode.Pmtiles,
    LimitedByCaller: true,
};
const manifest: MapLayerManifestDto = { Layers: [delineations, parcels, landUseBlocks] };

/** Signed in, each read of the token gives the next one: the sign-in library renews it when it runs out. */
function setUp(signedIn: boolean): MapLayerManifestService {
    let reads = 0;
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
        providers: [
            { provide: Configuration, useValue: new Configuration({ basePath: API }) },
            { provide: MapLayersService, useValue: { getManifestMapLayers: () => of(manifest) } },
            { provide: Auth0Service, useValue: { isAuthenticated$: of(signedIn), getAccessTokenSilently: () => of(`token-${++reads}`) } },
        ],
    });
    return TestBed.inject(MapLayerManifestService);
}

function authorizationOf(call: unknown[]): string | null {
    const init = call[1] as RequestInit;
    return new Headers(init.headers).get("Authorization");
}

describe("MapLayerManifestService sign-in for map requests", () => {
    let service: MapLayerManifestService;
    let fetchSpy: MockInstance<typeof fetch>;

    beforeEach(async () => {
        fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
        service = setUp(true);
        await firstValueFrom(service.getManifest());
    });

    afterEach(() => vi.restoreAllMocks());

    it("fetches a limited layer's tiles itself, and leaves other layers' tiles to the map", () => {
        expect(service.tilesUrl(delineations)).toBe(`${SIGNED_TILE_PROTOCOL}://${API}/map-layers/Delineations/tiles/{z}/{x}/{y}.pbf?v=1&s=abc`);
        expect(service.tilesUrl(parcels)).toBe(`${API}/map-layers/Parcels/tiles/{z}/{x}/{y}.pbf?v=1`);
    });

    it("sends each limited tile request with the sign-in as it is when the request goes", async () => {
        const url = `${API}/map-layers/Delineations/tiles/14/2829/6548.pbf?v=1&s=abc`;
        const first = await service.fetchSignedTile(url, new AbortController());
        await service.fetchSignedTile(url, new AbortController());

        expect(new Uint8Array(first.data)).toEqual(new Uint8Array([1, 2, 3]));
        expect(fetchSpy.mock.calls.map((call) => call[0])).toEqual([url, url]);
        expect(fetchSpy.mock.calls.map(authorizationOf)).toEqual(["Bearer token-1", "Bearer token-2"]);
    });

    it("reads an empty tile as empty, and a failed one as an error", async () => {
        fetchSpy.mockImplementationOnce(async () => new Response(null, { status: 204 }));
        expect((await service.fetchSignedTile(`${API}/map-layers/Delineations/tiles/1/2/3.pbf`, new AbortController())).data.byteLength).toBe(0);

        fetchSpy.mockImplementationOnce(async () => new Response("no", { status: 500 }));
        await expect(service.fetchSignedTile(`${API}/map-layers/Delineations/tiles/1/2/3.pbf`, new AbortController())).rejects.toThrow(/500/);
    });

    it("sends no sign-in for a signed-out visitor", async () => {
        const signedOut = setUp(false);
        await signedOut.fetchSignedTile(`${API}/map-layers/Delineations/tiles/1/2/3.pbf`, new AbortController());
        expect(authorizationOf(fetchSpy.mock.calls[0])).toBeNull();
    });

    it("reads a limited layer's PMTiles file with the sign-in as it is at each read", async () => {
        expect(service.pmtilesUrl(landUseBlocks)).toBe(`pmtiles://${API}/map-layers/LandUseBlocks/pmtiles?v=7`);
        const file = service["protocol"].get(`${API}/map-layers/LandUseBlocks/pmtiles?v=7`);
        expect(file).toBeDefined();

        fetchSpy.mockImplementation(async () => new Response(new Uint8Array(4), { status: 206, headers: { "Content-Range": "bytes 0-3/100" } }));
        await file!.source.getBytes(0, 4);
        await file!.source.getBytes(4, 4);

        expect(fetchSpy.mock.calls.map(authorizationOf)).toEqual(["Bearer token-1", "Bearer token-2"]);
    });
});
