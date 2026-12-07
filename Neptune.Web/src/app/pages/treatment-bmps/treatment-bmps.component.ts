import { Component, computed, signal, viewChild } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { Router, RouterModule } from "@angular/router";
import { DialogService } from "@ngneat/dialog";
import { environment } from "src/environments/environment";
import { saveBlobResponse } from "src/app/shared/helpers/download-file";
import { ConfirmService } from "src/app/shared/services/confirm/confirm.service";
import { AlertService } from "src/app/shared/services/alert.service";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { boundsOfBoundingBox, MapBounds } from "src/app/shared/components/map/map-bounds";
import { MapGridComponent } from "src/app/shared/components/map/map-grid/map-grid.component";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { MapMyLocationComponent } from "src/app/shared/components/map/map-my-location/map-my-location.component";
import { MapPointClusterLayerComponent } from "src/app/shared/components/map/map-point-cluster-layer/map-point-cluster-layer.component";
import { MapRasterLayerComponent } from "src/app/shared/components/map/map-raster-layer/map-raster-layer.component";
import { OC_STORMWATER_NETWORK_LEGEND_IMAGE, OC_STORMWATER_NETWORK_TILE_SIZE, OC_STORMWATER_NETWORK_TILES } from "src/app/shared/components/map/map-raster-sources";
import { treatmentBMPPinLabel, treatmentBMPPopupContent } from "src/app/shared/components/map/map-treatment-bmp-popup";
import { ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { treatmentBMPPins } from "src/app/pages/treatment-bmps/treatment-bmp-pins";
import { ColDef } from "ag-grid-community";
import { BehaviorSubject, catchError, combineLatest, map, Observable, of, shareReplay, tap } from "rxjs";
import { TreatmentBMPService } from "src/app/shared/generated/api/treatment-bmp.service";
import { FieldVisitService } from "src/app/shared/generated/api/field-visit.service";
import { UtilityFunctionsService } from "src/app/services/utility-functions.service";
import { AuthenticationService } from "src/app/services/authentication.service";
import { AsyncPipe } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { NgSelectModule } from "@ng-select/ng-select";
import { LoadingDirective } from "src/app/shared/directives/loading.directive";
import { StormwaterJurisdictionService } from "src/app/shared/generated/api/stormwater-jurisdiction.service";
import { NeptunePageTypeEnum } from "src/app/shared/generated/enum/neptune-page-type-enum";
import { TreatmentBMPGridDto } from "src/app/shared/generated/model/treatment-bmp-grid-dto";
import {
    BeginFieldVisitModalComponent,
    BeginFieldVisitModalContext,
} from "./treatment-bmp-detail/begin-field-visit-modal/begin-field-visit-modal.component";

interface FilterOption {
    ID: number;
    Name: string;
}

@Component({
    selector: "treatment-bmps",
    standalone: true,
    imports: [
        PageHeaderComponent,
        AlertDisplayComponent,
        MapGridComponent,
        MapLayerComponent,
        MapLayerPanelComponent,
        MapMyLocationComponent,
        MapPointClusterLayerComponent,
        MapRasterLayerComponent,
        AsyncPipe,
        LoadingDirective,
        RouterModule,
        FormsModule,
        NgSelectModule,
    ],
    templateUrl: "./treatment-bmps.component.html",
    styleUrl: "./treatment-bmps.component.scss",
})
export class TreatmentBmpsComponent {
    public readonly MapLayerKey = MapLayerKey;
    public treatmentBmps$: Observable<TreatmentBMPGridDto[]>;
    public filteredTreatmentBmps$: Observable<TreatmentBMPGridDto[]>;
    public columnDefs: ColDef[];
    public isLoading = true;
    public customRichTextTypeID = NeptunePageTypeEnum.TreatmentBMP;

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    /** Where the map opens: the jurisdictions the user can see. */
    public mapBounds$: Observable<MapBounds>;
    /** The BMPs the filter bar leaves, as pins. The grid lists the same BMPs. */
    public treatmentBMPPins$: Observable<GeoJSON.FeatureCollection>;
    public readonly pinLabel = treatmentBMPPinLabel;
    /** A BMP's page opens in this tab, as its name in the grid does. */
    public readonly popupContent = (properties: Record<string, unknown>): HTMLElement => treatmentBMPPopupContent(properties, false);
    public readonly stormwaterNetworkTiles = OC_STORMWATER_NETWORK_TILES;
    public readonly stormwaterNetworkTileSize = OC_STORMWATER_NETWORK_TILE_SIZE;
    /** The BMPs are on when the page opens; the reference layers are there to switch on. */
    public readonly mapLayersOn = signal({ treatmentBMPs: true, regionalSubbasins: false, stormwaterNetwork: false, jurisdictions: false });
    private readonly regionalSubbasinsLayer = viewChild<MapLayerComponent>("regionalSubbasinsLayer");
    private readonly jurisdictionsLayer = viewChild<MapLayerComponent>("jurisdictionsLayer");
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.mapLayersOn();
        return [
            { key: "treatmentBMPs", title: "Treatment BMPs", visible: on.treatmentBMPs, pin: "orange" },
            panelItemForMapLayer("regionalSubbasins", MapLayerKey.RegionalSubbasins, "regionalSubbasin", on.regionalSubbasins, this.regionalSubbasinsLayer()),
            { key: "stormwaterNetwork", title: "Stormwater Network", visible: on.stormwaterNetwork, legendImageUrl: OC_STORMWATER_NETWORK_LEGEND_IMAGE },
            panelItemForMapLayer("jurisdictions", MapLayerKey.Jurisdictions, "jurisdictionOrange", on.jurisdictions, this.jurisdictionsLayer()),
        ];
    });

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    // Gates the "+ Create New Treatment BMP" button — hidden from anonymous/unassigned (NPT-1094). Driven off
    // getCurrentUser() + async pipe so it reflects the resolved user even if Auth0 / people/me finishes after
    // first render (zoneless: a once-computed boolean could leave the button hidden for an editor until reload).
    public currentPersonCanEdit$: Observable<boolean>;

    // Find-a-BMP filter bar: empty selection = show all. Drives both the grid rowData and the map markers.
    public selectedTypeIDs: number[] = [];
    public selectedJurisdictionIDs: number[] = [];
    private filter$ = new BehaviorSubject<{ typeIDs: number[]; jurisdictionIDs: number[] }>({ typeIDs: [], jurisdictionIDs: [] });
    public typeOptions$: Observable<FilterOption[]>;
    public jurisdictionOptions$: Observable<FilterOption[]>;

    constructor(
        private treatmentBMPService: TreatmentBMPService,
        private fieldVisitService: FieldVisitService,
        private utilityFunctionsService: UtilityFunctionsService,
        private stormwaterJurisdictionService: StormwaterJurisdictionService,
        private authenticationService: AuthenticationService,
        private dialogService: DialogService,
        private router: Router,
        private confirmService: ConfirmService,
        private alertService: AlertService,
        private httpClient: HttpClient
    ) {}

    public isDownloadingGdb = signal(false);

    // NPT-943: reuse the existing Data Hub BMP GDB endpoint (whole inventory the user can see).
    public downloadGdb(): void {
        this.isDownloadingGdb.set(true);
        this.httpClient
            .get(`${environment.mainAppApiUrl}/treatment-bmps/download-gdb`, { responseType: "blob", observe: "response" })
            .subscribe({
                next: (response) => {
                    this.isDownloadingGdb.set(false);
                    saveBlobResponse(response, "TreatmentBMPs_Export.zip");
                },
                error: () => {
                    this.isDownloadingGdb.set(false);
                    this.alertService.pushAlert(new Alert("Failed to build the BMP geodatabase export.", AlertContext.Danger, true));
                },
            });
    }

    ngOnInit(): void {
        this.currentPersonCanEdit$ = this.authenticationService
            .getCurrentUser()
            .pipe(
                map(() => this.authenticationService.doesCurrentUserHaveJurisdictionEditPermission()),
                shareReplay(1)
            );
        const canEdit = this.authenticationService.doesCurrentUserHaveJurisdictionEditPermission();
        const isAnonymousOrUnassigned = this.authenticationService.isCurrentUserAnonymousOrUnassigned();
        const columnDefs: ColDef[] = [
            this.utilityFunctionsService.createActionsColumnDef((params: any) => {
                const actions: { ActionName: string; ActionIcon?: string; ActionHandler: () => void }[] = [
                    {
                        ActionName: "View",
                        ActionIcon: "fas fa-file-alt",
                        ActionHandler: () => this.router.navigate(["/treatment-bmps", params.data.TreatmentBMPID]),
                    },
                ];
                if (canEdit) {
                    actions.push({
                        ActionName: "Start Field Visit",
                        ActionIcon: "fas fa-clipboard-check",
                        ActionHandler: () => this.openBeginFieldVisitModal(params.data.TreatmentBMPID),
                    });
                    actions.push({
                        ActionName: "Delete",
                        ActionIcon: "fas fa-trash text-danger",
                        ActionHandler: () => this.deleteModal(params),
                    });
                }
                return actions;
            }),
            this.utilityFunctionsService.createLinkColumnDef("Name", "TreatmentBMPName", "TreatmentBMPID", {
                InRouterLink: "/treatment-bmps/",
                FieldDefinitionType: "TreatmentBMP",
                FieldDefinitionLabelOverride: "Name",
            }),
            this.utilityFunctionsService.createLinkColumnDef("Jurisdiction", "StormwaterJurisdictionName", "StormwaterJurisdictionID", {
                InRouterLink: "/jurisdictions/",
                FieldDefinitionType: "Jurisdiction",
                UseCustomDropdownFilter: true,
            }),
            this.utilityFunctionsService.createLinkColumnDef("WQMP Name", "WaterQualityManagementPlanName", "WaterQualityManagementPlanID", {
                InRouterLink: "/water-quality-management-plans/",
            }),
            this.utilityFunctionsService.createBasicColumnDef("Owner Organization", "OwnerOrganizationName", { UseCustomDropdownFilter: true }),
            this.utilityFunctionsService.createBasicColumnDef("Type", "TreatmentBMPTypeName", {
                FieldDefinitionType: "TreatmentBMPType",
                FieldDefinitionLabelOverride: "Type",
                UseCustomDropdownFilter: true,
            }),
            // NPT-1116: Verified/Provisional inventory status. Hidden from anonymous/unassigned users by the
            // publicHeaders filter below (not in that allow-list), and null-served to them by the API.
            this.utilityFunctionsService.createBasicColumnDef("Status", "InventoryStatus", { UseCustomDropdownFilter: true }),
            this.utilityFunctionsService.createBasicColumnDef("Year Built", "YearBuilt"),
            this.utilityFunctionsService.createDateColumnDef("Last Assessment Date", "LatestAssessmentDate", "MM/dd/yyyy"),
            this.utilityFunctionsService.createBasicColumnDef("Last Assessed Score", "LatestAssessmentScore"),
            this.utilityFunctionsService.createDecimalColumnDef("# of Assessments", "NumberOfAssessments", { DecimalPlacesToDisplay: 0 }),
            this.utilityFunctionsService.createDateColumnDef("Last Maintenance Date", "LatestMaintenanceDate", "MM/dd/yyyy"),
            this.utilityFunctionsService.createDecimalColumnDef("# of Maintenance Events", "NumberOfMaintenanceRecords", { DecimalPlacesToDisplay: 0 }),
            this.utilityFunctionsService.createBooleanColumnDef("Benchmark and Threshold Set?", "BenchmarkAndThresholdSet", { UseCustomDropdownFilter: true }),
            this.utilityFunctionsService.createBasicColumnDef("Required Lifespan of Installation", "TreatmentBMPLifespanTypeDisplayName", { UseCustomDropdownFilter: true }),
            this.utilityFunctionsService.createDateColumnDef("Lifespan End Date (if Fixed End Date)", "TreatmentBMPLifespanEndDate", "MM/dd/yyyy", { IgnoreLocalTimezone: true }),
            this.utilityFunctionsService.createBasicColumnDef("Required Field Visits/Year", "RequiredFieldVisitsPerYear"),
            this.utilityFunctionsService.createBasicColumnDef("Required Post-Storm Field Visits/Year", "RequiredPostStormFieldVisitsPerYear"),
            this.utilityFunctionsService.createBasicColumnDef("Sizing Basis", "SizingBasisTypeDisplayName", { UseCustomDropdownFilter: true }),
            this.utilityFunctionsService.createBasicColumnDef("Trash Capture Status", "TrashCaptureStatusTypeDisplayName", { UseCustomDropdownFilter: true }),
            this.utilityFunctionsService.createBasicColumnDef("Trash Capture Effectiveness (%)", "TrashCaptureEffectiveness"),
            this.utilityFunctionsService.createBasicColumnDef("Delineation Type", "DelineationTypeDisplayName", { UseCustomDropdownFilter: true }),
            // NPT-1061: Notes was previously mid-grid and dominated visible width on rows with long
            // entries. Moved to the far right + capped at 300px. Kept on a single line (truncated
            // with an ellipsis) rather than wrapping with autoHeight — wrapping grew rows unbounded
            // and made tall, uneven rows. The grid's default tooltipValueGetter shows the full note
            // on hover, so nothing is lost.
            {
                ...this.utilityFunctionsService.createBasicColumnDef("Notes", "Notes"),
                maxWidth: 300,
            },
        ];
        // NPT-1079: public (anonymous) + unassigned users see only the fields the legacy "Find a
        // BMP" map exposed — Name, Type, WQMP Name, Jurisdiction, and Notes. Hide the actions column
        // and all operational columns (assessments, maintenance, lifespan, sizing, trash, owner).
        const publicHeaders = new Set(["Name", "Type", "WQMP Name", "Jurisdiction", "Notes"]);
        this.columnDefs = isAnonymousOrUnassigned ? columnDefs.filter((c) => publicHeaders.has(c.headerName as string)) : columnDefs;

        this.treatmentBmps$ = this.treatmentBMPService
            .listTreatmentBMP()
            .pipe(
                tap(() => (this.isLoading = false)),
                shareReplay({ bufferSize: 1, refCount: true })
            );

        this.filteredTreatmentBmps$ = combineLatest([this.treatmentBmps$, this.filter$]).pipe(
            map(([bmps, f]) =>
                bmps.filter(
                    (b) =>
                        (f.typeIDs.length === 0 || f.typeIDs.includes(b.TreatmentBMPTypeID)) &&
                        (f.jurisdictionIDs.length === 0 || f.jurisdictionIDs.includes(b.StormwaterJurisdictionID))
                )
            ),
            shareReplay({ bufferSize: 1, refCount: true })
        );

        // Derive the dropdown options from the loaded data so they always match what's shown.
        this.typeOptions$ = this.treatmentBmps$.pipe(
            map((bmps) => this.distinctOptions(bmps, (b) => b.TreatmentBMPTypeID, (b) => b.TreatmentBMPTypeName))
        );
        this.jurisdictionOptions$ = this.treatmentBmps$.pipe(
            map((bmps) => this.distinctOptions(bmps, (b) => b.StormwaterJurisdictionID, (b) => b.StormwaterJurisdictionName))
        );

        this.treatmentBMPPins$ = this.filteredTreatmentBmps$.pipe(map((bmps) => treatmentBMPPins(bmps)));

        // The grid waits for this, so a failed read opens the map on the county and does not leave the page empty.
        this.mapBounds$ = this.stormwaterJurisdictionService.getBoundingBoxStormwaterJurisdiction().pipe(
            map((boundingBox) => boundsOfBoundingBox(boundingBox) ?? ORANGE_COUNTY_BOUNDS),
            catchError(() => of(ORANGE_COUNTY_BOUNDS))
        );
    }

    private distinctOptions(bmps: TreatmentBMPGridDto[], idSelector: (b: TreatmentBMPGridDto) => number, nameSelector: (b: TreatmentBMPGridDto) => string): FilterOption[] {
        const byID = new Map<number, string>();
        bmps.forEach((b) => {
            const id = idSelector(b);
            if (id != null && !byID.has(id)) {
                byID.set(id, nameSelector(b));
            }
        });
        return Array.from(byID, ([ID, Name]) => ({ ID, Name })).sort((a, b) => (a.Name ?? "").localeCompare(b.Name ?? ""));
    }

    onFilterChange(): void {
        // ng-select sets the model to null when the clear-all (x) button is used; normalize to []
        // and clone so the emitted filter state stays immutable and the length checks never throw.
        this.filter$.next({
            typeIDs: [...(this.selectedTypeIDs ?? [])],
            jurisdictionIDs: [...(this.selectedJurisdictionIDs ?? [])],
        });
    }

    private openBeginFieldVisitModal(treatmentBMPID: number): void {
        // Mirror treatment-bmp-detail.openBeginFieldVisitModal: pre-fetch the in-progress visit so
        // the modal renders the Continue/New radio when one already exists.
        this.fieldVisitService.getInProgressForTreatmentBMPFieldVisit(treatmentBMPID).subscribe((inProgress) => {
            this.dialogService
                .open(BeginFieldVisitModalComponent, {
                    data: {
                        treatmentBMPID,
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

    private deleteModal(params: any) {
        const confirmOptions = {
            title: "Delete BMP",
            message: `<p>You are about to delete ${params.data.TreatmentBMPName ?? "this BMP"}.</p><p>Are you sure you wish to proceed?</p>`,
            buttonClassYes: "btn btn-danger",
            buttonTextYes: "Delete",
            buttonTextNo: "Cancel",
        };
        this.confirmService.confirm(confirmOptions).then((confirmed) => {
            if (confirmed) {
                this.treatmentBMPService.deleteTreatmentBMP(params.data.TreatmentBMPID).subscribe(() => {
                    this.alertService.pushAlert(new Alert("Successfully deleted BMP", AlertContext.Success));
                    params.api.applyTransaction({ remove: [params.data] });
                });
            }
        });
    }
}
