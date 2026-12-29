import { Component, OnInit } from "@angular/core";
import { Router } from "@angular/router";
import { AsyncPipe, DatePipe, DecimalPipe } from "@angular/common";
import { Observable } from "rxjs";

import { FieldVisitWorkflowDto } from "src/app/shared/generated/model/field-visit-workflow-dto";
import { FieldVisitStyleEnum } from "src/app/shared/generated/enum/field-visit-style-enum";
import { FieldVisitService } from "src/app/shared/generated/api/field-visit.service";
import { TreatmentBMPAssessmentService } from "src/app/shared/generated/api/treatment-bmp-assessment.service";
import { MaintenanceRecordService } from "src/app/shared/generated/api/maintenance-record.service";

import { FieldVisitWorkflowService } from "../../services/field-visit-workflow.service";
import { FieldVisitStep } from "../../services/field-visit-steps";
import { AlertService } from "src/app/shared/services/alert.service";
import { ConfirmService } from "src/app/shared/services/confirm/confirm.service";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
import { AuthenticationService } from "src/app/services/authentication.service";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";

@Component({
    selector: "field-visit-visit-summary-step",
    standalone: true,
    imports: [AsyncPipe, DatePipe, DecimalPipe, PageHeaderComponent],
    templateUrl: "./visit-summary-step.component.html",
    styleUrl: "./visit-summary-step.component.scss",
})
export class FieldVisitVisitSummaryStepComponent implements OnInit {
    public workflow$: Observable<FieldVisitWorkflowDto | null>;
    public canManage = false;

    constructor(
        private workflowService: FieldVisitWorkflowService,
        private fieldVisitService: FieldVisitService,
        private assessmentService: TreatmentBMPAssessmentService,
        private maintenanceRecordService: MaintenanceRecordService,
        private alertService: AlertService,
        private confirmService: ConfirmService,
        private authenticationService: AuthenticationService,
        private router: Router
    ) {}

    ngOnInit(): void {
        this.workflow$ = this.workflowService.workflow$;
        this.workflowService.clearStepAlerts();
        this.canManage = this.authenticationService.doesCurrentUserHaveJurisdictionManagePermission();
    }

    // NPT-984: the delete buttons on each Visit Summary card need to disappear once the visit
    // is wrapped up (Editor walking through a finished visit shouldn't be able to nuke records,
    // and the Manager review surface shouldn't expose destructive actions either). Centralizing
    // the check here so the template can `@if (isEditable(workflow))` each delete button.
    public isEditable(workflow: FieldVisitWorkflowDto): boolean {
        return !this.workflowService.isReadOnly(workflow);
    }

    public isStepIncluded(workflow: FieldVisitWorkflowDto, step: FieldVisitStep): boolean {
        return this.workflowService.isStepIncluded(workflow, step);
    }

    // NPT-1146: the parts chosen when the visit was started. They apply to both visit styles.
    public includedParts(workflow: FieldVisitWorkflowDto): string {
        const parts = [
            workflow.IncludesAssessment ? "Assessment" : null,
            workflow.IncludesMaintenance ? "Maintenance" : null,
            workflow.IncludesPostMaintenanceAssessment ? "Post-Maintenance Assessment" : null,
        ].filter((x) => x != null);
        return parts.length > 0 ? parts.join(", ") : "Inventory only";
    }

    public canWrapUpHere(workflow: FieldVisitWorkflowDto): boolean {
        return workflow.FieldVisitStyleID === FieldVisitStyleEnum.Simple && this.isEditable(workflow);
    }

    wrapUpVisit(workflow: FieldVisitWorkflowDto): void {
        this.workflowService.wrapUpVisit(workflow.FieldVisitID);
    }

    verify(workflow: FieldVisitWorkflowDto): void {
        this.workflowService.clearStepAlerts();
        this.fieldVisitService.verifyFieldVisit(workflow.FieldVisitID).subscribe(() => {
            // After verifying, leave the workflow and land on the read-only detail page instead of staying
            // on a verified-but-still-in-workflow step (which only offered Mark Provisional / Return to Edit
            // and felt broken). Mirrors FieldVisitWorkflowService.wrapUpVisit. Push the success alert after
            // navigation so it survives this component's destruction.
            this.router.navigate(["/field-visits", workflow.FieldVisitID, "view"]).then(() => {
                this.alertService.pushAlert(new Alert("Field Visit verified.", AlertContext.Success));
            });
        });
    }

    markProvisional(workflow: FieldVisitWorkflowDto): void {
        this.workflowService.clearStepAlerts();
        this.fieldVisitService.markProvisionalFieldVisit(workflow.FieldVisitID).subscribe(() => {
            this.alertService.pushAlert(new Alert("Field Visit marked Provisional.", AlertContext.Success));
            this.workflowService.refresh().subscribe();
        });
    }

    returnToEdit(workflow: FieldVisitWorkflowDto): void {
        this.workflowService.clearStepAlerts();
        this.fieldVisitService.returnToEditFieldVisit(workflow.FieldVisitID).subscribe(() => {
            this.alertService.pushAlert(new Alert("Field Visit returned to edit.", AlertContext.Success));
            this.workflowService.refresh().subscribe();
        });
    }

    deleteAssessment(workflow: FieldVisitWorkflowDto, kind: "Initial" | "Post-Maintenance"): void {
        const assessmentID = kind === "Initial" ? workflow.InitialAssessmentID : workflow.PostMaintenanceAssessmentID;
        if (!assessmentID) return;
        this.confirmService
            .confirm({
                title: `Delete ${kind} Assessment`,
                message: `Are you sure you want to delete the ${kind} Assessment for this Field Visit? This will remove all entered observations and photos.`,
                buttonClassYes: "btn btn-danger",
                buttonTextYes: "Delete",
                buttonTextNo: "Cancel",
            })
            .then((confirmed) => {
                if (!confirmed) return;
                this.workflowService.clearStepAlerts();
                this.assessmentService.deleteTreatmentBMPAssessment(assessmentID).subscribe(() => {
                    this.alertService.pushAlert(new Alert(`${kind} Assessment deleted.`, AlertContext.Success));
                    this.workflowService.refresh().subscribe();
                });
            });
    }

    deleteMaintenanceRecord(workflow: FieldVisitWorkflowDto): void {
        const recordID = workflow.MaintenanceRecordID;
        if (!recordID) return;
        this.confirmService
            .confirm({
                title: "Delete Maintenance Record",
                message: "Are you sure you want to delete the Maintenance Record for this Field Visit? This will remove all entered observations.",
                buttonClassYes: "btn btn-danger",
                buttonTextYes: "Delete",
                buttonTextNo: "Cancel",
            })
            .then((confirmed) => {
                if (!confirmed) return;
                this.workflowService.clearStepAlerts();
                this.maintenanceRecordService.deleteMaintenanceRecord(recordID).subscribe(() => {
                    this.alertService.pushAlert(new Alert("Maintenance Record deleted.", AlertContext.Success));
                    this.workflowService.refresh().subscribe();
                });
            });
    }
}
