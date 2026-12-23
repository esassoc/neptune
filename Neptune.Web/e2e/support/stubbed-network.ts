import { expect, test as base } from "@playwright/test";
import type { Page, Route } from "@playwright/test";
import type { BoundingBoxDto } from "src/app/shared/generated/model/bounding-box-dto";
import type { FieldDefinitionDto } from "src/app/shared/generated/model/field-definition-dto";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import type { MapLayerManifestDto } from "src/app/shared/generated/model/map-layer-manifest-dto";
import type { MapLayerManifestItemDto } from "src/app/shared/generated/model/map-layer-manifest-item-dto";
import type { NeptunePageDto } from "src/app/shared/generated/model/neptune-page-dto";
import { RefreshPattern } from "src/app/shared/generated/model/refresh-pattern";
import { ServingMode } from "src/app/shared/generated/model/serving-mode";
import type { SystemInfoDto } from "src/app/shared/generated/model/system-info-dto";
import { environment } from "src/environments/environment";

/**
 * Answers every request the app makes to a server other than its own, so a browser test needs no API, no
 * database and no internet. A test gets it by importing `test` from here, and can read what was asked for
 * from the `network` fixture:
 *
 *     import { expect, test } from "./support/stubbed-network";
 *     test.use({ api: { "/treatment-bmps": [...] } });
 *     test("...", async ({ page, network }) => { ... });
 *
 * A request nothing here answers is recorded and fails the test when it ends, as does any request to a
 * GeoServer: a test passes only if the page ran on stubs alone.
 */

/** The data version every stubbed layer is at. Tile URLs carry it as `?v=`. */
export const STUB_LAYER_VERSION = 1;

/** The side of a vector tile, in the tile's own units. */
const TILE_EXTENT = 4096;

// ---------------------------------------------------------------------------------------------------------
// The layer manifest (GET map-layers), as MapLayersController.GetManifest writes it. Keys, id attributes and
// zoom ranges are the registry's (Neptune.MapLayers/Layers/NeptuneMapLayers.cs). Every layer is served as
// API tiles: a PMTiles file is read by byte range, which a test of the map itself doesn't need.
// ---------------------------------------------------------------------------------------------------------

function manifestItem(key: MapLayerKey, idAttribute: string, refresh: RefreshPattern, minZoom: number, maxZoom: number): MapLayerManifestItemDto {
    return {
        Key: key,
        SourceLayer: key,
        Refresh: refresh,
        Serving: ServingMode.Tiles,
        Version: STUB_LAYER_VERSION,
        MinZoom: minZoom,
        MaxZoom: maxZoom,
        IDAttribute: idAttribute,
        TilesUrl: `map-layers/${key}/tiles/{z}/{x}/{y}.pbf?v=${STUB_LAYER_VERSION}`,
        PmtilesUrl: null,
    };
}

export const STUB_MANIFEST: MapLayerManifestDto = {
    Layers: [
        manifestItem(MapLayerKey.Delineations, "DelineationID", RefreshPattern.Live, 7, 16),
        manifestItem(MapLayerKey.Jurisdictions, "StormwaterJurisdictionID", RefreshPattern.Static, 6, 14),
        manifestItem(MapLayerKey.LandUseBlocks, "LandUseBlockID", RefreshPattern.Static, 7, 16),
        manifestItem(MapLayerKey.LoadGeneratingUnits, "LoadGeneratingUnitID", RefreshPattern.Batch, 7, 16),
        manifestItem(MapLayerKey.OCTAPrioritizations, "OCTAPrioritizationID", RefreshPattern.Static, 7, 14),
        manifestItem(MapLayerKey.OnlandVisualTrashAssessmentAreas, "OnlandVisualTrashAssessmentAreaID", RefreshPattern.Live, 7, 16),
        manifestItem(MapLayerKey.Parcels, "ParcelID", RefreshPattern.Static, 13, 16),
        manifestItem(MapLayerKey.ParcelsWithWaterQualityManagementPlans, "ParcelID", RefreshPattern.Live, 13, 16),
        manifestItem(MapLayerKey.RegionalSubbasins, "RegionalSubbasinID", RefreshPattern.Static, 11, 16),
        manifestItem(MapLayerKey.TrashGeneratingUnits, "TrashGeneratingUnitID", RefreshPattern.Batch, 7, 16),
        manifestItem(MapLayerKey.WaterQualityManagementPlans, "WaterQualityManagementPlanID", RefreshPattern.Live, 7, 16),
    ],
};

// ---------------------------------------------------------------------------------------------------------
// A vector tile holding one square polygon, in the middle half of the tile. It is the same for every tile
// address, so a layer drawn from it shows a square in each tile on screen.
// ---------------------------------------------------------------------------------------------------------

function varint(value: number): number[] {
    const bytes: number[] = [];
    let rest = value >>> 0;
    while (rest > 0x7f) {
        bytes.push((rest & 0x7f) | 0x80);
        rest >>>= 7;
    }
    bytes.push(rest);
    return bytes;
}

const zigzag = (value: number): number => (value << 1) ^ (value >> 31);
const numberField = (field: number, value: number): number[] => [...varint(field << 3), ...varint(value)];
const bytesField = (field: number, bytes: number[]): number[] => [...varint((field << 3) | 2), ...varint(bytes.length), ...bytes];
const textField = (field: number, text: string): number[] => bytesField(field, [...Buffer.from(text, "utf8")]);

/**
 * A Mapbox Vector Tile (version 2) with one layer holding one square polygon, which carries `idAttribute` = 1.
 * Written out by hand so the tests need no encoder.
 */
export function squareVectorTile(sourceLayer: string, idAttribute: string): Buffer {
    const near = TILE_EXTENT / 4;
    const side = TILE_EXTENT / 2;
    const MOVE_TO = 1;
    const LINE_TO = 2;
    const CLOSE_PATH = 7;
    const command = (id: number, count: number): number => (id & 0x7) | (count << 3);
    // Clockwise on screen, which is how the format writes an outer ring.
    const geometry = [
        command(MOVE_TO, 1),
        zigzag(near),
        zigzag(near),
        command(LINE_TO, 3),
        zigzag(side),
        zigzag(0),
        zigzag(0),
        zigzag(side),
        zigzag(-side),
        zigzag(0),
        command(CLOSE_PATH, 1),
    ];
    const POLYGON = 3;
    const feature = [...numberField(1, 1), ...bytesField(2, [0, 0]), ...numberField(3, POLYGON), ...bytesField(4, geometry.flatMap(varint))];
    const intValue = numberField(4, 1);
    const layer = [
        ...textField(1, sourceLayer),
        ...bytesField(2, feature),
        ...textField(3, idAttribute),
        ...bytesField(4, intValue),
        ...numberField(5, TILE_EXTENT),
        ...numberField(15, 2),
    ];
    return Buffer.from(bytesField(3, layer));
}

/** One transparent pixel: what every basemap and picture tile is answered with. */
const TRANSPARENT_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

/** Servers that draw pictures for the map: the Esri basemaps and the County's stormwater network. */
const PICTURE_TILE_HOSTS = ["services.arcgisonline.com", "server.arcgisonline.com", "wtb.maptiles.arcgis.com", "ocgis.com"];

/** Stylesheets index.html and the app's SCSS load from other servers. The tests don't look at fonts or icons. */
const STYLESHEET_HOSTS = ["fonts.googleapis.com", "use.fontawesome.com"];

const GEOSERVER_URL = /geoserver|mapserver\./i;

const CORS_HEADERS = { "access-control-allow-origin": "*" };

// ---------------------------------------------------------------------------------------------------------
// The API
// ---------------------------------------------------------------------------------------------------------

const API_ORIGIN = new URL(environment.mainAppApiUrl).origin;
const API_BASE_PATH = new URL(environment.mainAppApiUrl).pathname.replace(/\/+$/, "");

const SYSTEM_INFO: SystemInfoDto = {
    Environment: "Test",
    Application: "Neptune",
    FullInformationalVersion: "0.0.0-e2e",
    Version: "0.0.0",
    PodName: "e2e",
    CompilationDateTime: "2026-01-01T00:00:00Z",
};

/** Orange County: where a map opens for someone signed out. */
const ALL_JURISDICTIONS_BOUNDING_BOX: BoundingBoxDto = { Left: -118.09, Bottom: 33.46, Right: -117.52, Top: 33.84 };

type ApiAnswer = { json: unknown } | { tile: Buffer } | { empty: true };

/** The answers every page needs, by path under the API's base URL. Anything else has to come from the test's `api`. */
function defaultApiAnswer(path: string): ApiAnswer | null {
    if (path === "/") {
        return { json: SYSTEM_INFO };
    }
    if (path === "/map-layers") {
        return { json: STUB_MANIFEST };
    }
    if (path === "/jurisdictions/bounding-box") {
        return { json: ALL_JURISDICTIONS_BOUNDING_BOX };
    }
    const tile = /^\/map-layers\/([A-Za-z]+)\/tiles\/\d+\/\d+\/\d+\.pbf$/.exec(path);
    if (tile) {
        const layer = STUB_MANIFEST.Layers?.find((item) => item.Key === tile[1]);
        // The API answers an empty tile with 204. Only the jurisdictions have something in every tile.
        return layer?.Key === MapLayerKey.Jurisdictions ? { tile: squareVectorTile(layer.SourceLayer!, layer.IDAttribute!) } : layer ? { empty: true } : null;
    }
    const richText = /^\/custom-rich-texts\/(\d+)$/.exec(path);
    if (richText) {
        const page: NeptunePageDto = { NeptunePageID: Number(richText[1]), NeptunePageContent: "", IsEmptyContent: true };
        return { json: page };
    }
    const fieldDefinition = /^\/field-definitions\/(\d+)$/.exec(path);
    if (fieldDefinition) {
        const definition: FieldDefinitionDto = {
            FieldDefinitionID: Number(fieldDefinition[1]),
            FieldDefinitionType: { FieldDefinitionTypeID: Number(fieldDefinition[1]) },
            FieldDefinitionValue: "",
        };
        return { json: definition };
    }
    return null;
}

/** What the page asked other servers for, and how to pick out the map's requests. */
export class NetworkLog {
    /** Every request that left the app's own server, in order. */
    public readonly requests: URL[] = [];
    /** Requests nothing answered, as "METHOD url". */
    public readonly unstubbed: string[] = [];

    /** The API calls made to a path under the API's base URL ("/treatment-bmps"). */
    public apiRequests(path: string): URL[] {
        return this.requests.filter((url) => url.origin === API_ORIGIN && url.pathname === `${API_BASE_PATH}${path}`);
    }

    /** The tiles asked for of one served layer. */
    public tileRequests(layerKey: MapLayerKey): URL[] {
        return this.requests.filter((url) => url.origin === API_ORIGIN && url.pathname.startsWith(`${API_BASE_PATH}/map-layers/${layerKey}/tiles/`));
    }

    /** The Esri basemap tiles asked for. */
    public basemapRequests(): URL[] {
        return this.requests.filter((url) => url.hostname.endsWith("arcgisonline.com") || url.hostname.endsWith("maptiles.arcgis.com"));
    }

    public geoServerRequests(): URL[] {
        return this.requests.filter((url) => GEOSERVER_URL.test(url.href));
    }

    /** Drop what has been recorded so far: for a test that makes a stray request on purpose. */
    public forget(): void {
        this.requests.length = 0;
        this.unstubbed.length = 0;
    }
}

/**
 * Route every request the page makes. `appOrigin` is the server the app itself is served from; only requests
 * to it go through. `api` gives the JSON for API paths a page needs beyond the defaults (or in place of one):
 * `{ "/treatment-bmps": [...] }`.
 */
export async function stubNetwork(page: Page, appOrigin: string, api: Record<string, unknown> = {}): Promise<NetworkLog> {
    const log = new NetworkLog();

    await page.route("**/*", async (route: Route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === appOrigin || url.protocol === "data:" || url.protocol === "blob:") {
            // The app's own files, from the dev server. Another port on this machine is another server (a local
            // API or GeoServer, say) and is held to the stubs like any other.
            return route.continue();
        }
        log.requests.push(url);

        if (PICTURE_TILE_HOSTS.includes(url.hostname)) {
            return route.fulfill({ status: 200, contentType: "image/png", headers: CORS_HEADERS, body: TRANSPARENT_PNG });
        }
        if (STYLESHEET_HOSTS.includes(url.hostname)) {
            return route.fulfill({ status: 200, contentType: "text/css", headers: CORS_HEADERS, body: "" });
        }
        if (url.origin === API_ORIGIN && request.method() === "GET") {
            const path = url.pathname.slice(API_BASE_PATH.length) || "/";
            const answer: ApiAnswer | null = path in api ? { json: api[path] } : defaultApiAnswer(path);
            if (answer && "json" in answer) {
                return route.fulfill({ status: 200, contentType: "application/json", headers: CORS_HEADERS, body: JSON.stringify(answer.json) });
            }
            if (answer && "tile" in answer) {
                return route.fulfill({ status: 200, contentType: "application/vnd.mapbox-vector-tile", headers: CORS_HEADERS, body: answer.tile });
            }
            if (answer) {
                return route.fulfill({ status: 204, headers: CORS_HEADERS });
            }
        }

        log.unstubbed.push(`${request.method()} ${url.href}`);
        return route.fulfill({ status: 404, headers: CORS_HEADERS, body: "" });
    });

    return log;
}

interface StubbedNetworkFixtures {
    /** API answers for this test, by path: `test.use({ api: { "/treatment-bmps": [...] } })`. */
    api: Record<string, unknown>;
    /** The page's network, stubbed before the test starts and checked when it ends. */
    network: NetworkLog;
}

export const test = base.extend<StubbedNetworkFixtures>({
    api: [{}, { option: true }],
    // Automatic: a test that never mentions `network` is stubbed and checked all the same.
    network: [
        async ({ page, api, baseURL }, use) => {
            if (!baseURL) {
                throw new Error("The browser tests need `use.baseURL` (playwright.config.ts): it is the one server a page may reach.");
            }
            const pageErrors: string[] = [];
            page.on("pageerror", (error) => pageErrors.push(error.message));

            const log = await stubNetwork(page, new URL(baseURL).origin, api);
            await use(log);

            expect(log.unstubbed, "requests no stub answered").toEqual([]);
            expect(
                log.geoServerRequests().map((url) => url.href),
                "requests to a GeoServer"
            ).toEqual([]);
            expect(pageErrors, "uncaught errors on the page").toEqual([]);
        },
        { auto: true },
    ],
});

export { expect };
