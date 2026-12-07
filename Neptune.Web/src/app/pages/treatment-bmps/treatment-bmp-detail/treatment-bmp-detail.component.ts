import { DialogService } from "@ngneat/dialog";
import { FundingEventModalComponent, FundingEventModalContext } from "../funding-event-modal/funding-event-modal.component";
import { BeginFieldVisitModalComponent, BeginFieldVisitModalContext } from "./begin-field-visit-modal/begin-field-visit-modal.component";
import { FieldVisitService } from "src/app/shared/generated/api/field-visit.service";
import { ConfirmService } from "src/app/shared/services/confirm/confirm.service";
import { Component, OnInit, OnChanges, SimpleChanges, ViewChild, TemplateRef, Input, ViewContainerRef, computed, signal, viewChild } from "@angular/core";
import { Router, RouterLink } from "@angular/router";
import { DatePipe, AsyncPipe, CommonModule } from "@angular/common";
import { HttpErrorResponse } from "@angular/common/http";
import { escapeHtml } from "src/app/shared/helpers/html-escape";
import { BehaviorSubject, Observable } from "rxjs";
import { finalize, shareReplay, switchMap, tap } from "rxjs/operators";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { buildTreatmentBmpMapView, TreatmentBmpMapView } from "src/app/pages/treatment-bmps/treatment-bmp-detail/treatment-bmp-map-view";
import { TreatmentBMPService } from "src/app/shared/generated/api/treatment-bmp.service";
import { TreatmentBMPImageByTreatmentBMPService } from "src/app/shared/generated/api/treatment-bmp-image-by-treatment-bmp.service";
import { TreatmentBMPDto } from "src/app/shared/generated/model/treatment-bmp-dto";
import { ProjectLoadReducingResultDto } from "src/app/shared/generated/model/project-load-reducing-result-dto";
import { TreatmentBMPNereidLogContentDto } from "src/app/shared/generated/model/treatment-bmp-nereid-log-content-dto";
import { FieldDefinitionComponent } from "src/app/shared/components/field-definition/field-definition.component";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapGeojsonLayerComponent } from "src/app/shared/components/map/map-geojson-layer/map-geojson-layer.component";
import { MapRasterLayerComponent } from "src/app/shared/components/map/map-raster-layer/map-raster-layer.component";
import { OC_STORMWATER_NETWORK_LEGEND_IMAGE, OC_STORMWATER_NETWORK_TILE_SIZE, OC_STORMWATER_NETWORK_TILES } from "src/app/shared/components/map/map-raster-sources";
import { MAP_PIN_HEIGHT, MapMarkerComponent } from "src/app/shared/components/map/map-marker/map-marker.component";
import { INVENTORIED_BMPS_LAYER_TITLE, MapInventoriedBmpsLayerComponent } from "src/app/shared/components/map/map-inventoried-bmps-layer/map-inventoried-bmps-layer.component";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { outlineStyleLayers, withOpacity } from "src/app/shared/components/map/map-layer-styles";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { TreatmentBMPLifespanTypeEnum } from "src/app/shared/generated/enum/treatment-b-m-p-lifespan-type-enum";
import { LoadingDirective } from "src/app/shared/directives/loading.directive";
import { ImageCarouselComponent } from "src/app/shared/components/image-carousel/image-carousel.component";
import { ModeledBmpPerformanceComponent } from "src/app/shared/components/modeled-bmp-performance/modeled-bmp-performance.component";
import { WaterQualityManagementPlanModelingApproachEnum } from "src/app/shared/generated/enum/water-quality-management-plan-modeling-approach-enum";
import { HRUCharacteristicDto } from "src/app/shared/generated/model/hru-characteristic-dto";
import { ColDef, ICellRendererParams } from "ag-grid-community";
import { UtilityFunctionsService } from "src/app/services/utility-functions.service";
import { LandUseTableComponent } from "src/app/shared/components/land-use-table/land-use-table.component";
import { NeptuneGridComponent } from "src/app/shared/components/neptune-grid/neptune-grid.component";
import { CustomAttributesDisplayComponent } from "src/app/shared/components/custom-attributes-display/custom-attributes-display.component";
import {
    CustomAttributeDto,
    PersonDto,
    RegionalSubbasinRevisionRequestDto,
    TreatmentBMPDelineationErrorsDto,
    TreatmentBMPDocumentDto,
    TreatmentBMPDocumentUpdateDto,
    TreatmentBMPHRUCharacteristicsSummarySimpleDto,
    TreatmentBMPImageDto,
    TreatmentBMPParameterizationErrorsDto,
    TreatmentBMPTypeCustomAttributeTypeDto,
    TreatmentBMPUpstreamestErrorsDto,
} from "src/app/shared/generated/model/models";
import { FieldVisitDto } from "src/app/shared/generated/model/field-visit-dto";
import { FieldVisitStatusEnum } from "src/app/shared/generated/enum/field-visit-status-enum";
import { FundingEventByTreatmentBMPIDService } from "src/app/shared/generated/api/funding-event-by-treatment-bmpid.service";
import { FundingEventDto } from "src/app/shared/generated/model/funding-event-dto";
import { CustomAttributeTypePurposeEnum } from "src/app/shared/generated/enum/custom-attribute-type-purpose-enum";
import { TreatmentBMPTypeService } from "src/app/shared/generated/api/treatment-bmp-type.service";
import { GroupByPipe } from "src/app/shared/pipes/group-by.pipe";
import { SumPipe } from "src/app/shared/pipes/sum.pipe";
import { HruCharacteristicsGridComponent } from "src/app/shared/components/hru-characteristics-grid/hru-characteristics-grid.component";
import { NoteComponent } from "src/app/shared/components/note/note.component";
import { TrashCaptureStatusTypeEnum } from "src/app/shared/generated/enum/trash-capture-status-type-enum";
import {
    TreatmentBmpUpdateTypeModalComponent,
    TreatmentBmpUpdateTypeModalContext,
} from "src/app/pages/treatment-bmps/treatment-bmp-detail/treatment-bmp-update-type-modal/treatment-bmp-update-type-modal.component";
import { AlertService } from "src/app/shared/services/alert.service";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
import { FileResourceListComponent, IHaveFileResource } from "src/app/shared/components/file-resource-list/file-resource-list.component";
import { TreatmentBMPDocumentByTreatmentBMPService } from "src/app/shared/generated/api/treatment-bmp-document-by-treatment-bmp.service";
import { FileUploadModalComponent, IFileResourceUpload } from "src/app/shared/components/file-resource-list/file-upload-modal/file-upload-modal.component";
import {
    TreatmentBmpUpdateUpstreamBmpModalComponent,
    TreatmentBmpUpdateUpstreamBmpModalContext,
} from "src/app/pages/treatment-bmps/treatment-bmp-detail/treatment-bmp-update-upstream-bmp-modal/treatment-bmp-update-upstream-bmp-modal.component";
import { RegionalSubbasinRevisionRequestStatusEnum } from "src/app/shared/generated/enum/regional-subbasin-revision-request-status-enum";
import { AuthenticationService } from "src/app/services/authentication.service";
import { RoleEnum } from "src/app/shared/generated/enum/role-enum";
import { TreatmentBMPBenchmarkAndThresholdService } from "src/app/shared/generated/api/treatment-bmp-benchmark-and-threshold.service";
import { TreatmentBMPBenchmarkAndThresholdWithObservationTypeDto } from "src/app/shared/generated/model/treatment-bmp-benchmark-and-threshold-with-observation-type-dto";
import {
    TreatmentBmpBenchmarkThresholdModalComponent,
    TreatmentBmpBenchmarkThresholdModalContext,
} from "src/app/pages/treatment-bmps/treatment-bmp-detail/treatment-bmp-benchmark-threshold-modal/treatment-bmp-benchmark-threshold-modal.component";

/** The layers the Location & Map card can switch on and off. */
type TreatmentBmpMapLayer = "delineationArea" | "regionalSubbasins" | "stormwaterNetwork" | "jurisdictions" | "wqmps" | "delineations" | "inventoriedBMPs";

const DELINEATION_AREA_COLOR = "#4488cc";
const DELINEATION_AREA_FILL_OPACITY = 0.15;

@Component({
    selector: "treatment-bmp-detail",
    templateUrl: "./treatment-bmp-detail.component.html",
    styleUrls: ["./treatment-bmp-detail.component.scss"],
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
        MapGeojsonLayerComponent,
        MapRasterLayerComponent,
        MapMarkerComponent,
        MapInventoriedBmpsLayerComponent,
        MapLayerPanelComponent,
        LoadingDirective,
        ImageCarouselComponent,
        ModeledBmpPerformanceComponent,
        LandUseTableComponent,
        NeptuneGridComponent,
        CustomAttributesDisplayComponent,
        HruCharacteristicsGridComponent,
        NoteComponent,
        FileResourceListComponent,
    ],
})
export class TreatmentBmpDetailComponent implements OnInit, OnChanges {
    @ViewChild("templateRight", { static: true }) templateRight!: TemplateRef<any>;
    @ViewChild("templateAbove", { static: true }) templateAbove!: TemplateRef<any>;

    @Input() treatmentBMPID!: number;

    public readonly MapLayerKey = MapLayerKey;

    fundingEvents$: Observable<FundingEventDto[]>;
    /**
     * Stub: Edit URL for Modeling Attributes
     */
    editTreatmentBMPModelingAttributesUrl = "";

    /**
     * Stub: Edit URL for Other Design Attributes
     */
    editTreatmentBMPOtherDesignAttributesUrl = "";
    // Carousel state
    currentImageIndex = 0;

    setImageIndex(idx: number, images: any[]): void {
        if (images && images.length > 0) {
            this.currentImageIndex = (idx + images.length) % images.length;
        }
    }
    // Location & Map card. The map is drawn with MapLibre from layers the API serves (NPT-1165).
    /** Where the map opens, and the BMP's delineation to draw on it. Null until the BMP has loaded. */
    public readonly mapView = signal<TreatmentBmpMapView | null>(null);
    /** Extra room at the top, so the BMP's pin isn't cut off when the BMP is the northernmost thing shown. */
    public readonly countyBounds = ORANGE_COUNTY_BOUNDS;
    public readonly mapBoundsPadding ={ top: 20 + MAP_PIN_HEIGHT, bottom: 20, left: 20, right: 20 };
    public readonly stormwaterNetworkTiles = OC_STORMWATER_NETWORK_TILES;
    public readonly stormwaterNetworkTileSize = OC_STORMWATER_NETWORK_TILE_SIZE;
    public readonly delineationAreaStyleLayers = outlineStyleLayers(DELINEATION_AREA_COLOR, 2, DELINEATION_AREA_FILL_OPACITY);
    /** Which layers are switched on. Only this BMP's own delineation is on when the page opens. */
    public readonly mapLayersOn = signal<Record<TreatmentBmpMapLayer, boolean>>({
        delineationArea: true,
        regionalSubbasins: false,
        stormwaterNetwork: false,
        jurisdictions: false,
        wqmps: false,
        delineations: false,
        inventoriedBMPs: false,
    });
    private readonly regionalSubbasinsLayer = viewChild<MapLayerComponent>("regionalSubbasinsLayer");
    private readonly jurisdictionsLayer = viewChild<MapLayerComponent>("jurisdictionsLayer");
    private readonly wqmpsLayer = viewChild<MapLayerComponent>("wqmpsLayer");
    private readonly delineationsLayer = viewChild<MapLayerComponent>("delineationsLayer");
    private readonly inventoriedBMPsLayer = viewChild<MapInventoriedBmpsLayerComponent>("inventoriedBMPsLayer");
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.mapLayersOn();
        const items: MapLayerPanelItem[] = [];
        if (this.mapView()?.delineationArea) {
            items.push({
                key: "delineationArea",
                title: "Delineation Area",
                visible: on.delineationArea,
                legend: [{ label: "Delineation Area", fill: withOpacity(DELINEATION_AREA_COLOR, DELINEATION_AREA_FILL_OPACITY), stroke: DELINEATION_AREA_COLOR }],
            });
        }
        items.push(
            panelItemForMapLayer("regionalSubbasins", MapLayerKey.RegionalSubbasins, "regionalSubbasin", on.regionalSubbasins, this.regionalSubbasinsLayer()),
            { key: "stormwaterNetwork", title: "Stormwater Network", visible: on.stormwaterNetwork, legendImageUrl: OC_STORMWATER_NETWORK_LEGEND_IMAGE },
            panelItemForMapLayer("jurisdictions", MapLayerKey.Jurisdictions, "jurisdictionOrange", on.jurisdictions, this.jurisdictionsLayer()),
            panelItemForMapLayer("wqmps", MapLayerKey.WaterQualityManagementPlans, "wqmp", on.wqmps, this.wqmpsLayer()),
            panelItemForMapLayer("delineations", MapLayerKey.Delineations, "delineationVerified", on.delineations, this.delineationsLayer()),
            { key: "inventoriedBMPs", title: INVENTORIED_BMPS_LAYER_TITLE, visible: on.inventoriedBMPs, pin: "orange", error: this.inventoriedBMPsLayer()?.error() ?? null }
        );
        return items;
    });

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    // Observables for async pipe
    treatmentBMP$!: Observable<TreatmentBMPDto>;
    delineationErrors$: Observable<TreatmentBMPDelineationErrorsDto>;
    parameterizationErrors$: Observable<TreatmentBMPParameterizationErrorsDto>;
    upstreamestBMPErrors$: Observable<TreatmentBMPUpstreamestErrorsDto>;
    customAttributes$: Observable<CustomAttributeDto[]>;
    treatmentBMPTypeCustomAttributeTypes$: Observable<TreatmentBMPTypeCustomAttributeTypeDto[]>;
    treatmentBMPImages$: Observable<TreatmentBMPImageDto[]>;
    treatmentBMPDocuments$: Observable<TreatmentBMPDocumentDto[]>;
    loadReducingResult$!: Observable<ProjectLoadReducingResultDto | null>;
    refreshTreatmentBMPDocumentsTrigger$: BehaviorSubject<void> = new BehaviorSubject<void>(undefined);
    hruCharacteristics$: Observable<HRUCharacteristicDto[]>;
    fieldVisits$: Observable<FieldVisitDto[]>;
    private fieldVisitsReload$ = new BehaviorSubject<void>(undefined);
    benchmarkAndThresholds$: Observable<TreatmentBMPBenchmarkAndThresholdWithObservationTypeDto[]>;
    fieldVisitColumnDefs: Array<ColDef>;

    imagesLoading = true;

    currentUser: PersonDto;
    // Placeholder properties for template bindings
    isAnonymousOrUnassigned = false;
    openRevisionRequest: RegionalSubbasinRevisionRequestDto = null;
    openRevisionRequestDetailUrl = "";
    currentPersonCanManage = false;
    currentPersonCanEdit = false;
    // NPT-1117: in-flight flags for the inventory verify / mark-provisional actions.
    isVerifying = false;
    isMarkingProvisional = false;
    // Sourced from TreatmentBMPType.IsAnalyzedInModelingModule via the BMP DTO. Gates the
    // "Modeled BMP Performance" panel. Distinct from `hasModelingAttributes` — a BMP type can
    // be modeled without exposing any user-configurable Modeling-purpose custom attributes.
    isAnalyzedInModelingModule = false;
    isSitkaAdmin = false;
    hasModelingAttributes = false;
    upstreamSectionExpanded = false;

    hruCharacteristicsSummaries: TreatmentBMPHRUCharacteristicsSummarySimpleDto[] = [];

    public WaterQualityManagementPlanModelingApproachEnum = WaterQualityManagementPlanModelingApproachEnum;
    public CustomAttributeTypePurposeEnum = CustomAttributeTypePurposeEnum;
    public TrashCaptureStatusTypeEnum = TrashCaptureStatusTypeEnum;
    public TreatmentBMPLifespanTypeEnum = TreatmentBMPLifespanTypeEnum;

    constructor(
        private treatmentBMPService: TreatmentBMPService,
        private treatmentBMPImageByTreatmentBMPService: TreatmentBMPImageByTreatmentBMPService,
        private treatmentBMPDocumentByTreatmentBMPService: TreatmentBMPDocumentByTreatmentBMPService,
        private treatmentBMPTypeService: TreatmentBMPTypeService,
        private utilityFunctionsService: UtilityFunctionsService,
        private groupByPipe: GroupByPipe,
        private sumPipe: SumPipe,
        private fundingEventByTreatmentBMPIDService: FundingEventByTreatmentBMPIDService,
        private dialogService: DialogService,
        private confirmService: ConfirmService,
        private alertService: AlertService,
        private authenticationService: AuthenticationService,
        private benchmarkAndThresholdService: TreatmentBMPBenchmarkAndThresholdService,
        private fieldVisitService: FieldVisitService,
        private router: Router,
        private viewContainerRef: ViewContainerRef
    ) {}

    // NPT-1117: restore the single-BMP inventory verification affordance (mirrors WQMP confirmPromote).
    async confirmVerifyInventory(treatmentBMP: TreatmentBMPDto): Promise<void> {
        const confirmed = await this.confirmService.confirm(
            {
                title: "Verify Inventory",
                message: `Verify the inventory for "${escapeHtml(treatmentBMP.TreatmentBMPName)}"? You will be recorded as the verifier as of today.`,
                buttonTextYes: "Verify Inventory",
                buttonTextNo: "Cancel",
                buttonClassYes: "btn-primary",
            },
            this.viewContainerRef
        );
        if (!confirmed) return;

        this.isVerifying = true;
        this.alertService.clearAlerts();
        this.treatmentBMPService
            .verifyInventoryTreatmentBMP(treatmentBMP.TreatmentBMPID)
            .pipe(finalize(() => (this.isVerifying = false)))
            .subscribe({
                next: () => {
                    this.alertService.pushAlert(new Alert("Inventory has been verified.", AlertContext.Success));
                    this.loadData();
                },
                error: (error: HttpErrorResponse) => {
                    this.alertService.pushAlert(new Alert(escapeHtml(error?.error?.detail ?? "There was an error verifying the inventory."), AlertContext.Danger));
                },
            });
    }

    async confirmMarkProvisional(treatmentBMP: TreatmentBMPDto): Promise<void> {
        const confirmed = await this.confirmService.confirm(
            {
                title: "Mark as Provisional",
                message: `Mark "${escapeHtml(treatmentBMP.TreatmentBMPName)}" as provisional? You can verify it again at any time.`,
                buttonTextYes: "Mark as Provisional",
                buttonTextNo: "Cancel",
                buttonClassYes: "btn-primary",
            },
            this.viewContainerRef
        );
        if (!confirmed) return;

        this.isMarkingProvisional = true;
        this.alertService.clearAlerts();
        this.treatmentBMPService
            .markProvisionalTreatmentBMP(treatmentBMP.TreatmentBMPID)
            .pipe(finalize(() => (this.isMarkingProvisional = false)))
            .subscribe({
                next: () => {
                    this.alertService.pushAlert(new Alert("Inventory has been marked as provisional.", AlertContext.Success));
                    this.loadData();
                },
                error: (error: HttpErrorResponse) => {
                    this.alertService.pushAlert(new Alert(escapeHtml(error?.error?.detail ?? "There was an error marking the inventory as provisional."), AlertContext.Danger));
                },
            });
    }

    ngOnInit(): void {
        this.fieldVisitColumnDefs = [
            this.utilityFunctionsService.createActionsColumnDef((params: any) => {
                const visit: FieldVisitDto = params.data;
                // Editable (still in progress or returned to edit) → workflow outlet; otherwise the
                // visit is wrapped up and "View" must go to the read-only detail page, not the
                // workflow (NPT-1061 item 6c). ActionLink renders an <a [routerLink]> so ctrl+click
                // opens it in a new tab.
                const editable = visit.FieldVisitStatusID === FieldVisitStatusEnum.InProgress
                    || visit.FieldVisitStatusID === FieldVisitStatusEnum.ReturnedToEdit;
                const actions: { ActionName: string; ActionIcon?: string; ActionLink?: string; ActionHandler?: () => void }[] = [
                    {
                        ActionName: editable ? "Continue" : "View",
                        ActionIcon: editable ? "fas fa-edit" : "fas fa-file-alt",
                        ActionLink: editable
                            ? `/field-visits/${visit.FieldVisitID}`
                            : `/field-visits/${visit.FieldVisitID}/view`,
                    },
                ];
                if (this.currentPersonCanManage) {
                    actions.push({
                        ActionName: "Delete",
                        ActionIcon: "fas fa-trash text-danger",
                        ActionHandler: () => this.deleteFieldVisit(params),
                    });
                }
                return actions;
            }),
            this.utilityFunctionsService.createDateColumnDef("Visit Date", "VisitDate", "MM/dd/yyyy"),
            this.utilityFunctionsService.createBasicColumnDef("Performed By", "PerformedByPersonName"),
            this.utilityFunctionsService.createBooleanColumnDef("Field Visit Verified", "IsFieldVisitVerified"),
            this.utilityFunctionsService.createBasicColumnDef("Field Visit Status", "FieldVisitStatusDisplayName"),
            this.utilityFunctionsService.createBasicColumnDef("Field Visit Type", "FieldVisitTypeDisplayName"),
            this.utilityFunctionsService.createBooleanColumnDef("Inventory Updated?", "InventoryUpdated"),
            this.utilityFunctionsService.createBooleanColumnDef("Required Attributes Entered?", "RequiredAttributesEntered"),
            this.buildAssessmentColumnDef("Initial Assessment?", "InitialAssessmentStatus", "TreatmentBMPAssessmentIDInitial"),
            this.utilityFunctionsService.createDecimalColumnDef("Initial Assessment Score", "AssessmentScoreInitial"),
            this.buildMaintenanceOccurredColumnDef(),
            this.buildAssessmentColumnDef("Post-Maintenance Assessment?", "PostMaintenanceAssessmentStatus", "TreatmentBMPAssessmentIDPM"),
            this.utilityFunctionsService.createDecimalColumnDef("Post-Maintenance Assessment Score", "AssessmentScorePM"),
        ];
        this.loadData();

        this.authenticationService.getCurrentUser().subscribe((user) => {
            this.currentUser = user;
            this.isAnonymousOrUnassigned = !user || user.RoleID == RoleEnum.Unassigned;
            this.isSitkaAdmin = user.RoleID == RoleEnum.SitkaAdmin;
            this.currentPersonCanManage = this.authenticationService.doesCurrentUserHaveJurisdictionManagePermission();
        });
    }

    ngOnChanges(changes: SimpleChanges): void {
        if (changes["treatmentBMPID"] && !changes["treatmentBMPID"].firstChange) {
            this.loadData();
        }
    }

    /** NPT-1056: mirror the Manager Dashboard's assessment column — the cell text comes from
     * the pre-computed status string (`Complete` / `In Progress` / `Not Performed`) and links
     * to the SPA assessment detail page when an ID is present. */
    private buildAssessmentColumnDef(headerName: string, statusField: keyof FieldVisitDto, idField: keyof FieldVisitDto): ColDef {
        return {
            headerName,
            valueGetter: (params) => {
                const visit = params.data as FieldVisitDto;
                return (visit?.[statusField] as string) ?? "Not Performed";
            },
            cellRenderer: (params: ICellRendererParams) => {
                const visit = params.data as FieldVisitDto;
                const text = (visit?.[statusField] as string) ?? "Not Performed";
                const assessmentID = visit?.[idField] as number | null | undefined;
                if (!assessmentID) return text;
                const a = document.createElement("a");
                a.href = `/treatment-bmp-assessments/${assessmentID}`;
                a.textContent = text;
                a.addEventListener("click", (e) => {
                    e.preventDefault();
                    this.router.navigate(["/treatment-bmp-assessments", assessmentID]);
                });
                return a;
            },
        };
    }

    private buildMaintenanceOccurredColumnDef(): ColDef {
        return {
            headerName: "Maintenance Occurred?",
            valueGetter: (params) => {
                const visit = params.data as FieldVisitDto;
                return visit?.MaintenanceOccurred ?? (visit?.MaintenanceRecordID != null ? "Performed" : "Not Performed");
            },
            cellRenderer: (params: ICellRendererParams) => {
                const visit = params.data as FieldVisitDto;
                const text = visit?.MaintenanceOccurred ?? (visit?.MaintenanceRecordID != null ? "Performed" : "Not Performed");
                if (!visit?.MaintenanceRecordID) return text;
                const a = document.createElement("a");
                a.href = `/maintenance-records/${visit.MaintenanceRecordID}`;
                a.textContent = text;
                a.addEventListener("click", (e) => {
                    e.preventDefault();
                    this.router.navigate(["/maintenance-records", visit!.MaintenanceRecordID]);
                });
                return a;
            },
        };
    }

    private loadData(): void {
        // Wire up funding events grid as observable
        this.fundingEvents$ = this.fundingEventByTreatmentBMPIDService.listFundingEventByTreatmentBMPID(this.treatmentBMPID);
        this.hruCharacteristics$ = this.treatmentBMPService.listHRUCharacteristicsTreatmentBMP(this.treatmentBMPID).pipe(
            tap((hruCharacteristics) => {
                const grouped = this.groupByPipe.transform(hruCharacteristics, "HRUCharacteristicLandUseCodeDisplayName");
                this.hruCharacteristicsSummaries = Object.entries(grouped).map(
                    ([key, value]) =>
                        new TreatmentBMPHRUCharacteristicsSummarySimpleDto({
                            Area: this.sumPipe.transform(value, "Area"),
                            ImperviousCover: this.sumPipe.transform(value, "ImperviousAcres"),
                            LandUse: key,
                        })
                );
            })
        );
        // Wire up field visits grid as observable
        this.fieldVisits$ = this.fieldVisitsReload$.pipe(
            switchMap(() => this.treatmentBMPService.fieldVisitGridJsonDataTreatmentBMP(this.treatmentBMPID))
        );
        this.benchmarkAndThresholds$ = this.benchmarkAndThresholdService.listWithObservationTypesTreatmentBMPBenchmarkAndThreshold(this.treatmentBMPID).pipe(
            tap((benchmarks) => (this.currentBenchmarks = benchmarks))
        );

        this.treatmentBMP$ = this.treatmentBMPService.getByIDTreatmentBMP(this.treatmentBMPID).pipe(
            tap((bmp) => {
                this.mapView.set(bmp ? buildTreatmentBmpMapView(bmp) : null);

                if (bmp && bmp.RegionalSubbasinRevisionRequests) {
                    this.openRevisionRequest = bmp.RegionalSubbasinRevisionRequests.find(
                        (r) => r.RegionalSubbasinRevisionRequestStatusID == RegionalSubbasinRevisionRequestStatusEnum.Open
                    );
                }

                // NPT-1104: per-BMP edit authorization computed server-side (mirrors [TreatmentBMPEditFeature]),
                // so an editor of a different jurisdiction never sees controls that would 403 on submit.
                this.currentPersonCanEdit = bmp?.CurrentPersonCanEdit ?? false;
                this.hasSettableBenchmarkAndThresholdValues = bmp?.HasSettableBenchmarkAndThresholdValues ?? false;
                this.canEditBenchmarkAndThresholds = this.currentPersonCanEdit && this.hasSettableBenchmarkAndThresholdValues;
                this.isAnalyzedInModelingModule = bmp?.IsAnalyzedInModelingModule ?? false;
            }),
            shareReplay(1)
        );

        this.delineationErrors$ = this.treatmentBMP$.pipe(switchMap((bmp) => this.treatmentBMPService.getDelineationErrorsTreatmentBMP(bmp.TreatmentBMPID)));
        this.parameterizationErrors$ = this.treatmentBMP$.pipe(switchMap((bmp) => this.treatmentBMPService.getParameterizationErrorsTreatmentBMP(bmp.TreatmentBMPID)));
        this.upstreamestBMPErrors$ = this.treatmentBMP$.pipe(
            switchMap((bmp) => this.treatmentBMPService.getUpstreamestErrorsTreatmentBMP(bmp.TreatmentBMPID)),
            shareReplay(1)
        );

        this.customAttributes$ = this.treatmentBMP$.pipe(switchMap((bmp) => this.treatmentBMPService.listCustomAttributesTreatmentBMP(bmp.TreatmentBMPID)));
        this.treatmentBMPTypeCustomAttributeTypes$ = this.treatmentBMP$.pipe(
            switchMap((bmp) =>
                this.treatmentBMPTypeService.listCustomAttributeTypesTreatmentBMPType(bmp.TreatmentBMPTypeID).pipe(
                    tap((attributes) => {
                        this.hasModelingAttributes =
                            Array.isArray(attributes) &&
                            attributes.some((attr) => attr.CustomAttributeType?.CustomAttributeTypePurposeID === CustomAttributeTypePurposeEnum.Modeling);
                    })
                )
            )
        );

        this.treatmentBMPImages$ = this.treatmentBMPImageByTreatmentBMPService.listForCarouselTreatmentBMPImageByTreatmentBMP(this.treatmentBMPID).pipe(
            tap({
                next: () => {
                    this.imagesLoading = false;
                },
                error: () => {
                    this.imagesLoading = false;
                },
                complete: () => {
                    this.imagesLoading = false;
                },
            })
        );

        this.treatmentBMPDocuments$ = this.refreshTreatmentBMPDocumentsTrigger$.pipe(
            switchMap(() => this.treatmentBMPDocumentByTreatmentBMPService.listTreatmentBMPDocumentByTreatmentBMP(this.treatmentBMPID))
        );

        // NPT-1068: Modeled BMP Performance source. Endpoint returns 200 with a null body when
        // Nereid hasn't produced a non-baseline result yet, so the async pipe just sees null and
        // the template falls back to the "missing fields" / "not modeled" message.
        this.loadReducingResult$ = this.treatmentBMPService.getLoadReducingResultTreatmentBMP(this.treatmentBMPID);

        this.refreshTreatmentBMPDocumentsTrigger$.next();
    }

    openUpdateTypeModal(treatmentBMP: TreatmentBMPDto): void {
        this.dialogService
            .open(TreatmentBmpUpdateTypeModalComponent, {
                data: {
                    treatmentBMPID: this.treatmentBMPID,
                    currentTreatmentBMPTypeID: treatmentBMP.TreatmentBMPTypeID,
                    treatmentBMPName: treatmentBMP.TreatmentBMPName,
                    currentTreatmentBMPTypeName: treatmentBMP.TreatmentBMPTypeName,
                    treatmentBMPAssessmentCount: treatmentBMP.TreatmentBMPAssessmentCount,
                } as TreatmentBmpUpdateTypeModalContext,
            })
            .afterClosed$.subscribe((result) => {
                if (result) {
                    this.loadData();
                    this.alertService.pushAlert(new Alert("BMP type updated successfully.", AlertContext.Success));
                }
            });
    }

    openEditUpstreamBMPModal(treatmentBMP: TreatmentBMPDto): void {
        this.dialogService
            .open(TreatmentBmpUpdateUpstreamBmpModalComponent, {
                data: { treatmentBMPID: this.treatmentBMPID, currentUpstreamBMPID: treatmentBMP?.UpstreamBMPID } as TreatmentBmpUpdateUpstreamBmpModalContext,
            })
            .afterClosed$.subscribe((result) => {
                if (result) {
                    this.loadData();
                    this.alertService.pushAlert(new Alert("Upstream BMP updated successfully.", AlertContext.Success));
                }
            });
    }

    private deleteFieldVisit(params: any): void {
        const visit: FieldVisitDto = params.data;
        this.confirmService
            .confirm({
                title: "Delete Field Visit",
                message: `<p>You are about to delete the field visit dated ${new Date(visit.VisitDate).toLocaleDateString()}.</p><p>This will also delete the assessment(s) and maintenance record associated with this visit.</p><p>Are you sure you wish to proceed?</p>`,
                buttonClassYes: "btn btn-danger",
                buttonTextYes: "Delete",
                buttonTextNo: "Cancel",
            })
            .then((confirmed) => {
                if (!confirmed) return;
                this.fieldVisitService.deleteFieldVisit(visit.FieldVisitID).subscribe(() => {
                    this.alertService.pushAlert(new Alert("Field Visit deleted.", AlertContext.Success));
                    params.api.applyTransaction({ remove: [visit] });
                    this.fieldVisitsReload$.next();
                });
            });
    }

    openBeginFieldVisitModal(): void {
        this.fieldVisitService.getInProgressForTreatmentBMPFieldVisit(this.treatmentBMPID).subscribe((inProgress) => {
            this.dialogService
                .open(BeginFieldVisitModalComponent, {
                    data: {
                        treatmentBMPID: this.treatmentBMPID,
                        inProgressFieldVisit: inProgress ?? null,
                    } as BeginFieldVisitModalContext,
                })
                .afterClosed$.subscribe((result) => {
                    if (result) {
                        this.router.navigate(["/field-visits", result.FieldVisitID]);
                    }
                });
        });
    }

    openAddFundingEventModal(): void {
        this.dialogService
            .open(FundingEventModalComponent, {
                data: { treatmentBMPID: this.treatmentBMPID } as FundingEventModalContext,
            })
            .afterClosed$.subscribe((result) => {
                if (result) {
                    this.loadData();
                }
            });
    }

    openEditFundingEventModal(fundingEvent: FundingEventDto): void {
        this.dialogService
            .open(FundingEventModalComponent, {
                data: { treatmentBMPID: this.treatmentBMPID, editData: fundingEvent } as FundingEventModalContext,
            })
            .afterClosed$.subscribe((result) => {
                if (result) this.loadData();
            });
    }

    confirmDeleteFundingEvent(fundingEvent: FundingEventDto): void {
        this.confirmService
            .confirm({
                buttonClassYes: "btn-danger",
                buttonTextYes: "Delete",
                buttonTextNo: "Cancel",
                title: "Delete Funding Event",
                message: `<p>Are you sure you want to delete the Funding Event '<strong>${escapeHtml(fundingEvent.DisplayName ?? "")}</strong>'?</p>`,
            })
            .then((confirmed) => {
                if (confirmed) {
                    this.fundingEventByTreatmentBMPIDService.deleteFundingEventByTreatmentBMPID(this.treatmentBMPID, fundingEvent.FundingEventID).subscribe(() => this.loadData());
                }
            });
    }

    confirmRefreshLandUse(treatmentBMP: TreatmentBMPDto): void {
        this.confirmService
            .confirm({
                buttonClassYes: "btn-primary",
                buttonTextYes: "Refresh Land Use",
                buttonTextNo: "Cancel",
                title: "Refresh Land Use",
                message: `<p>Are you sure you want to refresh the Land Use Area for '${escapeHtml(treatmentBMP.TreatmentBMPName ?? "")}' treatment BMP?</p>`,
            })
            .then((confirmed) => {
                if (confirmed) {
                    this.treatmentBMPService.queueRefreshLandUseTreatmentBMP(treatmentBMP.TreatmentBMPID).subscribe(() => {
                        this.alertService.pushAlert(
                            new Alert(
                                `Successfully queued a Land Use refresh for the Treatment BMP ${treatmentBMP.TreatmentBMPName}. It will run in the background, please check back later to view the results.`,
                                AlertContext.Success
                            )
                        );
                    });
                }
            });
    }

    canEditBenchmarkAndThresholds = false;
    hasSettableBenchmarkAndThresholdValues = false;
    currentBenchmarks: TreatmentBMPBenchmarkAndThresholdWithObservationTypeDto[] = [];

    openEditBenchmarkAndThresholdsModal(benchmarks: TreatmentBMPBenchmarkAndThresholdWithObservationTypeDto[]): void {
        const dialogRef = this.dialogService.open(TreatmentBmpBenchmarkThresholdModalComponent, {
            size: "lg",
            data: {
                treatmentBMPID: this.treatmentBMPID,
                benchmarks: benchmarks,
            } as TreatmentBmpBenchmarkThresholdModalContext,
        });
        dialogRef.afterClosed$.subscribe((result) => {
            if (result) {
                this.loadData();
            }
        });
    }

    getFundingEventTotal(fundingEvent: FundingEventDto): number {
        if (!fundingEvent.FundingEventFundingSources) return 0;
        return fundingEvent.FundingEventFundingSources.reduce((acc, s) => acc + (s.Amount || 0), 0);
    }
    openDocumentUploadModal(): void {
        const dialogRef = this.dialogService.open(FileUploadModalComponent, {
            data: {},
            size: "sm",
        });

        dialogRef.afterClosed$.subscribe((result: IFileResourceUpload) => {
            if (result) {
                this.uploadDocument(result);
            }
        });
    }

    uploadDocument(fileResource: IFileResourceUpload): void {
        this.treatmentBMPDocumentByTreatmentBMPService
            .createTreatmentBMPDocumentByTreatmentBMP(this.treatmentBMPID, fileResource.File, fileResource.DocumentDescription)
            .subscribe({
                next: () => {
                    this.alertService.pushAlert(new Alert("Successfully uploaded document.", AlertContext.Success));
                    this.refreshTreatmentBMPDocumentsTrigger$.next();
                },
                // Surface server-side validation failures (e.g. unsupported file type / oversized
                // file) instead of swallowing the 400 and leaving the user with no feedback.
                error: (err: HttpErrorResponse) => {
                    const raw = err?.error?.detail ?? err?.error?.title ?? err?.error ?? "There was an error uploading the document.";
                    this.alertService.pushAlert(new Alert(escapeHtml(typeof raw === "string" ? raw : "There was an error uploading the document."), AlertContext.Danger));
                },
            });
    }

    onDocumentUpdated(fileResource: any): void {
        let updateDto = {
            Description: fileResource.DocumentDescription,
        } as TreatmentBMPDocumentUpdateDto;

        this.treatmentBMPDocumentByTreatmentBMPService
            .updateTreatmentBMPDocumentByTreatmentBMP(this.treatmentBMPID, fileResource.FileResource.TreatmentBMPDocumentID!, updateDto)
            .subscribe(() => {
                this.alertService.pushAlert(new Alert("Successfully updated document.", AlertContext.Success));
                this.refreshTreatmentBMPDocumentsTrigger$.next();
            });
    }

    onDocumentDeleted(treatmentBMPDocument: TreatmentBMPDocumentDto): void {
        this.treatmentBMPDocumentByTreatmentBMPService.deleteTreatmentBMPDocumentByTreatmentBMP(this.treatmentBMPID, treatmentBMPDocument.TreatmentBMPDocumentID).subscribe(() => {
            this.alertService.pushAlert(new Alert("Successfully deleted document.", AlertContext.Success));
            this.refreshTreatmentBMPDocumentsTrigger$.next();
        });
    }

    /**
     * NPT-1068: Sitka-admin "Latest Nereid Request" / "Latest Nereid Response" downloads on the
     * Modeled BMP Performance panel. Fetches the BMP's most-recent NereidLog content via the
     * API and triggers a browser blob download, matching the legacy MVC pattern.
     */
    public downloadLatestNereidLog(which: "request" | "response"): void {
        this.treatmentBMPService.getLatestNereidLogTreatmentBMP(this.treatmentBMPID).subscribe({
            next: (log: TreatmentBMPNereidLogContentDto | null) => {
                if (!log) {
                    this.alertService.pushAlert(new Alert("No Nereid log found for this BMP yet.", AlertContext.Warning, true));
                    return;
                }
                const content = which === "request" ? log.NereidRequest : log.NereidResponse;
                if (!content) {
                    this.alertService.pushAlert(new Alert(`No Nereid ${which} content available for this BMP yet.`, AlertContext.Warning, true));
                    return;
                }
                const blob = new Blob([content], { type: "application/json" });
                const url = window.URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = `nereid${which === "request" ? "Request" : "Response"}_BMP${this.treatmentBMPID}.json`;
                a.click();
                window.URL.revokeObjectURL(url);
            },
            error: () => {
                // Endpoint returns 200 + null body in the no-log case, so we only hit this on a
                // real failure (auth expiry, network drop, 5xx). Don't leave the user wondering.
                this.alertService.pushAlert(
                    new Alert(`Could not download the latest Nereid ${which}. Please try again or contact support.`, AlertContext.Danger, true)
                );
            },
        });
    }
}
