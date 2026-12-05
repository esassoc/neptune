import { describe, expect, it } from "vitest";

import { boundsOfBoundingBox, boundsOfGeoJSON, boundsOfPoints, isSameMapBounds, parseMapBounds, POINT_VIEW_MARGIN_DEGREES } from "src/app/shared/components/map/map-bounds";

describe("map bounds", () => {
    it("reads a box written west,south,east,north", () => {
        expect(parseMapBounds("-117.8,33.6,-117.7,33.7")).toEqual([-117.8, 33.6, -117.7, 33.7]);
        expect(parseMapBounds(" -117.8, 33.6, -117.7, 33.7 ")).toEqual([-117.8, 33.6, -117.7, 33.7]);
    });

    it("reads nothing from a record with no shape, or from text that is not a box", () => {
        expect(parseMapBounds(null)).toBe(null);
        expect(parseMapBounds(undefined)).toBe(null);
        expect(parseMapBounds("")).toBe(null);
        expect(parseMapBounds("-117.8,33.6,-117.7")).toBe(null);
        expect(parseMapBounds("-117.8,33.6,-117.7,north")).toBe(null);
        expect(parseMapBounds("-117.8,33.6,,33.7"), "an empty part is not zero").toBe(null);
        expect(parseMapBounds("-117.7,33.6,-117.8,33.7"), "west of east").toBe(null);
    });

    it("boxes one point with a margin, so the map has somewhere to open", () => {
        const bounds = boundsOfPoints([{ longitude: -117.75, latitude: 33.65 }])!;

        expect(bounds[0]).toBeCloseTo(-117.75 - POINT_VIEW_MARGIN_DEGREES, 9);
        expect(bounds[1]).toBeCloseTo(33.65 - POINT_VIEW_MARGIN_DEGREES, 9);
        expect(bounds[2]).toBeCloseTo(-117.75 + POINT_VIEW_MARGIN_DEGREES, 9);
        expect(bounds[3]).toBeCloseTo(33.65 + POINT_VIEW_MARGIN_DEGREES, 9);
    });

    it("boxes several points, leaving out any without a position", () => {
        const bounds = boundsOfPoints(
            [
                { longitude: -117.8, latitude: 33.6 },
                { longitude: -117.7, latitude: 33.7 },
                { longitude: NaN, latitude: 33.9 },
                { longitude: null as unknown as number, latitude: null as unknown as number },
            ],
            0
        );

        expect(bounds).toEqual([-117.8, 33.6, -117.7, 33.7]);
    });

    it("has no box for no points", () => {
        expect(boundsOfPoints([])).toBe(null);
        expect(boundsOfPoints([{ longitude: undefined as unknown as number, latitude: 33.6 }])).toBe(null);
    });

    it("compares boxes by their numbers, not by being the same array", () => {
        expect(isSameMapBounds([-117.8, 33.6, -117.7, 33.7], [-117.8, 33.6, -117.7, 33.7])).toBe(true);
        expect(isSameMapBounds([-117.8, 33.6, -117.7, 33.7], [-117.8, 33.6, -117.7, 33.8])).toBe(false);
        expect(isSameMapBounds(null, null)).toBe(true);
        expect(isSameMapBounds(null, [-117.8, 33.6, -117.7, 33.7])).toBe(false);
    });

    it("boxes GeoJSON of any kind, and has no box for GeoJSON with no coordinates", () => {
        const square: GeoJSON.Polygon = {
            type: "Polygon",
            coordinates: [
                [
                    [-117.8, 33.6],
                    [-117.7, 33.6],
                    [-117.7, 33.7],
                    [-117.8, 33.7],
                    [-117.8, 33.6],
                ],
            ],
        };
        const point: GeoJSON.Feature = { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [-117.6, 33.5] } };

        expect(boundsOfGeoJSON(square)).toEqual([-117.8, 33.6, -117.7, 33.7]);
        expect(boundsOfGeoJSON({ type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: square }, point] })).toEqual([-117.8, 33.5, -117.6, 33.7]);
        expect(boundsOfGeoJSON({ type: "FeatureCollection", features: [] })).toBe(null);
        expect(boundsOfGeoJSON({ type: "Feature", properties: {}, geometry: null } as unknown as GeoJSON.Feature)).toBe(null);
        expect(boundsOfGeoJSON(null)).toBe(null);
    });

    it("reads the API's bounding box whichever way round its sides are named", () => {
        expect(boundsOfBoundingBox({ Left: -117.8, Bottom: 33.6, Right: -117.7, Top: 33.7 })).toEqual([-117.8, 33.6, -117.7, 33.7]);
        expect(boundsOfBoundingBox({ Left: -117.7, Bottom: 33.6, Right: -117.8, Top: 33.7 }), "Left holding the larger longitude").toEqual([-117.8, 33.6, -117.7, 33.7]);
    });

    it("gives a bounding box that is one point some room, and reads nothing from one with a side missing", () => {
        const bounds = boundsOfBoundingBox({ Left: -117.75, Bottom: 33.65, Right: -117.75, Top: 33.65 })!;

        expect(bounds[0]).toBeLessThan(bounds[2]);
        expect(bounds[1]).toBeLessThan(bounds[3]);
        expect(boundsOfBoundingBox({ Left: -117.8, Bottom: 33.6, Right: -117.7 })).toBe(null);
        expect(boundsOfBoundingBox(null)).toBe(null);
    });
});
