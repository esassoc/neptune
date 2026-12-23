import { describe, expect, it } from "vitest";
import { delineationFieldsFor, delineationMapPins, smallestShape, withBMPChanged } from "src/app/pages/delineation/delineation-map/delineation-map-shapes";

function square(size: number, properties: Record<string, unknown>): GeoJSON.Feature {
    return {
        type: "Feature",
        geometry: {
            type: "Polygon",
            coordinates: [
                [
                    [0, 0],
                    [size, 0],
                    [size, size],
                    [0, size],
                    [0, 0],
                ],
            ],
        },
        properties,
    };
}

describe("delineationMapPins", () => {
    it("makes a point for each BMP that has a position", () => {
        const pins = delineationMapPins([
            { TreatmentBMPID: 1, TreatmentBMPName: "Basin A", TreatmentBMPTypeName: "Bioretention", Latitude: 33.7, Longitude: -117.8 },
            { TreatmentBMPID: 2, Latitude: 0, Longitude: 0 },
            { TreatmentBMPID: 3 },
        ]);

        expect(pins.features).toHaveLength(1);
        expect(pins.features[0].geometry.coordinates).toEqual([-117.8, 33.7]);
        expect(pins.features[0].properties).toEqual({ TreatmentBMPID: 1, TreatmentBMPName: "Basin A", TreatmentBMPTypeName: "Bioretention" });
    });
});

describe("delineationFieldsFor", () => {
    it("copies the delineation's id, type and status", () => {
        expect(delineationFieldsFor({ DelineationID: 5, DelineationTypeID: 2, IsVerified: true })).toEqual({ HasDelineation: true, DelineationID: 5, DelineationTypeID: 2, IsVerified: true });
    });

    it("clears them when there is no delineation", () => {
        expect(delineationFieldsFor(null)).toEqual({ HasDelineation: false, DelineationID: null, DelineationTypeID: null, IsVerified: null });
    });
});

describe("withBMPChanged", () => {
    it("replaces the one BMP with a changed copy and leaves the rest as they were", () => {
        const first = { TreatmentBMPID: 1, Latitude: 1, Longitude: 1 };
        const second = { TreatmentBMPID: 2, Latitude: 2, Longitude: 2 };

        const changed = withBMPChanged([first, second], 2, { Latitude: 9 });

        expect(changed[0]).toBe(first);
        expect(changed[1]).toEqual({ TreatmentBMPID: 2, Latitude: 9, Longitude: 2 });
        expect(second.Latitude).toBe(2);
    });
});

describe("smallestShape", () => {
    it("takes the smallest of the shapes under a click", () => {
        const large = square(1, { DelineationID: 1 });
        const small = square(0.1, { DelineationID: 2 });

        expect(smallestShape([large, small])).toBe(small);
        expect(smallestShape([small, large])).toBe(small);
    });

    it("puts a shape with no outline last", () => {
        const empty = { type: "Feature", geometry: null, properties: {} } as unknown as GeoJSON.Feature;
        const real = square(1, {});

        expect(smallestShape([empty, real])).toBe(real);
    });

    it("is null when there are none", () => {
        expect(smallestShape([])).toBeNull();
    });
});
