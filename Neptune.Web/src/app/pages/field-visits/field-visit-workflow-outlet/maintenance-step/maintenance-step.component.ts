import { Component, OnInit } from "@angular/core";
import { Router } from "@angular/router";
import { AsyncPipe } from "@angular/common";
import { Observable } from "rxjs";

import { FieldVisitWorkflowDto } from "src/app/shared/generated/model/field-visit-workflow-dto";
import { MaintenanceRecordService } from "src/app/shared/generated/api/maintenance-record.service";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";

import { FieldVisitWorkflowService } from "../../services/field-visit-workflow.service";
import { AlertService } from "src/app/shared/services/alert.service";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";

@Component({
    selector: "field-visit-maintenance-step",
    standalone: true,
    imports: [AsyncPipe, PageHeaderComponent],
    templateUrl: "./maintenance-step.component.html",
    styleUrl: "./maintenance-step.component.scss",
})
export class FieldVisitMaintenanceStepComponent implements OnInit {
    public workflow$: Observable<FieldVisitWorkflowDto | null>;

    constructor(
        private workflowService: FieldVisitWorkflowService,
        private maintenanceRecordService: MaintenanceRecordService,
        private alertService: AlertService,
        private router: Router
    ) {}

    ngOnInit(): void {
        this.workflow$ = this.workflowService.workflow$;
        this.workflowService.clearStepAlerts();
    }

    beginMaintenance(workflow: FieldVisitWorkflowDto): void {
        this.maintenanceRecordService.createForFieldVisitMaintenanceRecord(workflow.FieldVisitID).subscribe(() => {
            this.alertService.pushAlert(new Alert("Maintenance Record started.", AlertContext.Success));
            this.workflowService.refresh().subscribe(() => {
                this.router.navigate(["/field-visits", workflow.FieldVisitID, "maintenance", "edit"]);
            });
        });
    }

    editMaintenance(workflow: FieldVisitWorkflowDto): void {
        this.router.navigate(["/field-visits", workflow.FieldVisitID, "maintenance", "edit"]);
    }

    // NPT-1146: null when the visit has no Post-Maintenance Assessment, so Maintenance is its last part.
    skipTarget(workflow: FieldVisitWorkflowDto) {
        return this.workflowService.skipTarget(workflow, "maintenance");
    }

    skip(workflow: FieldVisitWorkflowDto): void {
        this.workflowService.goToStep(workflow.FieldVisitID, this.workflowService.nextStep(workflow, "maintenance"));
    }

    wrapUpVisit(workflow: FieldVisitWorkflowDto): void {
        this.workflowService.wrapUpVisit(workflow.FieldVisitID);
    }
}
