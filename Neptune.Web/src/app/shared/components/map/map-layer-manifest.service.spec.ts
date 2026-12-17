import { TestBed } from "@angular/core/testing";
import { AuthService as Auth0Service } from "@auth0/auth0-angular";
import { firstValueFrom, of } from "rxjs";
import { beforeEach, describe, expect, it } from "vitest";

import { MapLayerManifestService } from "src/app/shared/components/map/map-layer-manifest.service";
import { MapLayersService } from "src/app/shared/generated/api/map-layers.service";
import { Configuration } from "src/app/shared/generated/configuration";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { MapLayerManifestDto } from "src/app/shared/generated/model/map-layer-manifest-dto";
import { ServingMode } from "src/app/shared/generated/model/serving-mode";

const API = "https://api.example.test";

const manifest: MapLayerManifestDto = {
    Layers: [
        { Key: MapLayerKey.Delineations, TilesUrl: "map-layers/Delineations/tiles/{z}/{x}/{y}.pbf?v=1&s=abc", Serving: ServingMode.Tiles, LimitedByCaller: true },
        { Key: MapLayerKey.Parcels, TilesUrl: "map-layers/Parcels/tiles/{z}/{x}/{y}.pbf?v=1", Serving: ServingMode.Tiles, LimitedByCaller: false },
    ],
};

function setUp(signedIn: boolean): MapLayerManifestService {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
        providers: [
            { provide: Configuration, useValue: new Configuration({ basePath: API }) },
            { provide: MapLayersService, useValue: { getManifestMapLayers: () => of(manifest) } },
            { provide: Auth0Service, useValue: { isAuthenticated$: of(signedIn), getAccessTokenSilently: () => of("the-token") } },
        ],
    });
    return TestBed.inject(MapLayerManifestService);
}

describe("MapLayerManifestService sign-in for map requests", () => {
    let service: MapLayerManifestService;

    beforeEach(async () => {
        service = setUp(true);
        await firstValueFrom(service.getManifest());
    });

    it("sends the sign-in with a limited layer's tiles", () => {
        const request = service.requestParameters(`${API}/map-layers/Delineations/tiles/14/2829/6548.pbf?v=1&s=abc`);
        expect(request.headers).toEqual({ Authorization: "Bearer the-token" });
    });

    it("sends nothing more with an unlimited layer's tiles, or with any other request", () => {
        expect(service.requestParameters(`${API}/map-layers/Parcels/tiles/14/2829/6548.pbf?v=1`).headers).toBeUndefined();
        expect(service.requestParameters("https://basemaps.example.test/Delineations/tiles/1/2/3.pbf").headers).toBeUndefined();
        expect(service.requestParameters(`${API}/somewhere-else/map-layers/Delineations`).headers).toBeUndefined();
    });

    it("sends no sign-in for a signed-out visitor", async () => {
        const signedOut = setUp(false);
        await firstValueFrom(signedOut.getManifest());
        expect(signedOut.requestParameters(`${API}/map-layers/Delineations/tiles/14/2829/6548.pbf?v=1&s=abc`).headers).toBeUndefined();
    });
});
