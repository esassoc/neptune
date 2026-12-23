import { describe, expect, it } from "vitest";
import { delineationShapes, treatmentBMPPins } from "src/app/pages/planning-module/planning-map/planning-map-shapes";

describe("treatmentBMPPins", () => {
    it("makes a point for each BMP, carrying what a pin says about it", () => {
        const pins = treatmentBMPPins([{ TreatmentBMPID: 7, TreatmentBMPName: "Basin A", TreatmentBMPTypeName: "Bioretention", ProjectID: 3, Longitude: -117.8, Latitude: 33.7 }]);

        expect(pins.features).toHaveLength(1);
        expect(pins.features[0].geometry).toEqual({ type: "Point", coordinates: [-117.8, 33.7] });
        expect(pins.features[0].properties).toEqual({ TreatmentBMPID: 7, TreatmentBMPName: "Basin A", TreatmentBMPTypeName: "Bioretention", ProjectID: 3 });
    });

    it("leaves out a BMP with no position", () => {
        const pins = treatmentBMPPins([
            { TreatmentBMPID: 1, Longitude: null, Latitude: 33.7 },
            { TreatmentBMPID: 2, Longitude: -117.8 },
            { TreatmentBMPID: 3, Longitude: -117.8, Latitude: 33.7 },
        ]);

        expect(pins.features.map((feature) => feature.properties?.["TreatmentBMPID"])).toEqual([3]);
    });
});

describe("delineationShapes", () => {
    const square: GeoJSON.Polygon = {
        type: "Polygon",
        coordinates: [
            [
                [0, 0],
                [1, 0],
                [1, 1],
                [0, 0],
            ],
        ],
    };

    it("reads a delineation stored as a feature and gives it its BMP's id", () => {
        const shapes = delineationShapes([{ TreatmentBMPID: 9, Geometry: JSON.stringify({ type: "Feature", geometry: square, properties: { DelineationID: 4 } }) }]);

        expect(shapes.features).toHaveLength(1);
        expect(shapes.features[0].geometry).toEqual(square);
        expect(shapes.features[0].properties).toEqual({ DelineationID: 4, TreatmentBMPID: 9 });
    });

    it("reads a delineation stored as a bare geometry", () => {
        const shapes = delineationShapes([{ TreatmentBMPID: 9, Geometry: JSON.stringify(square) }]);

        expect(shapes.features[0].geometry).toEqual(square);
        expect(shapes.features[0].properties).toEqual({ TreatmentBMPID: 9 });
    });

    it("leaves out a delineation with no shape or one that can't be read", () => {
        const shapes = delineationShapes([{ TreatmentBMPID: 1, Geometry: null }, { TreatmentBMPID: 2, Geometry: "not json" }, { TreatmentBMPID: 3, Geometry: JSON.stringify(square) }]);

        expect(shapes.features.map((feature) => feature.properties?.["TreatmentBMPID"])).toEqual([3]);
    });
});
