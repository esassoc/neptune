import { describe, expect, it } from "vitest";

import { projectDelineationFeatures, projectTreatmentBMPPins, splitDelineationsBySelection } from "src/app/pages/planning-module/projects/project-map/project-map-view";
import { DelineationUpsertDto } from "src/app/shared/generated/model/delineation-upsert-dto";
import { TreatmentBMPDisplayDto } from "src/app/shared/generated/model/treatment-bmp-display-dto";

const SQUARE: GeoJSON.Polygon = {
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

function delineation(treatmentBMPID: number, geometry: string | null): DelineationUpsertDto {
    return { TreatmentBMPID: treatmentBMPID, Geometry: geometry } as DelineationUpsertDto;
}

describe("project map view", () => {
    it("reads a delineation sent as a feature or as a bare geometry, and ties it to its BMP", () => {
        const asFeature = JSON.stringify({ type: "Feature", geometry: SQUARE, properties: { TreatmentBMPID: 999, Other: "x" } });
        const features = projectDelineationFeatures([delineation(1, asFeature), delineation(2, JSON.stringify(SQUARE))]);

        expect(features.map((feature) => feature.geometry)).toEqual([SQUARE, SQUARE]);
        // The id comes from the record, not from whatever the stored feature says.
        expect(features.map((feature) => feature.properties)).toEqual([{ TreatmentBMPID: 1 }, { TreatmentBMPID: 2 }]);
    });

    it("leaves out a delineation with no shape or one that can't be read", () => {
        const features = projectDelineationFeatures([delineation(1, null), delineation(2, ""), delineation(3, "not json"), delineation(4, '{"type":"Nonsense"}'), delineation(5, JSON.stringify(SQUARE))]);

        expect(features.map((feature) => feature.properties?.["TreatmentBMPID"])).toEqual([5]);
        expect(projectDelineationFeatures(null)).toEqual([]);
    });

    it("separates the selected BMP's delineation from the rest", () => {
        const features = projectDelineationFeatures([delineation(1, JSON.stringify(SQUARE)), delineation(2, JSON.stringify(SQUARE))]);

        const picked = splitDelineationsBySelection(features, 2);
        expect(picked.selected?.features.map((feature) => feature.properties?.["TreatmentBMPID"])).toEqual([2]);
        expect(picked.others.features.map((feature) => feature.properties?.["TreatmentBMPID"])).toEqual([1]);

        const none = splitDelineationsBySelection(features, null);
        expect(none.selected).toBeNull();
        expect(none.others.features.length).toBe(2);

        // A selected BMP with no delineation has nothing to highlight.
        expect(splitDelineationsBySelection(features, 7).selected).toBeNull();
    });

    it("pins each BMP that has a location", () => {
        const bmps = [
            { TreatmentBMPID: 1, TreatmentBMPName: "Basin", TreatmentBMPTypeName: "Bioretention", Latitude: 33.65, Longitude: -117.75 },
            { TreatmentBMPID: 2, TreatmentBMPName: "Unplaced", Latitude: 0, Longitude: 0 },
            { TreatmentBMPID: 3, TreatmentBMPName: "No position" },
        ] as TreatmentBMPDisplayDto[];

        const pins = projectTreatmentBMPPins(bmps);
        expect(pins.features.length).toBe(1);
        expect(pins.features[0].geometry.coordinates).toEqual([-117.75, 33.65]);
        expect(pins.features[0].properties).toEqual({ TreatmentBMPID: 1, TreatmentBMPName: "Basin", TreatmentBMPTypeName: "Bioretention" });
        expect(projectTreatmentBMPPins(undefined).features).toEqual([]);
    });
});
