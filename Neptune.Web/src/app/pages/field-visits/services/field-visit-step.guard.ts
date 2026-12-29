import { inject } from "@angular/core";
import { ActivatedRouteSnapshot, CanActivateChildFn, Router } from "@angular/router";
import { catchError, map, of } from "rxjs";

import { FieldVisitStep, FieldVisitStepLabels, includedSteps } from "src/app/pages/field-visits/services/field-visit-steps";
import { FieldVisitWorkflowService } from "src/app/pages/field-visits/services/field-visit-workflow.service";

/**
 * NPT-1146: keeps a field visit to the steps it was started with. Runs for every child of
 * /field-visits/:fieldVisitID; the step is the first segment of the child's path (inventory/photos
 * is part of the Inventory step). A step the visit doesn't include redirects to its first step, which
 * is also how a Simple visit lands on Visit Summary instead of Inventory.
 */
export const fieldVisitStepGuard: CanActivateChildFn = (childRoute: ActivatedRouteSnapshot) => {
    const router = inject(Router);
    const workflowService = inject(FieldVisitWorkflowService);

    const step = childRoute.routeConfig?.path?.split("/")[0] as FieldVisitStep;
    // Matches routeParams.fieldVisitID in app.routes.ts, which can't be imported here without a cycle.
    const fieldVisitID = Number(childRoute.parent?.paramMap.get("fieldVisitID"));
    if (!(step in FieldVisitStepLabels) || !Number.isFinite(fieldVisitID)) {
        return true;
    }

    const current = workflowService.getCurrent();
    const workflow$ = current?.FieldVisitID === fieldVisitID ? of(current) : workflowService.load(fieldVisitID);
    return workflow$.pipe(
        map((workflow) => {
            const steps = includedSteps(workflow);
            return steps.includes(step) ? true : router.createUrlTree(["/field-visits", fieldVisitID, steps[0]]);
        }),
        // A visit that can't be loaded is the outlet's to report, as it does today.
        catchError(() => of(true))
    );
};
