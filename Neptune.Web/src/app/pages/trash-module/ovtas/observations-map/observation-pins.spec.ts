import { describe, expect, it } from "vitest";

import { isLocatedObservation, OBSERVATION_ID_PROPERTY, observationPinLabel, observationPins } from "src/app/pages/trash-module/ovtas/observations-map/observation-pins";
import { OnlandVisualTrashAssessmentObservationWithPhotoDto } from "src/app/shared/generated/model/onland-visual-trash-assessment-observation-with-photo-dto";

function observation(id: number, latitude?: number, longitude?: number, note?: string): OnlandVisualTrashAssessmentObservationWithPhotoDto {
    return { OnlandVisualTrashAssessmentObservationID: id, Latitude: latitude, Longitude: longitude, Note: note } as OnlandVisualTrashAssessmentObservationWithPhotoDto;
}

describe("observation pins", () => {
    it("makes a point for each observation, longitude first, carrying its id", () => {
        const pins = observationPins([observation(7, 33.6, -117.8)]);

        expect(pins.features.length).toBe(1);
        expect(pins.features[0].geometry.coordinates).toEqual([-117.8, 33.6]);
        expect(pins.features[0].properties).toEqual({ [OBSERVATION_ID_PROPERTY]: 7 });
    });

    it("leaves out an observation recorded with no position, which the API stores at 0, 0", () => {
        const observations = [observation(1), observation(2, 33.6, undefined), observation(4, 0, 0), observation(3, 33.7, -117.7)];
        const pins = observationPins(observations);

        expect(pins.features.map((feature) => feature.properties?.[OBSERVATION_ID_PROPERTY])).toEqual([3]);
        // The same test decides where the map opens, so 0, 0 can't stretch the view either.
        expect(observations.map(isLocatedObservation)).toEqual([false, false, false, true]);
        expect(observationPins(null).features).toEqual([]);
    });

    it("labels a pin with its place in the list and the start of its note", () => {
        const observations = [observation(5, 33.6, -117.8, "Litter by the bus stop"), observation(9, 33.6, -117.8), observation(11, 33.6, -117.8, "x".repeat(80))];

        expect(observationPinLabel(observations, 5)).toBe("Observation 1: Litter by the bus stop");
        expect(observationPinLabel(observations, "9")).toBe("Observation 2");
        expect(observationPinLabel(observations, 11)).toBe(`Observation 3: ${"x".repeat(57)}...`);
        expect(observationPinLabel(observations, 404)).toBe("Observation");
    });
});
