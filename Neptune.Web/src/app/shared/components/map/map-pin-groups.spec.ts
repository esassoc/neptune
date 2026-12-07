import { describe, expect, it } from "vitest";

import {
    coverageOfPoints,
    findPinByID,
    groupPinsByPosition,
    isSameCluster,
    PIN_INDEX_PROPERTY,
    pinGroupHoldsID,
    pinGroupID,
    withPinIndex,
} from "src/app/shared/components/map/map-pin-groups";

function point(name: string, longitude: number, latitude: number): GeoJSON.Feature {
    return { type: "Feature", geometry: { type: "Point", coordinates: [longitude, latitude] }, properties: { Name: name } };
}

const DATA: GeoJSON.FeatureCollection = {
    type: "FeatureCollection",
    features: [point("A", -117.8, 33.6), point("B", -117.7, 33.7), point("C", -117.8, 33.6), point("D", -117.6, 33.8)],
};

describe("map pin groups", () => {
    it("numbers each point by its place in the list, without changing the page's data", () => {
        const indexed = withPinIndex(DATA);

        expect(indexed.features.map((feature) => feature.properties?.[PIN_INDEX_PROPERTY])).toEqual([0, 1, 2, 3]);
        expect(indexed.features[1].properties?.["Name"]).toBe("B");
        expect(DATA.features[0].properties).toEqual({ Name: "A" });
    });

    it("gives each position one pin, holding every point there", () => {
        const groups = groupPinsByPosition(DATA, [0, 1, 2]);

        expect(groups.map((group) => group.features.map((feature) => feature.properties?.["Name"]))).toEqual([["A", "C"], ["B"]]);
        expect(groups[0].coordinates).toEqual([-117.8, 33.6]);
    });

    it("counts a point once when the map hands it back for two tiles, and skips a place that isn't in the list", () => {
        const groups = groupPinsByPosition(DATA, [1, 1, 99]);

        expect(groups.length).toBe(1);
        expect(groups[0].features.length).toBe(1);
    });

    it("knows a cluster by its count and place, not by an id the map reuses for a new list of points", () => {
        const shown = { pointCount: 12, coordinates: [-117.8, 33.6] as const };
        const tolerance = 0.00001;

        expect(isSameCluster(shown, { pointCount: 12, coordinates: [-117.800004, 33.600003] }, tolerance)).toBe(true);
        expect(isSameCluster(shown, { pointCount: 9, coordinates: [-117.8, 33.6] }, tolerance)).toBe(false);
        expect(isSameCluster(shown, { pointCount: 12, coordinates: [-117.7, 33.6] }, tolerance)).toBe(false);
        expect(isSameCluster(shown, { pointCount: 12, coordinates: [-117.8, 33.7] }, tolerance)).toBe(false);
    });

    it("keys a group by the points in it, so a pin is kept only while it shows the same points", () => {
        const both = groupPinsByPosition(DATA, [2, 0])[0].key;

        expect(groupPinsByPosition(DATA, [0, 2])[0].key).toBe(both);
        expect(groupPinsByPosition(DATA, [0])[0].key).not.toBe(both);
    });

    it("finds a record's point by its id, whether the id is a number or text", () => {
        const data: GeoJSON.FeatureCollection = {
            type: "FeatureCollection",
            features: [
                { type: "Feature", geometry: { type: "Point", coordinates: [-117.8, 33.6] }, properties: { ID: 7 } },
                { type: "Feature", geometry: { type: "Point", coordinates: [-117.7, 33.7] }, properties: { ID: 12 } },
            ],
        };

        expect(findPinByID(data, "ID", 12)?.geometry.coordinates).toEqual([-117.7, 33.7]);
        expect(findPinByID(data, "ID", "7")?.geometry.coordinates).toEqual([-117.8, 33.6]);
        expect(findPinByID(data, "ID", 99)).toBeNull();
        expect(findPinByID(data, "ID", null)).toBeNull();
        expect(findPinByID(data, null, 12)).toBeNull();
        expect(findPinByID(null, "ID", 12)).toBeNull();
    });

    it("says which pin holds a record, and which record a click on a pin picks", () => {
        const data: GeoJSON.FeatureCollection = {
            type: "FeatureCollection",
            features: [
                { type: "Feature", geometry: { type: "Point", coordinates: [-117.8, 33.6] }, properties: { Name: "no id" } },
                { type: "Feature", geometry: { type: "Point", coordinates: [-117.8, 33.6] }, properties: { ID: 7 } },
                { type: "Feature", geometry: { type: "Point", coordinates: [-117.8, 33.6] }, properties: { ID: 12 } },
            ],
        };
        const group = groupPinsByPosition(data, [0, 1, 2])[0];

        expect(pinGroupHoldsID(group, "ID", 12)).toBe(true);
        expect(pinGroupHoldsID(group, "ID", "7")).toBe(true);
        expect(pinGroupHoldsID(group, "ID", 99)).toBe(false);
        expect(pinGroupHoldsID(group, "ID", null)).toBe(false);
        // The first point with an id, not the first point.
        expect(pinGroupID(group, "ID")).toBe(7);
        expect(pinGroupID(group, null)).toBeNull();
        expect(pinGroupID(group, "Missing")).toBeNull();
    });

    it("outlines the ground a cluster's points cover, leaving out the points inside", () => {
        const corners = [
            [0, 0],
            [4, 0],
            [4, 3],
            [0, 3],
        ];
        // Two points inside, one on an edge, and one corner given twice.
        const coverage = coverageOfPoints([...corners, [2, 1], [1, 2], [2, 0], [4, 3]]);

        expect(coverage?.type).toBe("Polygon");
        const ring = (coverage as GeoJSON.Polygon).coordinates[0];
        expect(ring[0]).toEqual(ring[ring.length - 1]);
        expect(ring.length).toBe(5);
        expect(new Set(ring.map((place) => place.join("|")))).toEqual(new Set(corners.map((place) => place.join("|"))));
        // Anticlockwise, as GeoJSON wants an outer ring: twice its area, signed, is above zero.
        const twiceArea = ring.slice(0, -1).reduce((sum, place, index) => sum + place[0] * ring[index + 1][1] - ring[index + 1][0] * place[1], 0);
        expect(twiceArea).toBe(24);
    });

    it("gives points in one line that line, and one place nothing", () => {
        expect(
            coverageOfPoints([
                [1, 1],
                [3, 3],
                [2, 2],
            ])
        ).toEqual({
            type: "LineString",
            coordinates: [
                [1, 1],
                [3, 3],
            ],
        });
        expect(
            coverageOfPoints([
                [5, 5],
                [5, 5],
            ])
        ).toBeNull();
        expect(coverageOfPoints([])).toBeNull();
    });
});
