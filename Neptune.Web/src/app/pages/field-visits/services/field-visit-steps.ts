import { FieldVisitStyleEnum } from "src/app/shared/generated/enum/field-visit-style-enum";
import { FieldVisitWorkflowDto } from "src/app/shared/generated/model/field-visit-workflow-dto";

// NPT-1146: the workflow steps, named by their route segment under /field-visits/:id.
export type FieldVisitStep = "inventory" | "assessment" | "maintenance" | "post-maintenance-assessment" | "summary";

export const FieldVisitStepLabels: Record<FieldVisitStep, string> = {
    "inventory": "Inventory",
    "assessment": "Assessment",
    "maintenance": "Maintenance",
    "post-maintenance-assessment": "Post-Maintenance Assessment",
    "summary": "Visit Summary",
};

type FieldVisitStyleAndParts = Pick<FieldVisitWorkflowDto, "FieldVisitStyleID" | "IncludesAssessment" | "IncludesMaintenance" | "IncludesPostMaintenanceAssessment">;

/**
 * The steps a visit shows, in order. A visit's style and parts are chosen when it is started and
 * never change, so this is fixed for the life of the visit.
 *
 * A BMP type-specific visit always has Inventory and Visit Summary, plus the parts it was started
 * with. The Simple steps are built in follow-on stories; until then a Simple visit has only Visit Summary.
 */
export function includedSteps(visit: FieldVisitStyleAndParts): FieldVisitStep[] {
    if (visit.FieldVisitStyleID === FieldVisitStyleEnum.Simple) {
        return ["summary"];
    }
    const steps: FieldVisitStep[] = ["inventory"];
    if (visit.IncludesAssessment) steps.push("assessment");
    if (visit.IncludesMaintenance) steps.push("maintenance");
    if (visit.IncludesPostMaintenanceAssessment) steps.push("post-maintenance-assessment");
    steps.push("summary");
    return steps;
}

export function isStepIncluded(visit: FieldVisitStyleAndParts, step: FieldVisitStep): boolean {
    return includedSteps(visit).includes(step);
}

/** The step that follows `current` for this visit. Visit Summary is last, and follows itself. */
export function nextStep(visit: FieldVisitStyleAndParts, current: FieldVisitStep): FieldVisitStep {
    const steps = includedSteps(visit);
    const index = steps.indexOf(current);
    return index >= 0 && index < steps.length - 1 ? steps[index + 1] : "summary";
}
