import { StyleSpecification, validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { describe, expect, it } from "vitest";

import {
    ASSET_SHAPE_STYLE_LAYERS,
    assetKey,
    assetShapes,
    boundsAround,
    RADIUS_CIRCLE_STYLE_LAYERS,
    radiusCircle,
} from "src/app/pages/home/home-index/field-actions-panel/field-actions-map";
import { MapLayerStyleLayer, OVTA_SCORE_RULES } from "src/app/shared/components/map/map-layer-styles";
import { NearbyAssetDto } from "src/app/shared/generated/model/nearby-asset-dto";

const HERE = { latitude: 33.6, longitude: -117.8 };

const SQUARE: GeoJSON.Polygon = {
    type: "Polygon",
    coordinates: [
        [
            [-117.801, 33.599],
            [-117.799, 33.599],
            [-117.799, 33.601],
            [-117.801, 33.601],
            [-117.801, 33.599],
        ],
    ],
};

function asset(type: string, id: number, name = `${type} ${id}`): NearbyAssetDto {
    return { AssetType: type, AssetID: id, AssetName: name, Latitude: 33.6, Longitude: -117.8 } as NearbyAssetDto;
}

function collection(idAttribute: string, rows: { id: number; score?: string | null }[]): GeoJSON.FeatureCollection {
    return {
        type: "FeatureCollection",
        features: rows.map((row) => ({ type: "Feature", geometry: SQUARE, properties: { [idAttribute]: row.id, Score: row.score ?? null } })),
    };
}

function asStyle(layers: MapLayerStyleLayer[]): StyleSpecification {
    return {
        version: 8,
        sources: { shapes: { type: "geojson", data: { type: "FeatureCollection", features: [] } } },
        layers: layers.map((layer) => ({ ...layer, source: "shapes" })) as StyleSpecification["layers"],
    };
}

describe("field actions map", () => {
    it("opens a little wider than the search radius, centred on the user", () => {
        const [west, south, east, north] = boundsAround(HERE, 100);

        expect((west + east) / 2).toBeCloseTo(HERE.longitude, 9);
        expect((south + north) / 2).toBeCloseTo(HERE.latitude, 9);
        // 125 metres each way is about 0.0011 degrees of latitude, and more of longitude this far north.
        expect(north - HERE.latitude).toBeCloseTo(125 / 111320, 9);
        expect(east - HERE.longitude).toBeGreaterThan(north - HERE.latitude);
    });

    it("draws the search radius as a closed ring around the user", () => {
        const ring = radiusCircle(HERE, 100).geometry.coordinates[0];

        expect(ring.length).toBeGreaterThan(32);
        expect(ring[0]).toEqual(ring[ring.length - 1]);
        const northmost = Math.max(...ring.map((point) => point[1]));
        expect(northmost - HERE.latitude).toBeCloseTo(100 / 111320, 5);
    });

    it("gives each area row its shape, in its colour, and leaves BMPs to their pins", () => {
        const assets = [asset("BMP", 1), asset("WQMP", 2), asset("OVTA", 3), asset("OVTA", 4)];
        const fetched = {
            WQMP: collection("WaterQualityManagementPlanID", [{ id: 2 }]),
            OVTA: collection("OnlandVisualTrashAssessmentAreaID", [
                { id: 3, score: "B" },
                { id: 4, score: null },
            ]),
        };

        const { shapes, withoutShape } = assetShapes(assets, fetched, null);

        expect(withoutShape).toEqual([]);
        expect(shapes.features.map((feature) => feature.properties?.["assetKey"])).toEqual(["WQMP-2", "OVTA-3", "OVTA-4"]);
        expect(shapes.features[0].properties?.["color"]).toBe("#de54b2");
        expect(shapes.features[1].properties?.["color"]).toBe(OVTA_SCORE_RULES.find((rule) => rule.score === "B")!.color);
        expect(shapes.features[2].properties?.["color"]).toBe(OVTA_SCORE_RULES.find((rule) => rule.score === null)!.color);
        expect(shapes.features[0].properties?.["assetName"]).toBe("WQMP 2");
    });

    it("marks the hovered row's shape and no other", () => {
        const assets = [asset("WQMP", 2), asset("OVTA", 3)];
        const fetched = { WQMP: collection("WaterQualityManagementPlanID", [{ id: 2 }]), OVTA: collection("OnlandVisualTrashAssessmentAreaID", [{ id: 3 }]) };

        const hovered = assetShapes(assets, fetched, assetKey(assets[1])).shapes.features.map((feature) => feature.properties?.["hovered"]);

        expect(hovered).toEqual([false, true]);
    });

    it("falls back to a pin for an area whose shape did not come back", () => {
        const assets = [asset("WQMP", 2), asset("OVTA", 3), asset("OVTA", 4)];
        const fetched = { WQMP: null, OVTA: collection("OnlandVisualTrashAssessmentAreaID", [{ id: 4 }]) };

        const { shapes, withoutShape } = assetShapes(assets, fetched, null);

        expect(withoutShape.map(assetKey)).toEqual(["WQMP-2", "OVTA-3"]);
        expect(shapes.features.map((feature) => feature.properties?.["assetKey"])).toEqual(["OVTA-4"]);
    });

    it("has valid MapLibre styles for the shapes and the radius", () => {
        expect(validateStyleMin(asStyle(ASSET_SHAPE_STYLE_LAYERS)).map((error) => error.message)).toEqual([]);
        expect(validateStyleMin(asStyle(RADIUS_CIRCLE_STYLE_LAYERS)).map((error) => error.message)).toEqual([]);
    });
});
