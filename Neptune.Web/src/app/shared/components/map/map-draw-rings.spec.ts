import { describe, expect, it } from "vitest";
import { DrawRing, geometryOfRings, isInsideRing, ringArea, ringsOfGeometry, ringUnderClick } from "src/app/shared/components/map/map-draw-rings";

function square(west: number, south: number, size: number): GeoJSON.Position[] {
    return [
        [west, south],
        [west + size, south],
        [west + size, south + size],
        [west, south + size],
        [west, south],
    ];
}

const outline = square(0, 0, 10);
const hole = square(2, 2, 2);
const secondHole = square(6, 6, 2);
const otherOutline = square(20, 0, 5);

describe("ringArea", () => {
    it("is the same whichever way round the ring runs", () => {
        expect(ringArea(outline)).toBe(100);
        expect(ringArea([...outline].reverse())).toBe(100);
    });

    it("is nothing for a ring with no width", () => {
        expect(
            ringArea([
                [0, 0],
                [5, 5],
                [2, 2],
                [0, 0],
            ])
        ).toBe(0);
    });
});

describe("isInsideRing", () => {
    it("tells a point inside the ring from one outside it", () => {
        expect(isInsideRing([3, 3], hole)).toBe(true);
        expect(isInsideRing([5, 5], hole)).toBe(false);
        expect(isInsideRing([5, 5], outline)).toBe(true);
        expect(isInsideRing([11, 5], outline)).toBe(false);
    });
});

describe("ringUnderClick", () => {
    const rings = [{ coordinates: outline }, { coordinates: hole }, { coordinates: secondHole }, { coordinates: otherOutline }];
    const never = () => false;

    it("takes the hole when the click is in a hole, though the outline holds the click too", () => {
        expect(ringUnderClick(rings, [3, 3], never)).toBe(rings[1]);
        expect(ringUnderClick(rings, [7, 7], never)).toBe(rings[2]);
    });

    it("takes the outline when the click is in the outline and in no hole", () => {
        expect(ringUnderClick(rings, [5, 5], never)).toBe(rings[0]);
        expect(ringUnderClick(rings, [22, 2], never)).toBe(rings[3]);
    });

    it("takes a ring with no width when the click is beside it", () => {
        const sliver = {
            coordinates: [
                [4, 4],
                [6, 6],
                [5, 5],
                [4, 4],
            ],
        };

        expect(ringUnderClick([rings[0], sliver], [5, 5.01], (ring) => ring === sliver)).toBe(sliver);
        expect(ringUnderClick([rings[0], sliver], [5, 8], never)).toBe(rings[0]);
    });

    it("is null when the click is in none of them", () => {
        expect(ringUnderClick(rings, [50, 50], never)).toBeNull();
    });
});

describe("ringsOfGeometry", () => {
    it("gives a plain polygon's one outline", () => {
        expect(ringsOfGeometry({ type: "Polygon", coordinates: [outline] })).toEqual([{ part: 0, ring: 0, coordinates: outline }]);
    });

    it("gives a polygon's holes after its outline", () => {
        expect(ringsOfGeometry({ type: "Polygon", coordinates: [outline, hole, secondHole] })).toEqual([
            { part: 0, ring: 0, coordinates: outline },
            { part: 0, ring: 1, coordinates: hole },
            { part: 0, ring: 2, coordinates: secondHole },
        ]);
    });

    it("numbers each part of a multi-part shape", () => {
        const rings = ringsOfGeometry({ type: "MultiPolygon", coordinates: [[outline, hole], [otherOutline]] });

        expect(rings.map((ring) => [ring.part, ring.ring])).toEqual([
            [0, 0],
            [0, 1],
            [1, 0],
        ]);
    });
});

describe("geometryOfRings", () => {
    it("puts back exactly the shape that was taken apart", () => {
        const shapes: (GeoJSON.Polygon | GeoJSON.MultiPolygon)[] = [
            { type: "Polygon", coordinates: [outline] },
            { type: "Polygon", coordinates: [outline, hole, secondHole] },
            { type: "MultiPolygon", coordinates: [[outline, hole], [otherOutline]] },
        ];

        for (const shape of shapes) {
            expect(geometryOfRings(ringsOfGeometry(shape))).toEqual(shape);
        }
    });

    it("keeps a hole with its own outline whatever order the rings come back in", () => {
        const rings: DrawRing[] = [
            { part: 1, ring: 0, coordinates: otherOutline },
            { part: 0, ring: 2, coordinates: secondHole },
            { part: 0, ring: 0, coordinates: outline },
            { part: 0, ring: 1, coordinates: hole },
        ];

        expect(geometryOfRings(rings)).toEqual({ type: "MultiPolygon", coordinates: [[otherOutline], [outline, hole, secondHole]] });
    });

    it("makes a polygon drawn since the shape was loaded a part of its own", () => {
        const rings: DrawRing[] = [
            { part: 0, ring: 0, coordinates: outline },
            { part: 0, ring: 1, coordinates: hole },
            { part: null, ring: 0, coordinates: otherOutline },
        ];

        expect(geometryOfRings(rings)).toEqual({ type: "MultiPolygon", coordinates: [[outline, hole], [otherOutline]] });
    });

    it("leaves out a hole whose outline is gone", () => {
        const rings: DrawRing[] = [
            { part: 0, ring: 1, coordinates: hole },
            { part: 1, ring: 0, coordinates: otherOutline },
        ];

        expect(geometryOfRings(rings)).toEqual({ type: "Polygon", coordinates: [otherOutline] });
    });

    it("is null when there is no outline", () => {
        expect(geometryOfRings([])).toBeNull();
        expect(geometryOfRings([{ part: 0, ring: 1, coordinates: hole }])).toBeNull();
    });
});
