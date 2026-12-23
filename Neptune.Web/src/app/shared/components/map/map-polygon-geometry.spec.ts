import { describe, expect, it } from "vitest";
import { countPolygonCorners, featureOfGeometry, polygonGeometryOf } from "src/app/shared/components/map/map-polygon-geometry";

const first: GeoJSON.Position[][] = [
    [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 0],
    ],
];
const second: GeoJSON.Position[][] = [
    [
        [5, 5],
        [6, 5],
        [6, 6],
        [5, 5],
    ],
];

describe("polygonGeometryOf", () => {
    it("gives a lone polygon back as a Polygon, whatever it came wrapped in", () => {
        const polygon: GeoJSON.Polygon = { type: "Polygon", coordinates: first };
        const feature: GeoJSON.Feature = { type: "Feature", geometry: polygon, properties: { name: "a" } };

        expect(polygonGeometryOf(polygon)).toEqual(polygon);
        expect(polygonGeometryOf(feature)).toEqual(polygon);
        expect(polygonGeometryOf({ type: "FeatureCollection", features: [feature] })).toEqual(polygon);
        expect(polygonGeometryOf(JSON.stringify(feature))).toEqual(polygon);
    });

    it("gathers several polygons into one MultiPolygon", () => {
        const collection: GeoJSON.FeatureCollection = {
            type: "FeatureCollection",
            features: [
                { type: "Feature", geometry: { type: "Polygon", coordinates: first }, properties: {} },
                { type: "Feature", geometry: { type: "MultiPolygon", coordinates: [second] }, properties: {} },
            ],
        };

        expect(polygonGeometryOf(collection)).toEqual({ type: "MultiPolygon", coordinates: [first, second] });
    });

    it("keeps the polygons of a mixed collection and drops its points and lines", () => {
        const mixed: GeoJSON.GeometryCollection = {
            type: "GeometryCollection",
            geometries: [
                { type: "Point", coordinates: [0, 0] },
                { type: "Polygon", coordinates: first },
                {
                    type: "LineString",
                    coordinates: [
                        [0, 0],
                        [1, 1],
                    ],
                },
            ],
        };

        expect(polygonGeometryOf(mixed)).toEqual({ type: "Polygon", coordinates: first });
    });

    it("is null when there is no polygon to give", () => {
        expect(polygonGeometryOf(null)).toBeNull();
        expect(polygonGeometryOf(undefined)).toBeNull();
        expect(polygonGeometryOf("not json")).toBeNull();
        expect(polygonGeometryOf({ type: "FeatureCollection", features: [] })).toBeNull();
        expect(polygonGeometryOf({ type: "Feature", geometry: null, properties: {} } as unknown as GeoJSON.Feature)).toBeNull();
        expect(polygonGeometryOf({ type: "Point", coordinates: [0, 0] })).toBeNull();
    });
});

describe("countPolygonCorners", () => {
    it("counts every ring of every polygon", () => {
        expect(countPolygonCorners({ type: "Polygon", coordinates: first })).toBe(4);
        expect(countPolygonCorners({ type: "MultiPolygon", coordinates: [first, [...second, ...first]] })).toBe(12);
    });

    it("is zero for no shape and for shapes that aren't polygons", () => {
        expect(countPolygonCorners(null)).toBe(0);
        expect(countPolygonCorners({ type: "Point", coordinates: [0, 0] })).toBe(0);
    });
});

describe("featureOfGeometry", () => {
    it("wraps the shape as a feature", () => {
        const polygon: GeoJSON.Polygon = { type: "Polygon", coordinates: first };

        expect(featureOfGeometry(polygon)).toEqual({ type: "Feature", geometry: polygon, properties: {} });
        expect(featureOfGeometry(polygon, { id: 3 }).properties).toEqual({ id: 3 });
    });
});
