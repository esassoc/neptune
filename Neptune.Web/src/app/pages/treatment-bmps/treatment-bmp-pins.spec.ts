import { describe, expect, it } from "vitest";

import { treatmentBMPPins } from "src/app/pages/treatment-bmps/treatment-bmp-pins";
import { TreatmentBMPGridDto } from "src/app/shared/generated/model/treatment-bmp-grid-dto";

function bmp(id: number, latitude: number | null | undefined, longitude: number | null | undefined): TreatmentBMPGridDto {
    return { TreatmentBMPID: id, TreatmentBMPName: `BMP ${id}`, TreatmentBMPTypeName: "Bioretention", Latitude: latitude, Longitude: longitude } as TreatmentBMPGridDto;
}

describe("treatment BMP pins", () => {
    it("makes a point for each BMP, longitude first, with what its pin and popup show", () => {
        const pins = treatmentBMPPins([bmp(7, 33.6, -117.8)]);

        expect(pins.features.length).toBe(1);
        expect(pins.features[0].geometry.coordinates).toEqual([-117.8, 33.6]);
        expect(pins.features[0].properties).toEqual({ TreatmentBMPID: 7, TreatmentBMPName: "BMP 7", TreatmentBMPTypeName: "Bioretention" });
    });

    it("leaves out a BMP with no position", () => {
        const pins = treatmentBMPPins([bmp(1, null, -117.8), bmp(2, 33.6, undefined), bmp(3, 0, 0), bmp(5, 0, -117.8), bmp(4, 33.7, -117.7)]);

        expect(pins.features.map((feature) => feature.properties?.["TreatmentBMPID"])).toEqual([4]);
    });

    it("gives an empty list for no BMPs", () => {
        expect(treatmentBMPPins([]).features).toEqual([]);
    });
});
