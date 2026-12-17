import { describe, expect, it } from "vitest";

import { inJurisdiction, pickTrashGeneratingUnit, trashResultLayer, treatmentBMPPinColor, TRASH_RESULT_TYPES } from "src/app/pages/trash-module/trash-home/trash-home-map";
import { getMapLayerStyle } from "src/app/shared/components/map/map-layer-styles";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

function unit(id: number, sortOrder: number | null, score: string, isPriorityLandUse: number): GeoJSON.Feature {
    return {
        type: "Feature",
        geometry: { type: "Point", coordinates: [0, 0] },
        properties: { TrashGeneratingUnitID: id, TrashCaptureStatusSortOrder: sortOrder, AssessmentScore: score, IsPriorityLandUse: isPriorityLandUse },
    };
}

describe("trash home map", () => {
    it("draws a layer and style that exist for every result type but the plain overlay", () => {
        for (const resultType of TRASH_RESULT_TYPES) {
            const layer = trashResultLayer(resultType, "MostRecent");
            if (resultType === "No Metric, Map Overlay") {
                expect(layer).toBeNull();
            } else {
                expect(getMapLayerStyle(layer!.layerKey, layer!.styleVariant), resultType).not.toBeNull();
            }
        }
    });

    it("colours the OVTA areas by the score that was asked for", () => {
        expect(trashResultLayer("OVTA-Based Results", "MostRecent")).toEqual({ layerKey: MapLayerKey.OnlandVisualTrashAssessmentAreas, styleVariant: "ovtaScore" });
        expect(trashResultLayer("OVTA-Based Results", "Baseline")!.styleVariant).toBe("ovtaBaselineScore");
        expect(trashResultLayer("OVTA-Based Results", "Progress")!.styleVariant).toBe("ovtaProgressScore");
        // The score choice changes nothing for the unit layers.
        expect(trashResultLayer("Area-Based Results", "Progress")).toEqual({ layerKey: MapLayerKey.TrashGeneratingUnits, styleVariant: "areaBased" });
    });

    it("picks, of overlapping units, the one with the most capture, then the best score, then priority land use", () => {
        const idOf = (features: GeoJSON.Feature[]) => pickTrashGeneratingUnit(features)?.properties?.["TrashGeneratingUnitID"];

        expect(idOf([unit(1, 3, "A", 1), unit(2, 1, "NotProvided", 0)])).toBe(2);
        expect(idOf([unit(1, 2, "B", 1), unit(2, 2, "A", 0)])).toBe(2);
        expect(idOf([unit(1, 2, "NotProvided", 1), unit(2, 2, "C", 1)])).toBe(2);
        expect(idOf([unit(1, 2, "A", 0), unit(2, 2, "A", 1)])).toBe(2);
        // A unit with no sort order counts as having no capture.
        expect(idOf([unit(1, null, "A", 1), unit(2, 4, "A", 1)])).toBe(2);
        expect(idOf([unit(7, 4, "NotProvided", 0)])).toBe(7);
    });

    it("picks nothing when the click landed on no unit", () => {
        expect(pickTrashGeneratingUnit([])).toBeNull();
        expect(pickTrashGeneratingUnit(null)).toBeNull();
    });

    it("keeps, of the features under a click, those of the selected jurisdiction", () => {
        const inside = { ...unit(1, 1, "A", 1), properties: { TrashGeneratingUnitID: 1, StormwaterJurisdictionID: 5 } };
        const outside = { ...unit(2, 1, "A", 1), properties: { TrashGeneratingUnitID: 2, StormwaterJurisdictionID: 6 } };
        const asText = { ...unit(3, 1, "A", 1), properties: { TrashGeneratingUnitID: 3, StormwaterJurisdictionID: "5" } };

        expect(inJurisdiction([inside, outside, asText], 5)).toEqual([inside, asText]);
        expect(inJurisdiction([outside], 5)).toEqual([]);
        expect(inJurisdiction([unit(4, 1, "A", 1)], 5)).toEqual([]);
        expect(inJurisdiction([inside], null)).toEqual([]);
        expect(inJurisdiction(null, 5)).toEqual([]);
    });

    it("colours a BMP pin by its trash capture status", () => {
        expect(treatmentBMPPinColor({ TrashCaptureStatusTypeID: 1 })).toBe("red");
        expect(treatmentBMPPinColor({ TrashCaptureStatusTypeID: 2 })).toBe("blue");
        expect(treatmentBMPPinColor({ TrashCaptureStatusTypeID: 3 })).toBe("black");
        expect(treatmentBMPPinColor({ TrashCaptureStatusTypeID: 4 })).toBe("gray");
        expect(treatmentBMPPinColor({ TrashCaptureStatusTypeID: "2" })).toBe("blue");
        expect(treatmentBMPPinColor({})).toBe("orange");
    });
});
