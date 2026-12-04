import { Component, OnInit } from "@angular/core";
import { escapeHtml } from "src/app/shared/helpers/html-escape";
import { Router, RouterLink } from "@angular/router";
import { Input } from "@angular/core";
import { AuthenticationService } from "src/app/services/authentication.service";
import { ProjectService } from "src/app/shared/generated/api/project.service";
import { DelineationUpsertDto } from "src/app/shared/generated/model/delineation-upsert-dto";
import { ProjectDto, ProjectDocumentDto } from "src/app/shared/generated/model/models";
import { ProjectNetworkSolveHistorySimpleDto } from "src/app/shared/generated/model/project-network-solve-history-simple-dto";
import { TreatmentBMPUpsertDto } from "src/app/shared/generated/model/treatment-bmp-upsert-dto";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
import { AlertService } from "src/app/shared/services/alert.service";
import { ConfirmService } from "src/app/shared/services/confirm/confirm.service";
import { GrantScoresComponent } from "src/app/pages/planning-module/projects/grant-scores/grant-scores.component";
import { AttachmentsDisplayComponent } from "src/app/pages/planning-module/projects/attachments-display/attachments-display.component";
import { ProjectModelResultsComponent } from "src/app/pages/planning-module/projects/project-model-results/project-model-results.component";
import { ProjectMapComponent } from "src/app/pages/planning-module/projects/project-map/project-map.component";
import { FieldDefinitionComponent } from "src/app/shared/components/field-definition/field-definition.component";
import { DatePipe, AsyncPipe } from "@angular/common";
import { Observable, combineLatest, map, switchMap } from "rxjs";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";

@Component({
    selector: "project-detail",
    templateUrl: "./project-detail.component.html",
    styleUrls: ["./project-detail.component.scss"],
    imports: [
        RouterLink,
        FieldDefinitionComponent,
        ProjectMapComponent,
        ProjectModelResultsComponent,
        AttachmentsDisplayComponent,
        GrantScoresComponent,
        DatePipe,
        AsyncPipe,
        PageHeaderComponent,
        AlertDisplayComponent,
    ],
})
export class ProjectDetailComponent implements OnInit {
    @Input() projectID!: number;
    public currentProject$: Observable<ProjectDto>;
    public treatmentBMPs$: Observable<Array<TreatmentBMPUpsertDto>>;
    public delineations$: Observable<Array<DelineationUpsertDto>>;
    public projectNetworkSolveHistories$: Observable<Array<ProjectNetworkSolveHistorySimpleDto>>;
    public attachments$: Observable<Array<ProjectDocumentDto>>;
    public isReadOnly: boolean;
    public isCopyingProject = false;
    public modeledResultsData$: Observable<ModeledResultsDto>;
    constructor(
        private authenticationService: AuthenticationService,
        private projectService: ProjectService,
        private router: Router,
        private confirmService: ConfirmService,
        private alertService: AlertService
    ) {}

    ngOnInit(): void {
        this.currentProject$ = this.projectService.getProject(this.projectID);

        this.modeledResultsData$ = this.currentProject$.pipe(
            switchMap((project) => {
                return combineLatest({
                    treatmentBMPs$: this.projectService.listTreatmentBMPsAsUpsertDtosByProjectIDProject(project.ProjectID),
                    delineations$: this.projectService.listDelineationsByProjectIDProject(project.ProjectID),
                    projectNetworkSolveHistories$: this.projectService.listProjectNetworkSolveHistoriesForProjectProject(project.ProjectID),
                });
            }),
            map((value) => {
                return {
                    treatmentBMPs: value.treatmentBMPs$,
                    delineations: value.delineations$,
                    projectNetworkSolveHistories: value.projectNetworkSolveHistories$,
                };
            })
        );

        this.attachments$ = this.currentProject$.pipe(
            switchMap((project) => {
                return this.projectService.listAttachmentsByProjectIDProject(project.ProjectID);
            })
        );

        this.authenticationService.getCurrentUser().subscribe((currentUser) => {
            this.isReadOnly = this.authenticationService.isUserUnassigned(currentUser);
        });
    }

    getWorkflowLink(project: ProjectDto) {
        return `/planning/projects/edit/${project.ProjectID}` + (project.ShareOCTAM2Tier2Scores ? "/review-and-share" : "");
    }

    makeProjectCopy(project: ProjectDto) {
        const modalContents = `<p>Are you sure you want to copy project <b>${escapeHtml(project.ProjectName ?? "")}</b>?
      The new copy will be assigned the same name with the addition of <em>- Copy</em> and the current time and date. 
      You can change the name in the project editing workflow afterwards.</p>
      <p>Note: Model results and attachments will not be copied.</p>`;
        this.confirmService
            .confirm({ buttonClassYes: "btn-primary", buttonTextYes: "Copy", buttonTextNo: "Cancel", title: "Copy Project", message: modalContents })
            .then((confirmed) => {
                if (confirmed) {
                    this.isCopyingProject = true;
                    this.projectService.createProjectCopyProject(project.ProjectID).subscribe(
                        (newProjectID) => {
                            this.router.navigateByUrl(`/planning/projects/${newProjectID}`).then(() => {
                                this.alertService.pushAlert(new Alert("Project successfully copied.", AlertContext.Success));
                            });
                        },
                        (error) => {
                            this.isCopyingProject = false;
                        }
                    );
                }
            });
    }
}

export interface ModeledResultsDto {
    treatmentBMPs: Array<TreatmentBMPUpsertDto>;
    delineations: Array<DelineationUpsertDto>;
    projectNetworkSolveHistories: Array<ProjectNetworkSolveHistorySimpleDto>;
}
