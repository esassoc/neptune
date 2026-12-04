import { StyleSpecification, validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { describe, expect, it } from "vitest";

import { ESRI_EXPORT_TILE_SIZE, esriMapServerExportTiles, OC_STORMWATER_NETWORK_TILES } from "src/app/shared/components/map/map-raster-sources";

describe("map raster sources", () => {
    it("asks an ArcGIS map service for one transparent image per tile, in the map's own projection", () => {
        const tiles = esriMapServerExportTiles("https://example.invalid/arcgis/rest/services/Folder/Thing/MapServer");

        expect(tiles.startsWith("https://example.invalid/arcgis/rest/services/Folder/Thing/MapServer/export?")).toBe(true);
        const query = new URLSearchParams(tiles.split("?")[1]);
        // MapLibre fills this placeholder in with the tile's corners.
        expect(query.get("bbox")).toBe("{bbox-epsg-3857}");
        expect(query.get("bboxSR")).toBe("3857");
        expect(query.get("imageSR")).toBe("3857");
        expect(query.get("size")).toBe(`${ESRI_EXPORT_TILE_SIZE},${ESRI_EXPORT_TILE_SIZE}`);
        expect(query.get("transparent")).toBe("true");
        expect(query.get("f")).toBe("image");
    });

    it("gives the same URL whether or not the service URL ends in a slash", () => {
        expect(esriMapServerExportTiles("https://example.invalid/MapServer/")).toBe(esriMapServerExportTiles("https://example.invalid/MapServer"));
    });

    it("makes a raster source MapLibre accepts", () => {
        const style: StyleSpecification = {
            version: 8,
            sources: { network: { type: "raster", tiles: [OC_STORMWATER_NETWORK_TILES], tileSize: ESRI_EXPORT_TILE_SIZE } },
            layers: [{ id: "network", type: "raster", source: "network" }],
        };
        expect(validateStyleMin(style).map((error) => error.message)).toEqual([]);
    });
});
