import { describe, expect, it } from "vitest";
import { SNAP_PIXELS, snapLineOf, snapLinesOfFeatures, snapLinesOfGeometry, snapPosition, SnapView } from "src/app/shared/components/map/map-draw-snapping";

/** A flat map where one degree is 100 pixels and north is up. */
const view: SnapView = {
    project: (longitude, latitude) => ({ x: longitude * 100, y: -latitude * 100 }),
    // Taken from zero so the equator comes back as 0 and not -0.
    unproject: (x, y) => ({ lng: x / 100, lat: (0 - y) / 100 }),
};

function pointerAt(longitude: number, latitude: number): { x: number; y: number } {
    return view.project(longitude, latitude);
}

/** A square ring from (0, 0) to (10, 10), closed. */
const square: GeoJSON.Polygon = {
    type: "Polygon",
    coordinates: [
        [
            [0, 0],
            [10, 0],
            [10, 10],
            [0, 10],
            [0, 0],
        ],
    ],
};
const squareLines = snapLinesOfGeometry(square);

describe("snapLineOf", () => {
    it("keeps the box the corners lie in", () => {
        expect(
            snapLineOf([
                [3, 8],
                [-2, 4],
                [5, 6],
            ])
        ).toMatchObject({ west: -2, east: 5, south: 4, north: 8 });
    });

    it("is nothing for no corners, and leaves out a corner that isn't a number", () => {
        expect(snapLineOf([])).toBeNull();
        expect(
            snapLineOf([
                [NaN, 1],
                [2, 3],
            ])?.coordinates
        ).toEqual([[2, 3]]);
    });
});

describe("snapLinesOfGeometry", () => {
    it("takes a polygon's holes as well as its outline", () => {
        const withHole: GeoJSON.Polygon = {
            type: "Polygon",
            coordinates: [
                square.coordinates[0],
                [
                    [2, 2],
                    [4, 2],
                    [4, 4],
                    [2, 2],
                ],
            ],
        };
        expect(snapLinesOfGeometry(withHole)).toHaveLength(2);
    });

    it("takes every part of a multipolygon, lines, points and what a collection holds", () => {
        const multi: GeoJSON.MultiPolygon = { type: "MultiPolygon", coordinates: [square.coordinates, square.coordinates] };
        const line: GeoJSON.LineString = {
            type: "LineString",
            coordinates: [
                [0, 0],
                [1, 1],
            ],
        };
        const point: GeoJSON.Point = { type: "Point", coordinates: [5, 5] };
        expect(snapLinesOfGeometry(multi)).toHaveLength(2);
        expect(snapLinesOfGeometry(line)).toHaveLength(1);
        expect(snapLinesOfGeometry(point)[0].coordinates).toEqual([[5, 5]]);
        expect(snapLinesOfGeometry({ type: "GeometryCollection", geometries: [multi, line, point] })).toHaveLength(4);
    });

    it("is nothing for no shape", () => {
        expect(snapLinesOfGeometry(null)).toEqual([]);
        expect(snapLinesOfFeatures(null)).toEqual([]);
    });

    it("reads a feature collection, skipping a feature with no shape", () => {
        const collection: GeoJSON.FeatureCollection = {
            type: "FeatureCollection",
            features: [
                { type: "Feature", geometry: square, properties: {} },
                { type: "Feature", geometry: null as unknown as GeoJSON.Geometry, properties: {} },
            ],
        };
        expect(snapLinesOfFeatures(collection)).toHaveLength(1);
    });
});

describe("snapPosition", () => {
    it("snaps to a corner within reach", () => {
        // 0.1 degrees is 10 pixels: inside the 20 pixel reach.
        expect(snapPosition(pointerAt(10.1, 10.1), squareLines, view)).toEqual([10, 10]);
    });

    it("snaps to the nearest spot on an edge when no corner is within reach", () => {
        // Half way along the bottom edge, 10 pixels below it.
        expect(snapPosition(pointerAt(5, -0.1), squareLines, view)).toEqual([5, 0]);
    });

    it("prefers a corner to an edge that is nearer", () => {
        // 15 pixels along the bottom edge from the corner and 2 pixels off the edge: the edge is nearer, the corner still wins.
        expect(snapPosition(pointerAt(0.15, 0.02), squareLines, view)).toEqual([0, 0]);
    });

    it("takes the nearest of several corners", () => {
        const points = snapLinesOfGeometry({
            type: "MultiPoint",
            coordinates: [
                [1, 1],
                [1.1, 1],
            ],
        });
        expect(snapPosition(pointerAt(1.08, 1), points, view)).toEqual([1.1, 1]);
    });

    it("leaves the point alone when nothing is within reach", () => {
        // 30 pixels outside the square, and well inside it.
        expect(snapPosition(pointerAt(10.3, 5), squareLines, view)).toBeUndefined();
        expect(snapPosition(pointerAt(5, 5), squareLines, view)).toBeUndefined();
        expect(snapPosition(pointerAt(5, 5), [], view)).toBeUndefined();
    });

    it("reaches exactly as far as it is told", () => {
        expect(SNAP_PIXELS).toBe(20);
        expect(snapPosition(pointerAt(10.2, 5), squareLines, view)).toEqual([10, 5]);
        expect(snapPosition(pointerAt(10.21, 5), squareLines, view)).toBeUndefined();
        expect(snapPosition(pointerAt(10.21, 5), squareLines, { ...view, pixels: 25 })).toEqual([10, 5]);
    });

    it("snaps to the last edge of a ring, back to its first corner", () => {
        // The left edge runs from (0, 10) back to (0, 0).
        expect(snapPosition(pointerAt(-0.1, 5), squareLines, view)).toEqual([0, 5]);
    });

    it("rounds what it answers to the places asked for", () => {
        const sloped = snapLinesOfGeometry({
            type: "LineString",
            coordinates: [
                [0, 0],
                [3, 1],
            ],
        });
        const snapped = snapPosition(pointerAt(1, 0.4), sloped, { ...view, precision: 3 });
        expect(snapped).toBeDefined();
        expect(snapped![0]).toBe(Number(snapped![0].toFixed(3)));
        expect(snapped![1]).toBe(Number(snapped![1].toFixed(3)));
        // Still on the line, to those places.
        expect(snapped![0] / 3).toBeCloseTo(snapped![1], 2);
    });

    it("puts a spot on an edge where the map draws the edge, not half way in latitude", () => {
        // A map as the web draws one: evenly spaced in longitude, stretched in latitude towards the poles.
        const toRadians = Math.PI / 180;
        const mercator: SnapView = {
            project: (longitude, latitude) => ({ x: longitude * 10, y: (-10 * Math.log(Math.tan(Math.PI / 4 + (latitude * toRadians) / 2))) / toRadians }),
            unproject: (x, y) => ({ lng: x / 10, lat: (2 * Math.atan(Math.exp((-y / 10) * toRadians))) / toRadians - 90 }),
        };
        const edge = snapLinesOfGeometry({
            type: "LineString",
            coordinates: [
                [0, 0],
                [10, 60],
            ],
        });
        const from = mercator.project(0, 0);
        const to = mercator.project(10, 60);
        const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };

        const snapped = snapPosition(middle, edge, mercator)!;
        const drawnAt = mercator.project(snapped[0], snapped[1]);
        expect(drawnAt.x).toBeCloseTo(middle.x, 6);
        expect(drawnAt.y).toBeCloseTo(middle.y, 6);
        // Half way in latitude would be 30 degrees, well off the line as drawn.
        expect(snapped[0]).toBeCloseTo(5, 6);
        expect(snapped[1]).toBeGreaterThan(34);
    });

    it("rounds a corner that has more places than the drawing tool takes", () => {
        const point = snapLinesOfGeometry({ type: "Point", coordinates: [1.23456789012, 2.98765432109] });
        expect(snapPosition(pointerAt(1.2346, 2.9877), point, { ...view, precision: 9 })).toEqual([1.23456789, 2.987654321]);
    });

    describe("with pins", () => {
        // A pin 25 pixels wide and 41 tall, standing on its point.
        const pinView: SnapView = { ...view, pointPicture: { width: 25, height: 41 } };
        const pinAt5 = snapLinesOfGeometry({ type: "Point", coordinates: [5, 5] });

        it("takes a pointer on the head of a pin to the pin's point, though the point is out of reach", () => {
            // 35 pixels above the point: on the picture, and further off than the 20 pixel reach.
            expect(snapPosition(pointerAt(5, 5.35), pinAt5, pinView)).toEqual([5, 5]);
            expect(snapPosition(pointerAt(5, 5.35), pinAt5, view)).toBeUndefined();
        });

        it("stops at the edges of the picture", () => {
            // Above the top of the picture, beside it at head height, and under the point beyond the reach.
            expect(snapPosition(pointerAt(5, 5.42), pinAt5, pinView)).toBeUndefined();
            expect(snapPosition(pointerAt(5.14, 5.35), pinAt5, pinView)).toBeUndefined();
            expect(snapPosition(pointerAt(5, 4.79), pinAt5, pinView)).toBeUndefined();
            // Under the point within the reach still snaps, as it does to any corner.
            expect(snapPosition(pointerAt(5, 4.85), pinAt5, pinView)).toEqual([5, 5]);
        });

        it("takes the pin whose point is nearer where two pictures overlap", () => {
            const pins = snapLinesOfGeometry({
                type: "MultiPoint",
                coordinates: [
                    [5, 5],
                    [5.05, 5.1],
                ],
            });
            // On both pictures, 30 pixels above the first point and 20 above the second.
            expect(snapPosition(pointerAt(5.03, 5.3), pins, pinView)).toEqual([5.05, 5.1]);
        });

        it("prefers a corner within reach to a pin's picture, and a pin's picture to an edge", () => {
            // The square's corner at (10, 10) is 10 pixels from the pointer; the pin's point is 30 pixels under it.
            const pinNearCorner = snapLinesOfGeometry({ type: "Point", coordinates: [10.1, 9.8] });
            expect(snapPosition(pointerAt(10.1, 10.1), [...squareLines, ...pinNearCorner], pinView)).toEqual([10, 10]);
            // The bottom edge is 5 pixels from the pointer; the pin stands 30 pixels under it.
            const pinUnderEdge = snapLinesOfGeometry({ type: "Point", coordinates: [5, -0.25] });
            expect(snapPosition(pointerAt(5, 0.05), [...squareLines, ...pinUnderEdge], pinView)).toEqual([5, -0.25]);
        });

        it("takes the nearer of a pin's point and an outline's corner when both are within reach", () => {
            // The pin stands 15 pixels to the right of the square's corner at (10, 10).
            const pinBesideCorner = snapLinesOfGeometry({ type: "Point", coordinates: [10.15, 10] });
            const lines = [...squareLines, ...pinBesideCorner];
            // 3 pixels from the pin and 12 from the corner, then the other way round.
            expect(snapPosition(pointerAt(10.12, 10), lines, pinView)).toEqual([10.15, 10]);
            expect(snapPosition(pointerAt(10.03, 10), lines, pinView)).toEqual([10, 10]);
        });

        it("treats only a lone point as a pin, not the corners of a line or an outline", () => {
            // 35 pixels straight above the square's corner at (0, 10), and more than 20 from its edges.
            expect(snapPosition(pointerAt(0, 10.35), squareLines, pinView)).toBeUndefined();
        });
    });

    it("drops a third number on a corner", () => {
        const point = snapLinesOfGeometry({ type: "Point", coordinates: [1, 2, 300] });
        expect(snapPosition(pointerAt(1, 2), point, view)).toEqual([1, 2]);
    });
});
