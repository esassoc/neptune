import { describe, expect, it } from "vitest";

import { buildWqmpMapView } from "src/app/pages/wqmps/wqmp-detail/wqmp-map-view";
import { POINT_VIEW_MARGIN_DEGREES } from "src/app/shared/components/map/map-bounds";
import { WaterQualityManagementPlanDto } from "src/app/shared/generated/model/water-quality-management-plan-dto";

function wqmp(values: Partial<WaterQualityManagementPlanDto>): WaterQualityManagementPlanDto {
    return values as WaterQualityManagementPlanDto;
}

describe("WQMP map view", () => {
    const basin = { TreatmentBMPID: 1, TreatmentBMPName: "Basin", TreatmentBMPTypeName: "Bioretention", Longitude: -117.75, Latitude: 33.65 };
    const swale = { TreatmentBMPID: 2, TreatmentBMPName: "Swale", TreatmentBMPTypeName: null, Longitude: -117.74, Latitude: 33.66 };
    const unlocated = { TreatmentBMPID: 3, TreatmentBMPName: "Not yet placed", TreatmentBMPTypeName: "Other", Longitude: null, Latitude: null };

    it("opens on the WQMP's boundary when it has one, wherever its BMPs are", () => {
        const view = buildWqmpMapView(wqmp({ WaterQualityManagementPlanBoundaryBBox: "-117.8,33.6,-117.7,33.7", TreatmentBMPs: [{ ...basin, Longitude: -118 }] }));

        expect(view.bounds).toEqual([-117.8, 33.6, -117.7, 33.7]);
        expect(view.hasBoundary).toBe(true);
    });

    it("opens on the BMPs when the WQMP has no boundary", () => {
        const view = buildWqmpMapView(wqmp({ WaterQualityManagementPlanBoundaryBBox: null, TreatmentBMPs: [basin, swale, unlocated] }));

        expect(view.hasBoundary).toBe(false);
        expect(view.bounds![0]).toBeCloseTo(-117.75 - POINT_VIEW_MARGIN_DEGREES, 9);
        expect(view.bounds![1]).toBeCloseTo(33.65 - POINT_VIEW_MARGIN_DEGREES, 9);
        expect(view.bounds![2]).toBeCloseTo(-117.74 + POINT_VIEW_MARGIN_DEGREES, 9);
        expect(view.bounds![3]).toBeCloseTo(33.66 + POINT_VIEW_MARGIN_DEGREES, 9);
    });

    it("has nowhere of its own to open with no boundary and no located BMP", () => {
        expect(buildWqmpMapView(wqmp({})).bounds).toBe(null);
        expect(buildWqmpMapView(wqmp({ TreatmentBMPs: [unlocated] })).bounds).toBe(null);
        expect(buildWqmpMapView(wqmp({ TreatmentBMPs: [unlocated] })).treatmentBMPs).toBe(null);
    });

    it("pins each BMP that has a location, with what its popup shows", () => {
        const view = buildWqmpMapView(wqmp({ TreatmentBMPs: [basin, swale, unlocated] }));

        expect(view.treatmentBMPs!.features.map((feature) => feature.geometry.coordinates)).toEqual([
            [-117.75, 33.65],
            [-117.74, 33.66],
        ]);
        expect(view.treatmentBMPs!.features[0].properties).toEqual({ TreatmentBMPID: 1, TreatmentBMPName: "Basin", TreatmentBMPTypeName: "Bioretention" });
        expect(view.treatmentBMPs!.features[1].properties).toEqual({ TreatmentBMPID: 2, TreatmentBMPName: "Swale", TreatmentBMPTypeName: "" });
    });

    it("lists every BMP for the delineations, whether or not it has a location", () => {
        expect(buildWqmpMapView(wqmp({ TreatmentBMPs: [basin, swale, unlocated] })).treatmentBMPIDs).toEqual([1, 2, 3]);
        expect(buildWqmpMapView(wqmp({})).treatmentBMPIDs).toEqual([]);
    });
});
