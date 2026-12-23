import { describe, expect, it } from "vitest";
import { findObservation, landUseBlockIsInJurisdiction, observationsExcept, toggledID } from "src/app/pages/trash-module/ovta-workflow/ovta-workflow-map-rules";

describe("landUseBlockIsInJurisdiction", () => {
    it("lets in a block of the jurisdiction, whether the id came as a number or as text", () => {
        expect(landUseBlockIsInJurisdiction({ StormwaterJurisdictionID: 3 }, 3)).toBe(true);
        expect(landUseBlockIsInJurisdiction({ StormwaterJurisdictionID: "3" }, 3)).toBe(true);
    });

    it("turns away another jurisdiction's block, and a block that names none", () => {
        expect(landUseBlockIsInJurisdiction({ StormwaterJurisdictionID: 4 }, 3)).toBe(false);
        expect(landUseBlockIsInJurisdiction({}, 3)).toBe(false);
        expect(landUseBlockIsInJurisdiction({ StormwaterJurisdictionID: null }, 3)).toBe(false);
        expect(landUseBlockIsInJurisdiction({ StormwaterJurisdictionID: "" }, 0)).toBe(false);
        expect(landUseBlockIsInJurisdiction(null, 3)).toBe(false);
    });

    it("turns every block away while the jurisdiction isn't known", () => {
        expect(landUseBlockIsInJurisdiction({ StormwaterJurisdictionID: 3 }, null)).toBe(false);
        expect(landUseBlockIsInJurisdiction({ StormwaterJurisdictionID: 3 }, undefined)).toBe(false);
    });
});

describe("observationsExcept", () => {
    const observations = [{ OnlandVisualTrashAssessmentObservationID: 1 }, { OnlandVisualTrashAssessmentObservationID: -1 }, { OnlandVisualTrashAssessmentObservationID: 2 }];

    it("leaves out the one being moved, also one not saved yet (a negative id)", () => {
        expect(observationsExcept(observations, -1).map((x) => x.OnlandVisualTrashAssessmentObservationID)).toEqual([1, 2]);
    });

    it("keeps them all when none is being moved", () => {
        expect(observationsExcept(observations, null)).toEqual(observations);
        expect(observationsExcept(observations, null)).not.toBe(observations);
    });
});

describe("findObservation", () => {
    const observations = [{ OnlandVisualTrashAssessmentObservationID: 1, Latitude: 33 }, { OnlandVisualTrashAssessmentObservationID: 2, Latitude: 34 }];

    it("finds an observation by id", () => {
        expect(findObservation(observations, 2)?.Latitude).toBe(34);
    });

    it("gives null for an id that isn't there, and for none", () => {
        expect(findObservation(observations, 9)).toBeNull();
        expect(findObservation(observations, null)).toBeNull();
    });
});

describe("toggledID", () => {
    it("adds an id that wasn't chosen and takes out one that was, leaving the list it was given alone", () => {
        const ids = [5, 6];

        expect(toggledID(ids, 7)).toEqual([5, 6, 7]);
        expect(toggledID(ids, 5)).toEqual([6]);
        expect(ids).toEqual([5, 6]);
    });
});
