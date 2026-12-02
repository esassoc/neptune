import { ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, OnInit, inject, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { AsyncPipe, DatePipe } from "@angular/common";
import { ColDef } from "ag-grid-community";
import { BehaviorSubject, EMPTY, Observable, catchError, shareReplay, switchMap } from "rxjs";
import { ActivatedRoute, Router } from "@angular/router";

import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { NeptuneGridComponent } from "src/app/shared/components/neptune-grid/neptune-grid.component";
import { BtnGroupRadioInputComponent, IBtnGroupRadioInputOption } from "src/app/shared/components/inputs/btn-group-radio-input/btn-group-radio-input.component";
import { LoadingDirective } from "src/app/shared/directives/loading.directive";
import { NeptunePageTypeEnum } from "src/app/shared/generated/enum/neptune-page-type-enum";

import { UtilityFunctionsService } from "src/app/services/utility-functions.service";
import { ConfirmService } from "src/app/shared/services/confirm/confirm.service";
import { AlertService } from "src/app/shared/services/alert.service";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";

import { DelineationService } from "src/app/shared/generated/api/delineation.service";
import { DelineationReconciliationReportContextDto } from "src/app/shared/generated/model/delineation-reconciliation-report-context-dto";
import { DelineationReconciliationDiscrepancyGridDto } from "src/app/shared/generated/model/delineation-reconciliation-discrepancy-grid-dto";
import { DelineationReconciliationOverlapGridDto } from "src/app/shared/generated/model/delineation-reconciliation-overlap-grid-dto";
import { WaterQualityManagementPlanService } from "src/app/shared/generated/api/water-quality-management-plan.service";
import { WaterQualityManagementPlanBoundaryOverlapGridDto } from "src/app/shared/generated/model/water-quality-management-plan-boundary-overlap-grid-dto";

type ActiveTab = "discrepancies" | "bmp-overlaps" | "wqmp-overlaps";

@Component({
    selector: "delineation-reconciliation-report",
    standalone: true,
    templateUrl: "./delineation-reconciliation-report.component.html",
    styleUrl: "./delineation-reconciliation-report.component.scss",
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [AsyncPipe, DatePipe, PageHeaderComponent, AlertDisplayComponent, NeptuneGridComponent, BtnGroupRadioInputComponent, LoadingDirective],
})
export class DelineationReconciliationReportComponent implements OnInit {
    public customRichTextTypeID = NeptunePageTypeEnum.DelineationReconciliationReport;
    public context$: Observable<DelineationReconciliationReportContextDto>;
    public discrepancies$: Observable<DelineationReconciliationDiscrepancyGridDto[]>;
    public overlaps$: Observable<DelineationReconciliationOverlapGridDto[]>;
    // NPT-1155: pairs of WQMP boundaries that cover the same ground, for the jurisdiction to reconcile
    public wqmpOverlaps$: Observable<WaterQualityManagementPlanBoundaryOverlapGridDto[]>;

    public discrepancyColumnDefs: ColDef[] = [];
    public overlapColumnDefs: ColDef[] = [];
    public wqmpOverlapColumnDefs: ColDef[] = [];

    // the tab is kept in a `?tab=` query param so a refresh, the back button and a shared link keep the view
    public activeTab = signal<ActiveTab>("discrepancies");
    public tabOptions: IBtnGroupRadioInputOption[] = [
        { label: "Treatment BMPs with Discrepancies with the most recent Regional Subbasin Layer", value: "discrepancies" },
        { label: "Treatment BMPs that are overlapping", value: "bmp-overlaps" },
        { label: "WQMP boundaries that are overlapping", value: "wqmp-overlaps" },
    ];

    // BtnGroupRadioInputComponent matches `[default]` against the option label, not its value
    public get activeTabLabel(): string {
        return this.tabOptions.find((o) => o.value === this.activeTab())?.label ?? "";
    }

    // a failed request never emits, so without this the spinner would run forever
    public wqmpOverlapsLoadFailed = signal(false);

    public isEnqueueing = false;
    private refreshTrigger$ = new BehaviorSubject<void>(undefined);

    private readonly delineationService = inject(DelineationService);
    private readonly waterQualityManagementPlanService = inject(WaterQualityManagementPlanService);
    private readonly utility = inject(UtilityFunctionsService);
    private readonly confirmService = inject(ConfirmService);
    private readonly alertService = inject(AlertService);
    private readonly cdr = inject(ChangeDetectorRef);
    private readonly router = inject(Router);
    private readonly route = inject(ActivatedRoute);
    private readonly destroyRef = inject(DestroyRef);

    ngOnInit(): void {
        this.discrepancyColumnDefs = this.buildDiscrepancyColumnDefs();
        this.overlapColumnDefs = this.buildOverlapColumnDefs();
        this.wqmpOverlapColumnDefs = this.buildWqmpOverlapColumnDefs();

        // Observed, not read once: the menu link back to this page drops `?tab=` while the component is reused,
        // and the page should then show the first tab, as it would after a refresh.
        this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
            const tab = params.get("tab") as ActiveTab | null;
            this.activeTab.set(tab && this.tabOptions.some((o) => o.value === tab) ? tab : "discrepancies");
        });

        this.context$ = this.delineationService.getReconciliationReportContextDelineation();

        // Each list is requested when its tab is first shown; shareReplay keeps a tab switch from requesting it again.
        this.discrepancies$ = this.refreshTrigger$.pipe(
            switchMap(() => this.delineationService.getReconciliationDiscrepanciesDelineation()),
            shareReplay(1)
        );
        this.overlaps$ = this.refreshTrigger$.pipe(
            switchMap(() => this.delineationService.getReconciliationOverlapsDelineation()),
            shareReplay(1)
        );
        this.wqmpOverlaps$ = this.waterQualityManagementPlanService.listBoundaryOverlapsWaterQualityManagementPlan().pipe(
            catchError(() => {
                this.wqmpOverlapsLoadFailed.set(true);
                this.alertService.pushAlert(new Alert("The overlapping WQMP boundaries could not be loaded. Reload the page to try again.", AlertContext.Danger));
                return EMPTY;
            }),
            shareReplay(1)
        );
    }

    public onTabChange(value: string): void {
        const next = value as ActiveTab;
        if (this.activeTab() === next) return;
        this.activeTab.set(next);
        this.router.navigate([], {
            relativeTo: this.route,
            queryParams: { tab: next },
            queryParamsHandling: "merge",
            replaceUrl: true,
        });
    }

    public onCheckForDiscrepancies(): void {
        this.confirmService
            .confirm({
                title: "Check for Discrepancies between Delineations and Regional Subbasin layers",
                message:
                    `<p>This will queue a background job to refresh the discrepancy flags and overlap rows. ` +
                    `The job may take several minutes; refresh the page when it's done to see updated results.</p>` +
                    `<p>Continue?</p>`,
                buttonClassYes: "btn btn-primary",
                buttonTextYes: "Continue",
                buttonTextNo: "Cancel",
            })
            .then((confirmed) => {
                if (!confirmed) return;
                this.isEnqueueing = true;
                this.cdr.detectChanges();
                this.delineationService.enqueueReconciliationCheckDelineation().subscribe({
                    next: () => {
                        this.isEnqueueing = false;
                        this.alertService.pushAlert(
                            new Alert(
                                "The job to check for delineation discrepancies and overlaps has been queued. Please check back in a few minutes to see updated results.",
                                AlertContext.Success,
                                true
                            )
                        );
                        this.cdr.detectChanges();
                    },
                    error: () => {
                        this.isEnqueueing = false;
                        this.alertService.pushAlert(
                            new Alert("Failed to queue the discrepancy check job. Please try again, or contact support if the problem persists.", AlertContext.Danger, true)
                        );
                        this.cdr.detectChanges();
                    },
                });
            });
    }

    private buildDiscrepancyColumnDefs(): ColDef[] {
        return [
            this.utility.createActionsColumnDef((params: any) => [
                {
                    ActionName: "View on Map",
                    ActionIcon: "fas fa-map-marked-alt",
                    ActionHandler: () =>
                        this.router.navigate(["/delineation/delineation-map"], { queryParams: { treatmentBMPID: params.data.TreatmentBMPID } }),
                },
            ]),
            this.utility.createLinkColumnDef("Name", "TreatmentBMPName", "TreatmentBMPID", {
                InRouterLink: "../../treatment-bmps/",
                FieldDefinitionType: "TreatmentBMP",
                FieldDefinitionLabelOverride: "Name",
            }),
            this.utility.createBasicColumnDef("Type", "TreatmentBMPTypeName", {
                CustomDropdownFilterField: "TreatmentBMPTypeName",
                FieldDefinitionType: "TreatmentBMPType",
                FieldDefinitionLabelOverride: "Type",
            }),
            this.utility.createBasicColumnDef("Delineation Type", "DelineationTypeName", {
                CustomDropdownFilterField: "DelineationTypeName",
                FieldDefinitionType: "DelineationType",
            }),
            this.utility.createDecimalColumnDef("Area (ac)", "AreaInAcres", {
                DecimalPlacesToDisplay: 2,
                FieldDefinitionType: "Area",
                FieldDefinitionLabelOverride: "Area (ac)",
            }),
            this.utility.createDateColumnDef("Date of Last Delineation Modification", "DateLastModified", "short"),
            this.utility.createDateColumnDef("Date of Last Delineation Verification", "DateLastVerified", "short"),
            this.utility.createLinkColumnDef("Jurisdiction", "StormwaterJurisdictionName", "StormwaterJurisdictionID", {
                InRouterLink: "../../jurisdictions/",
                FieldDefinitionType: "Jurisdiction",
            }),
        ];
    }

    private buildOverlapColumnDefs(): ColDef[] {
        return [
            this.utility.createActionsColumnDef((params: any) => [
                {
                    ActionName: "View on Map",
                    ActionIcon: "fas fa-map-marked-alt",
                    ActionHandler: () =>
                        this.router.navigate(["/delineation/delineation-map"], { queryParams: { treatmentBMPID: params.data.TreatmentBMPID } }),
                },
            ]),
            this.utility.createLinkColumnDef("Name", "TreatmentBMPName", "TreatmentBMPID", {
                InRouterLink: "../../treatment-bmps/",
                FieldDefinitionType: "TreatmentBMP",
                FieldDefinitionLabelOverride: "Name",
            }),
            this.utility.createBasicColumnDef("Type", "TreatmentBMPTypeName", {
                CustomDropdownFilterField: "TreatmentBMPTypeName",
                FieldDefinitionType: "TreatmentBMPType",
                FieldDefinitionLabelOverride: "Type",
            }),
            this.utility.createDecimalColumnDef("Area (ac)", "AreaInAcres", {
                DecimalPlacesToDisplay: 2,
                FieldDefinitionType: "Area",
                FieldDefinitionLabelOverride: "Area (ac)",
            }),
            this.utility.createDateColumnDef("Date of Last Delineation Modification", "DateLastModified", "short"),
            this.utility.createDateColumnDef("Date of Last Delineation Verification", "DateLastVerified", "short"),
            this.utility.createLinkColumnDef("Jurisdiction", "StormwaterJurisdictionName", "StormwaterJurisdictionID", {
                InRouterLink: "../../jurisdictions/",
                FieldDefinitionType: "Jurisdiction",
            }),
            this.utility.createDecimalColumnDef("Area of Overlap (ac)", "AreaOfOverlapInAcres", {
                DecimalPlacesToDisplay: 2,
                FieldDefinitionType: "Area",
                FieldDefinitionLabelOverride: "Area of Overlap (ac)",
                Width: 180,
            }),
            this.utility.createMultiLinkColumnDef("Overlapping Delineations", "OverlappingDelineations", "TreatmentBMPID", "TreatmentBMPName", {
                InRouterLink: "../../treatment-bmps/",
                Width: 280,
            }),
        ];
    }

    private buildWqmpOverlapColumnDefs(): ColDef[] {
        return [
            this.utility.createLinkColumnDef("WQMP", "WaterQualityManagementPlanName", "WaterQualityManagementPlanID", {
                InRouterLink: "../../water-quality-management-plans/",
            }),
            this.utility.createLinkColumnDef("Jurisdiction", "StormwaterJurisdictionName", "StormwaterJurisdictionID", {
                InRouterLink: "../../jurisdictions/",
                FieldDefinitionType: "Jurisdiction",
                CustomDropdownFilterField: "StormwaterJurisdictionName",
            }),
            this.utility.createBooleanColumnDef("Treats Runoff?", "TreatsRunoff", { CustomDropdownFilterField: "TreatsRunoff" }),
            this.utility.createLinkColumnDef("Overlapping WQMP", "OverlappingWaterQualityManagementPlanName", "OverlappingWaterQualityManagementPlanID", {
                InRouterLink: "../../water-quality-management-plans/",
            }),
            this.utility.createLinkColumnDef("Overlapping WQMP Jurisdiction", "OverlappingStormwaterJurisdictionName", "OverlappingStormwaterJurisdictionID", {
                InRouterLink: "../../jurisdictions/",
                CustomDropdownFilterField: "OverlappingStormwaterJurisdictionName",
            }),
            this.utility.createBooleanColumnDef("Overlapping WQMP Treats Runoff?", "OverlappingTreatsRunoff", { CustomDropdownFilterField: "OverlappingTreatsRunoff" }),
            this.utility.createDecimalColumnDef("Area of Overlap (ac)", "AreaOfOverlapInAcres", {
                DecimalPlacesToDisplay: 2,
                FieldDefinitionType: "Area",
                FieldDefinitionLabelOverride: "Area of Overlap (ac)",
                Width: 180,
            }),
            this.utility.createBooleanColumnDef("Counted Twice in Model?", "IsCountedTwice", { CustomDropdownFilterField: "IsCountedTwice" }),
        ];
    }
}
