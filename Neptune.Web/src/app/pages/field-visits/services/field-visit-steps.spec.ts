import { describe, expect, it } from "vitest";

import { includedSteps, isStepIncluded, nextStep } from "src/app/pages/field-visits/services/field-visit-steps";
import { FieldVisitStyleEnum } from "src/app/shared/generated/enum/field-visit-style-enum";

function visit(style: FieldVisitStyleEnum, parts: { assessment?: boolean; maintenance?: boolean; postMaintenance?: boolean } = {}) {
    return {
        FieldVisitStyleID: style,
        IncludesAssessment: parts.assessment ?? false,
        IncludesMaintenance: parts.maintenance ?? false,
        IncludesPostMaintenanceAssessment: parts.postMaintenance ?? false,
    };
}

const typeSpecific = (parts = {}) => visit(FieldVisitStyleEnum.BMPTypeSpecific, parts);

describe("includedSteps", () => {
    it("shows every step for a BMP type-specific visit with all parts", () => {
        expect(includedSteps(typeSpecific({ assessment: true, maintenance: true, postMaintenance: true }))).toEqual([
            "inventory",
            "assessment",
            "maintenance",
            "post-maintenance-assessment",
            "summary",
        ]);
    });

    it("keeps Inventory and Visit Summary when no part is checked", () => {
        expect(includedSteps(typeSpecific())).toEqual(["inventory", "summary"]);
    });

    it("shows only the checked part between Inventory and Visit Summary", () => {
        expect(includedSteps(typeSpecific({ assessment: true }))).toEqual(["inventory", "assessment", "summary"]);
        expect(includedSteps(typeSpecific({ maintenance: true }))).toEqual(["inventory", "maintenance", "summary"]);
        expect(includedSteps(typeSpecific({ postMaintenance: true }))).toEqual(["inventory", "post-maintenance-assessment", "summary"]);
    });

    it("shows only Visit Summary for a Simple visit, whatever its parts", () => {
        expect(includedSteps(visit(FieldVisitStyleEnum.Simple, { assessment: true, maintenance: true, postMaintenance: true }))).toEqual(["summary"]);
    });

    it("shows a step the visit was started without once its record exists", () => {
        expect(includedSteps({ ...typeSpecific({ maintenance: true }), InitialAssessmentID: 7 })).toEqual(["inventory", "assessment", "maintenance", "summary"]);
        expect(includedSteps({ ...typeSpecific(), MaintenanceRecordID: 7, PostMaintenanceAssessmentID: 8 })).toEqual([
            "inventory",
            "maintenance",
            "post-maintenance-assessment",
            "summary",
        ]);
    });

    it("shows a Simple visit's existing records, still without Inventory", () => {
        expect(includedSteps({ ...visit(FieldVisitStyleEnum.Simple, { maintenance: true }), InitialAssessmentID: 7 })).toEqual(["assessment", "summary"]);
    });

    it("treats a missing record id as no record", () => {
        expect(includedSteps({ ...typeSpecific(), InitialAssessmentID: null, MaintenanceRecordID: undefined })).toEqual(["inventory", "summary"]);
    });
});

describe("isStepIncluded", () => {
    it("follows the parts the visit was started with", () => {
        const maintenanceOnly = typeSpecific({ maintenance: true });
        expect(isStepIncluded(maintenanceOnly, "maintenance")).toBe(true);
        expect(isStepIncluded(maintenanceOnly, "assessment")).toBe(false);
        expect(isStepIncluded(maintenanceOnly, "post-maintenance-assessment")).toBe(false);
    });

    it("hides Inventory for a Simple visit", () => {
        expect(isStepIncluded(visit(FieldVisitStyleEnum.Simple, { assessment: true }), "inventory")).toBe(false);
    });
});

describe("nextStep", () => {
    it("walks the steps in order when every part is included", () => {
        const all = typeSpecific({ assessment: true, maintenance: true, postMaintenance: true });
        expect(nextStep(all, "inventory")).toBe("assessment");
        expect(nextStep(all, "assessment")).toBe("maintenance");
        expect(nextStep(all, "maintenance")).toBe("post-maintenance-assessment");
        expect(nextStep(all, "post-maintenance-assessment")).toBe("summary");
    });

    it("skips over the parts the visit doesn't include", () => {
        expect(nextStep(typeSpecific({ maintenance: true }), "inventory")).toBe("maintenance");
        expect(nextStep(typeSpecific({ maintenance: true }), "maintenance")).toBe("summary");
        expect(nextStep(typeSpecific({ assessment: true, postMaintenance: true }), "assessment")).toBe("post-maintenance-assessment");
        expect(nextStep(typeSpecific(), "inventory")).toBe("summary");
    });

    it("ends at Visit Summary", () => {
        expect(nextStep(typeSpecific({ assessment: true }), "summary")).toBe("summary");
    });
});
