import { Component, computed, inject, Input, OnInit, OnChanges, signal, SimpleChanges, viewChild, ViewContainerRef } from "@angular/core";
import { HttpErrorResponse } from "@angular/common/http";
import { Router, RouterLink } from "@angular/router";
import { DatePipe, AsyncPipe, CommonModule } from "@angular/common";
import { BehaviorSubject, Observable, of } from "rxjs";
import { finalize, map, shareReplay, switchMap, tap } from "rxjs/operators";
import { DialogService } from "@ngneat/dialog";
import { ColDef } from "ag-grid-community";
import type { FilterSpecification } from "maplibre-gl";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapLayerFeaturesComponent } from "src/app/shared/components/map/map-layer-features/map-layer-features.component";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { outlineStyleLayers, withOpacity } from "src/app/shared/components/map/map-layer-styles";
import { MAP_PIN_HEIGHT } from "src/app/shared/components/map/map-marker/map-marker.component";
import { MapPointClusterLayerComponent } from "src/app/shared/components/map/map-point-cluster-layer/map-point-cluster-layer.component";
import { treatmentBMPPinLabel, treatmentBMPPopupContent } from "src/app/shared/components/map/map-treatment-bmp-popup";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { NeptuneGridComponent } from "src/app/shared/components/neptune-grid/neptune-grid.component";
import { FieldDefinitionComponent } from "src/app/shared/components/field-definition/field-definition.component";
import { ModeledBmpPerformanceComponent } from "src/app/shared/components/modeled-bmp-performance/modeled-bmp-performance.component";
import { LandUseTableComponent } from "src/app/shared/components/land-use-table/land-use-table.component";
import { NoteComponent } from "src/app/shared/components/note/note.component";
import { LoadingDirective } from "src/app/shared/directives/loading.directive";
import { UtilityFunctionsService } from "src/app/services/utility-functions.service";
import { AuthenticationService } from "src/app/services/authentication.service";
import { AlertService } from "src/app/shared/services/alert.service";
import { ConfirmService } from "src/app/shared/services/confirm/confirm.service";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
import { escapeHtml } from "src/app/shared/helpers/html-escape";
import { fileResourceUrl } from "src/app/shared/helpers/file-resource-url";
import { WaterQualityManagementPlanService } from "src/app/shared/generated/api/water-quality-management-plan.service";
import { WaterQualityManagementPlanDto } from "src/app/shared/generated/model/water-quality-management-plan-dto";
import { WaterQualityManagementPlanDocumentDto } from "src/app/shared/generated/model/water-quality-management-plan-document-dto";
import { QuickBMPDto } from "src/app/shared/generated/model/quick-bmp-dto";
import { SourceControlBMPDto } from "src/app/shared/generated/model/source-control-bmp-dto";
import { WaterQualityManagementPlanVerifyGridDto } from "src/app/shared/generated/model/water-quality-management-plan-verify-grid-dto";
import { ProjectLoadReducingResultDto } from "src/app/shared/generated/model/project-load-reducing-result-dto";
import { TreatmentBMPHRUCharacteristicsSummarySimpleDto } from "src/app/shared/generated/model/treatment-bmphru-characteristics-summary-simple-dto";
import { PersonDto } from "src/app/shared/generated/model/person-dto";
import { BoundingBoxDto } from "src/app/shared/generated/model/bounding-box-dto";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { TrashCaptureStatusTypeEnum } from "src/app/shared/generated/enum/trash-capture-status-type-enum";
import { WaterQualityManagementPlanStatusEnum } from "src/app/shared/generated/enum/water-quality-management-plan-status-enum";
import {
    WaterQualityManagementPlanModelingApproachEnum,
    WaterQualityManagementPlanModelingApproaches,
} from "src/app/shared/generated/enum/water-quality-management-plan-modeling-approach-enum";
import {
    WaterQualityManagementPlanDocumentTypeEnum,
    WaterQualityManagementPlanDocumentTypes,
} from "src/app/shared/generated/enum/water-quality-management-plan-document-type-enum";
import { RoleEnum } from "src/app/shared/generated/enum/role-enum";
import { DryWeatherFlowOverrides } from "src/app/shared/generated/enum/dry-weather-flow-override-enum";
import { WqmpModalComponent } from "src/app/pages/wqmps/wqmp-modal/wqmp-modal.component";
import { EditModelingApproachModalComponent, EditModelingApproachModalContext } from "src/app/pages/wqmps/wqmp-detail/edit-modeling-approach-modal/edit-modeling-approach-modal.component";
import { EditTreatmentBMPsModalComponent, EditTreatmentBMPsModalContext } from "src/app/pages/wqmps/wqmp-detail/edit-treatment-bmps-modal/edit-treatment-bmps-modal.component";
import {
    CreateInventoriedBMPModalComponent,
    CreateInventoriedBMPModalContext,
} from "src/app/pages/wqmps/wqmp-detail/create-inventoried-bmp-modal/create-inventoried-bmp-modal.component";
import { WqmpDocumentModalComponent, WqmpDocumentModalContext } from "src/app/pages/wqmps/wqmp-detail/wqmp-document-modal/wqmp-document-modal.component";
import { buildWqmpMapView, WQMP_BOUNDARY_COLOR, WQMP_BOUNDARY_FILL_OPACITY, WqmpMapView } from "src/app/pages/wqmps/wqmp-detail/wqmp-map-view";
import { GroupByPipe } from "src/app/shared/pipes/group-by.pipe";
import { SumPipe } from "src/app/shared/pipes/sum.pipe";

type WqmpMapLayer = "boundary" | "delineations" | "treatmentBMPs";

@Component({
    selector: "wqmp-detail",
    templateUrl: "./wqmp-detail.component.html",
    styleUrls: ["./wqmp-detail.component.scss"],
    standalone: true,
    imports: [
        CommonModule,
        RouterLink,
        DatePipe,
        AsyncPipe,
        PageHeaderComponent,
        AlertDisplayComponent,
        FieldDefinitionComponent,
        NeptuneMaplibreMapComponent,
        MapLayerComponent,
        MapLayerFeaturesComponent,
        MapPointClusterLayerComponent,
        MapLayerPanelComponent,
        NeptuneGridComponent,
        ModeledBmpPerformanceComponent,
        LandUseTableComponent,
        NoteComponent,
        LoadingDirective,
    ],
})
export class WqmpDetailComponent implements OnInit, OnChanges {
    @Input() waterQualityManagementPlanID!: number;

    public readonly MapLayerKey = MapLayerKey;
    public TrashCaptureStatusTypeEnum = TrashCaptureStatusTypeEnum;
    public WaterQualityManagementPlanModelingApproachEnum = WaterQualityManagementPlanModelingApproachEnum;
    public WaterQualityManagementPlanStatusEnum = WaterQualityManagementPlanStatusEnum;
    public fileResourceUrl = fileResourceUrl;

    // NPT-1051: wqmp$ is a stable observable driven by reload$ so the AsyncPipe stays
    // subscribed to one reference. Modal saves call reload$.next() to refetch — this is
    // robust against AsyncPipe re-subscription quirks that can leave the page showing
    // stale Status / Modeling Approach values when wqmp$ is reassigned mid-stream.
    private reload$ = new BehaviorSubject<void>(undefined);
    // NPT-995 round 5: separate signal for verifications$ so a row-delete only refreshes
    // the verifications grid — pushing reload$ would also refetch wqmp$ + rebuild the
    // map layers, which is unnecessary work and a potential source of UI flicker on a
    // verification mutation.
    private verificationsReload$ = new BehaviorSubject<void>(undefined);
    // NPT-1068: same pattern for documents — upload/edit/delete pushes this so the
    // Documents card refreshes without refetching wqmp$ or rebuilding the map.
    private documentsReload$ = new BehaviorSubject<void>(undefined);
    wqmp$: Observable<WaterQualityManagementPlanDto>;
    quickBMPs$: Observable<QuickBMPDto[]>;
    quickBMPTotalRow: any[] = [];
    sourceControlBMPs$: Observable<SourceControlBMPDto[]>;
    documents$: Observable<WaterQualityManagementPlanDocumentDto[]>;
    verifications$: Observable<WaterQualityManagementPlanVerifyGridDto[]>;
    modeledPerformance$: Observable<ProjectLoadReducingResultDto | null>;

    // Land use statistics
    hruCharacteristicsSummaries: TreatmentBMPHRUCharacteristicsSummarySimpleDto[] = [];
    hasHRUData = false;

    // Locations card. The map is drawn with MapLibre from layers the API serves (NPT-1165).
    /** Where the map opens and which BMPs it shows. Null until the WQMP has loaded. */
    public readonly mapView = signal<WqmpMapView | null>(null);
    private readonly boundaryLayer = viewChild<MapLayerFeaturesComponent>("boundaryLayer");
    public readonly countyBounds = ORANGE_COUNTY_BOUNDS;
    /** Extra room at the top, so a BMP's pin isn't cut off when the map opens on the BMPs alone. */
    public readonly mapBoundsPadding = { top: 20 + MAP_PIN_HEIGHT, bottom: 20, left: 20, right: 20 };
    public readonly boundaryStyleLayers = outlineStyleLayers(WQMP_BOUNDARY_COLOR, 2, WQMP_BOUNDARY_FILL_OPACITY);
    public readonly treatmentBMPPinLabel = treatmentBMPPinLabel;
    /** A BMP of this WQMP opens in this tab: it is one step from this page, and Back returns here. */
    public readonly treatmentBMPPopupContent = (properties: Record<string, unknown>): HTMLElement => treatmentBMPPopupContent(properties, false);
    /** Everything is on when the page opens, as on the map this one replaces. */
    public readonly mapLayersOn = signal<Record<WqmpMapLayer, boolean>>({ boundary: true, delineations: true, treatmentBMPs: true });
    /** The delineations layer holds every delineation; this keeps the ones that belong to this WQMP's BMPs. */
    public readonly delineationsFilter = computed<FilterSpecification | null>(() => {
        const treatmentBMPIDs = this.mapView()?.treatmentBMPIDs ?? [];
        return treatmentBMPIDs.length > 0 ? (["in", ["get", "TreatmentBMPID"], ["literal", treatmentBMPIDs]] as unknown as FilterSpecification) : null;
    });
    private readonly delineationsLayer = viewChild<MapLayerComponent>("delineationsLayer");
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.mapLayersOn();
        const view = this.mapView();
        const items: MapLayerPanelItem[] = [];
        if (view?.hasBoundary) {
            items.push({
                key: "boundary",
                title: "WQMP Boundary",
                visible: on.boundary,
                legend: [{ label: "WQMP Boundary", fill: withOpacity(WQMP_BOUNDARY_COLOR, WQMP_BOUNDARY_FILL_OPACITY), stroke: WQMP_BOUNDARY_COLOR }],
                error: this.boundaryLayer()?.error() ? "The WQMP boundary could not be loaded." : null,
            });
        }
        if (view?.treatmentBMPIDs.length) {
            items.push(panelItemForMapLayer("delineations", MapLayerKey.Delineations, "delineation", on.delineations, this.delineationsLayer()));
        }
        if (view?.treatmentBMPs) {
            items.push({ key: "treatmentBMPs", title: "Treatment BMPs", visible: on.treatmentBMPs, pin: "orange" });
        }
        return items;
    });

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    // Permissions — read live from AuthenticationService each CD pass via getters/methods so
    // the template re-evaluates after the auth service finishes loading the current user.
    // Using eager fields populated from a fire-and-forget subscribe was timing-fragile and
    // could leave gated buttons hidden when the user resolved after first template render
    // (the JE/JM Begin-button bug from NPT-995's first round).
    currentUser: PersonDto;

    public get currentPersonCanEdit(): boolean {
        return this.authenticationService.doesCurrentUserHaveJurisdictionEditPermission();
    }

    // NPT-1129: deleting a verification is Manager-only (the API gates it with WaterQualityManagementPlanManageFeature).
    public get currentPersonCanManage(): boolean {
        return this.authenticationService.doesCurrentUserHaveJurisdictionManagePermission();
    }

    public get isAnonymousOrUnassigned(): boolean {
        return !this.currentUser || this.currentUser.RoleID == RoleEnum.Unassigned;
    }

    // Grid column defs
    parcelColumnDefs: ColDef[];
    treatmentBMPColumnDefs: ColDef[];
    quickBMPColumnDefs: ColDef[];
    verificationColumnDefs: ColDef[];

    // Source control BMPs grouped by category
    sourceControlBMPsByCategory: { category: string; bmps: SourceControlBMPDto[] }[] = [];

    // Documents grouped by type
    documentsByType: { typeDisplayName: string; documents: WaterQualityManagementPlanDocumentDto[] }[] = [];

    // Modeling approach descriptions
    modelingApproachDescriptions: { [key: number]: string } = {
        [WaterQualityManagementPlanModelingApproachEnum.Detailed]:
            "This WQMP is modeled by inventorying the associated structural BMPs and defining their delineations. The performance of each BMP is modeled based on its modeling parameters and the attributes of the delineated tributary area.",
        [WaterQualityManagementPlanModelingApproachEnum.Simplified]:
            "This WQMP is modeled by entering simplified structural BMP modeling parameters directly on this WQMP page.",
    };

    // NPT-1051: Promote (Draft → Active) is the act of declaring "this transcription is the
    // binding legal record." Status flips from Draft to Active and the WQMP starts flowing
    // into modeling and trash result calculations.
    public isPromoting = signal(false);
    public isDeleting = signal(false);
    private viewContainerRef = inject(ViewContainerRef);

    constructor(
        private wqmpService: WaterQualityManagementPlanService,
        private utilityFunctionsService: UtilityFunctionsService,
        private authenticationService: AuthenticationService,
        private dialogService: DialogService,
        private alertService: AlertService,
        private confirmService: ConfirmService,
        private groupByPipe: GroupByPipe,
        private sumPipe: SumPipe,
        private router: Router
    ) {}

    ngOnInit(): void {
        this.initColumnDefs();
        this.loadData();

        this.authenticationService.getCurrentUser().subscribe((user) => {
            this.currentUser = user;
        });
    }

    ngOnChanges(changes: SimpleChanges): void {
        if (changes["waterQualityManagementPlanID"] && !changes["waterQualityManagementPlanID"].firstChange) {
            this.loadData();
        }
    }

    private loadData(): void {
        // wqmp$ is initialized once; subsequent loadData() calls just push reload$ to
        // refetch through the stable observable.
        if (!this.wqmp$) {
            this.wqmp$ = this.reload$.pipe(
                switchMap(() => this.wqmpService.getWaterQualityManagementPlan(this.waterQualityManagementPlanID)),
                tap((wqmp) => {
                    this.mapView.set(buildWqmpMapView(wqmp));
                }),
                shareReplay(1)
            );
        } else {
            this.reload$.next();
        }

        this.quickBMPs$ = this.wqmpService.listQuickBMPsWaterQualityManagementPlan(this.waterQualityManagementPlanID).pipe(
            tap((quickBMPs) => {
                const totalPercentOfSiteTreated = quickBMPs.reduce((sum, bmp) => sum + (bmp.PercentOfSiteTreated ?? 0), 0);
                this.quickBMPTotalRow = [{ QuickBMPName: "Total", PercentOfSiteTreated: totalPercentOfSiteTreated }];
            })
        );
        if (!this.documents$) {
            this.documents$ = this.documentsReload$.pipe(
                switchMap(() => this.wqmpService.listDocumentsWaterQualityManagementPlan(this.waterQualityManagementPlanID)),
                tap((docs) => {
                    this.documentsByType = WaterQualityManagementPlanDocumentTypes.map((docType) => ({
                        typeDisplayName: docType.DisplayName,
                        documents: docs
                            .filter((d) => d.WaterQualityManagementPlanDocumentTypeID === docType.Value)
                            .sort((a, b) => (a.DisplayName ?? "").localeCompare(b.DisplayName ?? "")),
                    }));
                }),
                shareReplay(1),
            );
        } else {
            // ngOnChanges path: when waterQualityManagementPlanID flips, push a reload so the
            // Documents card refetches against the new ID instead of showing the prior WQMP's docs.
            this.documentsReload$.next();
        }
        // NPT-995 round 5: stable observable driven by verificationsReload$. Delete
        // mutations push the dedicated reload signal rather than inline-reassigning
        // verifications$ — same AsyncPipe re-subscription fix as wqmp$ (NPT-1051 PR #488),
        // scoped narrowly so unrelated wqmp$ refreshes don't drag the grid along.
        if (!this.verifications$) {
            this.verifications$ = this.verificationsReload$.pipe(
                switchMap(() => this.wqmpService.listVerificationsWaterQualityManagementPlan(this.waterQualityManagementPlanID)),
                shareReplay(1)
            );
        } else {
            // Same ngOnChanges-path fix as documents$: refetch when the route ID changes.
            this.verificationsReload$.next();
        }

        this.modeledPerformance$ = this.wqmpService.getModeledPerformanceWaterQualityManagementPlan(this.waterQualityManagementPlanID);

        this.wqmpService.listHRUCharacteristicsWaterQualityManagementPlan(this.waterQualityManagementPlanID).subscribe((hruCharacteristics) => {
            const grouped = this.groupByPipe.transform(hruCharacteristics, "HRUCharacteristicLandUseCodeDisplayName");
            this.hruCharacteristicsSummaries = Object.entries(grouped).map(
                ([key, value]) =>
                    new TreatmentBMPHRUCharacteristicsSummarySimpleDto({
                        Area: this.sumPipe.transform(value, "Area"),
                        ImperviousCover: this.sumPipe.transform(value, "ImperviousAcres"),
                        LandUse: key,
                    })
            );
            this.hasHRUData = this.hruCharacteristicsSummaries.length > 0;
        });

        this.sourceControlBMPs$ = this.wqmpService.listSourceControlBMPsWaterQualityManagementPlan(this.waterQualityManagementPlanID).pipe(
            // NPT-1106 round 2: the endpoint now returns explicit "No" rows too (the AI-review
            // Step 5 needs them); this panel keeps its affirmative-only display.
            map((bmps) => bmps.filter((b) => b.IsPresent === true || (b.SourceControlBMPNote ?? "").trim().length > 0)),
            tap((bmps) => {
                const grouped = this.groupByPipe.transform(bmps, "SourceControlBMPAttributeCategoryName");
                this.sourceControlBMPsByCategory = Object.entries(grouped).map(([category, items]) => ({
                    category,
                    bmps: items as SourceControlBMPDto[],
                }));
            })
        );
    }

    private initColumnDefs(): void {
        this.parcelColumnDefs = [
            this.utilityFunctionsService.createBasicColumnDef("Parcel Number", "ParcelNumber"),
        ];

        this.treatmentBMPColumnDefs = [
            this.utilityFunctionsService.createLinkColumnDef("Name", "TreatmentBMPName", "TreatmentBMPID", {
                InRouterLink: "/treatment-bmps/",
            }),
            this.utilityFunctionsService.createBasicColumnDef("Type", "TreatmentBMPTypeName"),
            this.utilityFunctionsService.createBasicColumnDef("Notes", "Notes", { Width: 200 }),
            this.utilityFunctionsService.createBasicColumnDef("Delineation Status", "DelineationStatus"),
            this.utilityFunctionsService.createDecimalColumnDef("Delineation Area (ac)", "Area", { DecimalPlacesToDisplay: 2 }),
        ];

        const percentFormatter = (params) => (params.value != null ? `${Math.round(params.value)}%` : "");
        this.quickBMPColumnDefs = [
            this.utilityFunctionsService.createBasicColumnDef("Name", "QuickBMPName"),
            this.utilityFunctionsService.createBasicColumnDef("Type", "TreatmentBMPTypeName"),
            this.utilityFunctionsService.createBasicColumnDef("Notes", "QuickBMPNote", { Width: 200 }),
            this.utilityFunctionsService.createBasicColumnDef("# Individual BMPs", "NumberOfIndividualBMPs"),
            { headerName: "% Site Treated", field: "PercentOfSiteTreated", valueFormatter: percentFormatter, cellStyle: { "justify-content": "flex-end" } },
            { headerName: "% Captured", field: "PercentCaptured", valueFormatter: percentFormatter, cellStyle: { "justify-content": "flex-end" } },
            { headerName: "% Retained", field: "PercentRetained", valueFormatter: percentFormatter, cellStyle: { "justify-content": "flex-end" } },
            {
                headerName: "Dry Weather Flow Override",
                field: "DryWeatherFlowOverrideID",
                valueGetter: (params) => {
                    if (params.node?.rowPinned) return "";
                    const id = params.data?.DryWeatherFlowOverrideID;
                    if (id == null) return "";
                    return DryWeatherFlowOverrides.find((x) => x.Value === id)?.DisplayName ?? "No";
                },
            },
        ];

        this.verificationColumnDefs = [
            this.utilityFunctionsService.createActionsColumnDef((params: any) => {
                const wqmpID = this.waterQualityManagementPlanID;
                const verifyID = params.data.WaterQualityManagementPlanVerifyID;
                const actions: any[] = [
                    {
                        ActionName: "View",
                        ActionIcon: "fas fa-file-alt",
                        ActionHandler: () => this.router.navigate(["/water-quality-management-plans", wqmpID, "verifications", verifyID, "view"]),
                    },
                ];
                if (this.currentPersonCanEdit && params.data.IsDraft) {
                    actions.push({
                        ActionName: "Edit",
                        ActionIcon: "fas fa-edit",
                        ActionHandler: () => this.router.navigate(["/water-quality-management-plans", wqmpID, "verifications", verifyID]),
                    });
                    if (this.currentPersonCanManage) {
                        actions.push({
                            ActionName: "Delete",
                            ActionIcon: "fas fa-trash text-danger",
                            ActionHandler: () => this.confirmDeleteVerification(verifyID, params.data.VerificationDate),
                        });
                    }
                }
                return actions;
            }),
            this.utilityFunctionsService.createDateColumnDef("Verification Date", "VerificationDate", "MM/dd/yyyy"),
            this.utilityFunctionsService.createDateColumnDef("Last Edited", "LastEditedDate", "MM/dd/yyyy"),
            this.utilityFunctionsService.createBasicColumnDef("Edited By", "LastEditedByPersonFullName"),
            this.utilityFunctionsService.createBasicColumnDef("Type", "WaterQualityManagementPlanVerifyTypeDisplayName", { UseCustomDropdownFilter: true }),
            this.utilityFunctionsService.createBasicColumnDef("Visit Status", "WaterQualityManagementPlanVisitStatusDisplayName", { UseCustomDropdownFilter: true }),
            this.utilityFunctionsService.createBasicColumnDef("Verify Status", "WaterQualityManagementPlanVerifyStatusDisplayName", { UseCustomDropdownFilter: true }),
            this.utilityFunctionsService.createBasicColumnDef("Draft/Finalized", "IsDraft", {
                UseCustomDropdownFilter: true,
                ValueGetter: (params) => (params.data?.IsDraft ? "Draft" : "Finalized"),
            }),
        ];
    }

    public modelingApproaches = WaterQualityManagementPlanModelingApproaches;

    getModelingApproachDisplayName(id: number): string {
        return WaterQualityManagementPlanModelingApproaches.find((x) => x.Value === id)?.DisplayName ?? "";
    }

    async confirmPromote(wqmp: WaterQualityManagementPlanDto): Promise<void> {
        const confirmed = await this.confirmService.confirm({
            title: "Promote to Active?",
            message: "This makes the WQMP the binding legal record and includes it in modeling and trash result calculations. This is reversible only by changing the Status back to Draft via the Edit form.",
            buttonTextYes: "Promote to Active",
            buttonTextNo: "Cancel",
            buttonClassYes: "btn-primary",
        }, this.viewContainerRef);
        if (!confirmed) return;

        this.isPromoting.set(true);
        this.alertService.clearAlerts();
        this.wqmpService.promoteWaterQualityManagementPlan(wqmp.WaterQualityManagementPlanID).pipe(
            finalize(() => this.isPromoting.set(false)),
        ).subscribe({
            next: () => {
                this.alertService.pushAlert(new Alert("WQMP promoted to Active.", AlertContext.Success));
                this.loadData();
            },
            error: (err: HttpErrorResponse) => {
                // Backend returns 400 with `{ MissingFields: string[] }` when promote fails the
                // legal-record completeness check, or a string for the wrong-status case. Render
                // the missing-field list as an actionable danger toast.
                if (err.status === 400 && err.error?.MissingFields?.length) {
                    const fields = err.error.MissingFields.map((f: string) => escapeHtml(f)).join(", ");
                    this.alertService.pushAlert(new Alert(
                        `Cannot promote: the following required field(s) are missing — ${fields}. Edit the WQMP to fill them in, then try again.`,
                        AlertContext.Danger,
                    ));
                    return;
                }
                const msg = (err.status === 400 && typeof err.error === "string")
                    ? err.error
                    : "Failed to promote WQMP. Please try again.";
                this.alertService.pushAlert(new Alert(escapeHtml(msg), AlertContext.Danger));
            },
        });
    }

    // NPT-1170: Delete is shown only when the API says the caller can manage this WQMP
    // (Manager in its jurisdiction, or Admin / SitkaAdmin), matching the endpoint's gate.
    async confirmDeleteWqmp(wqmp: WaterQualityManagementPlanDto): Promise<void> {
        const name = escapeHtml(wqmp.WaterQualityManagementPlanName ?? "this WQMP");
        const confirmed = await this.confirmService.confirm(
            {
                title: "Delete WQMP",
                message:
                    `<p>Delete <strong>${name}</strong>?</p>` +
                    "<p>This also deletes its documents, parcels, boundary, Simplified BMPs, Source Control BMPs, O&amp;M verifications and modeling results. " +
                    "Inventoried BMPs linked to it are kept but will no longer belong to a WQMP.</p>" +
                    "<p>This cannot be undone.</p>",
                buttonClassYes: "btn btn-danger",
                buttonTextYes: "Delete",
                buttonTextNo: "Cancel",
            },
            this.viewContainerRef
        );
        if (!confirmed) return;

        this.isDeleting.set(true);
        this.alertService.clearAlerts();
        this.wqmpService
            .deleteWaterQualityManagementPlan(wqmp.WaterQualityManagementPlanID)
            .pipe(finalize(() => this.isDeleting.set(false)))
            .subscribe({
                next: () => {
                    this.router.navigate(["/water-quality-management-plans"]).then(() => {
                        this.alertService.pushAlert(new Alert(`WQMP <strong>${name}</strong> was deleted.`, AlertContext.Success));
                    });
                },
                error: () => {
                    this.alertService.pushAlert(new Alert("An error occurred while deleting the WQMP.", AlertContext.Danger));
                },
            });
    }

    openEditModal(wqmp: WaterQualityManagementPlanDto): void {
        const dialogRef = this.dialogService.open(WqmpModalComponent, {
            data: { mode: "edit", wqmp },
            width: "800px",
        });
        dialogRef.afterClosed$.subscribe((result) => {
            if (result) {
                this.alertService.clearAlerts();
                this.alertService.pushAlert(new Alert("Water Quality Management Plan updated successfully.", AlertContext.Success));
                this.loadData();
            }
        });
    }

    openEditModelingApproachModal(wqmp: WaterQualityManagementPlanDto): void {
        const dialogRef = this.dialogService.open(EditModelingApproachModalComponent, {
            data: { wqmpID: wqmp.WaterQualityManagementPlanID, currentApproachID: wqmp.WaterQualityManagementPlanModelingApproachID } as EditModelingApproachModalContext,
            width: "600px",
        });
        dialogRef.afterClosed$.subscribe((result) => {
            if (result) {
                this.alertService.clearAlerts();
                this.alertService.pushAlert(new Alert("Modeling approach updated successfully.", AlertContext.Success));
                this.loadData();
            }
        });
    }

    openEditTreatmentBMPsModal(wqmp: WaterQualityManagementPlanDto): void {
        const dialogRef = this.dialogService.open(EditTreatmentBMPsModalComponent, {
            data: {
                wqmpID: wqmp.WaterQualityManagementPlanID,
                currentBMPIDs: wqmp.TreatmentBMPs?.map((b) => b.TreatmentBMPID) ?? [],
            } as EditTreatmentBMPsModalContext,
            width: "700px",
        });
        dialogRef.afterClosed$.subscribe((result) => {
            if (result) {
                this.alertService.clearAlerts();
                this.alertService.pushAlert(new Alert("Treatment BMP associations updated successfully.", AlertContext.Success));
                this.loadData();
            }
        });
    }

    // WaterQualityManagementPlanBoundaryBBox is "Left,Bottom,Right,Top"; undefined when the WQMP has no boundary.
    private parseBoundaryBoundingBox(wqmp: WaterQualityManagementPlanDto): BoundingBoxDto | undefined {
        if (!wqmp?.WaterQualityManagementPlanBoundaryBBox) return undefined;
        const parts = wqmp.WaterQualityManagementPlanBoundaryBBox.split(",").map(Number);
        if (parts.length !== 4) return undefined;
        return new BoundingBoxDto({
            Left: parts[0],
            Bottom: parts[1],
            Right: parts[2],
            Top: parts[3],
        });
    }

    openCreateInventoriedBMPModal(wqmp: WaterQualityManagementPlanDto): void {
        const dialogRef = this.dialogService.open(CreateInventoriedBMPModalComponent, {
            data: {
                wqmpID: wqmp.WaterQualityManagementPlanID,
                wqmpName: wqmp.WaterQualityManagementPlanName,
                stormwaterJurisdictionID: wqmp.StormwaterJurisdictionID,
                stormwaterJurisdictionName: wqmp.StormwaterJurisdictionOrganizationName,
                boundingBox: this.parseBoundaryBoundingBox(wqmp),
                existingTreatmentBMPs: wqmp.TreatmentBMPs ?? [],
            } as CreateInventoriedBMPModalContext,
            width: "1080px",
        });
        dialogRef.afterClosed$.subscribe((result) => {
            if (result) {
                this.alertService.clearAlerts();
                this.alertService.pushAlert(new Alert("Treatment BMP created successfully.", AlertContext.Success));
                this.loadData();
            }
        });
    }

    openDocumentUploadModal(): void {
        const dialogRef = this.dialogService.open(WqmpDocumentModalComponent, {
            data: {
                waterQualityManagementPlanID: this.waterQualityManagementPlanID,
                mode: "add",
            } as WqmpDocumentModalContext,
            size: "md",
        });
        dialogRef.afterClosed$.subscribe((result) => {
            if (result) this.documentsReload$.next();
        });
    }

    openDocumentEditModal(doc: WaterQualityManagementPlanDocumentDto): void {
        const dialogRef = this.dialogService.open(WqmpDocumentModalComponent, {
            data: {
                waterQualityManagementPlanID: this.waterQualityManagementPlanID,
                mode: "edit",
                document: doc,
            } as WqmpDocumentModalContext,
            size: "md",
        });
        dialogRef.afterClosed$.subscribe((result) => {
            if (result) this.documentsReload$.next();
        });
    }

    confirmDocumentDelete(doc: WaterQualityManagementPlanDocumentDto): void {
        const name = escapeHtml(doc.DisplayName ?? "this document");
        this.confirmService
            .confirm(
                {
                    title: "Delete Document",
                    message: `<p>Delete <strong>${name}</strong>?</p><p>This cannot be undone.</p>`,
                    buttonClassYes: "btn btn-danger",
                    buttonTextYes: "Delete",
                    buttonTextNo: "Cancel",
                },
                this.viewContainerRef,
            )
            .then((confirmed) => {
                if (!confirmed) return;
                this.wqmpService.deleteDocumentWaterQualityManagementPlan(this.waterQualityManagementPlanID, doc.WaterQualityManagementPlanDocumentID).subscribe({
                    next: () => {
                        this.alertService.pushAlert(new Alert("Document deleted.", AlertContext.Success));
                        this.documentsReload$.next();
                    },
                    error: (err: HttpErrorResponse) => {
                        // AlertDisplayComponent renders via [innerHTML]; escape server-supplied
                        // strings before interpolation.
                        const raw = err?.error?.detail ?? err?.error?.title ?? err?.error ?? "Delete failed.";
                        this.alertService.pushAlert(new Alert(escapeHtml(typeof raw === "string" ? raw : "Delete failed."), AlertContext.Danger));
                    },
                });
            });
    }

    navigateToEditQuickBMPs(): void {
        this.router.navigate(["/water-quality-management-plans", this.waterQualityManagementPlanID, "edit-quick-bmps"]);
    }

    navigateToEditSourceControlBMPs(): void {
        this.router.navigate(["/water-quality-management-plans", this.waterQualityManagementPlanID, "edit-source-control-bmps"]);
    }

    onVerificationRowClicked(event: any): void {
        // Navigate based on draft state and edit permission. Explicit action column (Edit/View)
        // is the primary affordance now, but row-click stays as a convenience: drafts → wizard
        // (when the user can edit), finalized → read-only detail.
        const selectedRows = event.api.getSelectedRows();
        if (!selectedRows?.length) return;
        const verifyID = selectedRows[0].WaterQualityManagementPlanVerifyID;
        const isDraft = selectedRows[0].IsDraft;
        if (isDraft && this.currentPersonCanEdit) {
            this.router.navigate(["/water-quality-management-plans", this.waterQualityManagementPlanID, "verifications", verifyID]);
        } else {
            this.router.navigate(["/water-quality-management-plans", this.waterQualityManagementPlanID, "verifications", verifyID, "view"]);
        }
    }

    // NPT-995 rework: Delete moved off the wizard sign-off step into a row action on
    // the verifications grid. Mirrors the project-list deleteModal pattern. Gated by
    // the same currentPersonCanEdit + IsDraft conditions as the action column itself,
    // so finalized verifications can't be removed accidentally. NPT-1129: also gated by
    // currentPersonCanManage, since deleting a verification is Manager-only.
    confirmDeleteVerification(verifyID: number, verificationDate: string | null | undefined): void {
        const dateText = verificationDate ? new Date(verificationDate).toLocaleDateString() : "this draft";
        this.confirmService
            .confirm({
                title: "Delete Verification",
                message: `<p>You are about to delete the verification from <strong>${dateText}</strong>.</p><p>Are you sure you wish to proceed?</p>`,
                buttonClassYes: "btn btn-danger",
                buttonTextYes: "Delete",
                buttonTextNo: "Cancel",
            })
            .then((confirmed) => {
                if (!confirmed) return;
                this.wqmpService.deleteVerificationWaterQualityManagementPlan(this.waterQualityManagementPlanID, verifyID).subscribe({
                    next: () => {
                        this.alertService.pushAlert(new Alert("Verification deleted.", AlertContext.Success));
                        // NPT-995 round 5: scoped reload — refresh only the verifications grid,
                        // not wqmp$ + map layers (delete doesn't affect WQMP fields/geometry).
                        this.verificationsReload$.next();
                    },
                    error: () => {
                        this.alertService.pushAlert(new Alert("An error occurred while deleting the verification.", AlertContext.Danger));
                    },
                });
            });
    }
}
