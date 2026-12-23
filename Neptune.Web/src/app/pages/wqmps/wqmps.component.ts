import { AsyncPipe } from "@angular/common";
import { Component, computed, signal, viewChild, ViewChild } from "@angular/core";
import type { FilterSpecification } from "maplibre-gl";
import { HttpClient } from "@angular/common/http";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { environment } from "src/environments/environment";
import { saveBlobResponse } from "src/app/shared/helpers/download-file";
import { ColDef } from "ag-grid-community";
import { BehaviorSubject, map, Observable, shareReplay, switchMap, tap } from "rxjs";
import { DialogService } from "@ngneat/dialog";
import { AuthenticationService } from "src/app/services/authentication.service";
import { UtilityFunctionsService } from "src/app/services/utility-functions.service";
import { AlertService } from "src/app/shared/services/alert.service";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { boundsOfBoundingBox, MapBounds } from "src/app/shared/components/map/map-bounds";
import { MapGridComponent, MapGridSelection } from "src/app/shared/components/map/map-grid/map-grid.component";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapLayerFeaturesComponent } from "src/app/shared/components/map/map-layer-features/map-layer-features.component";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { highlightStyleLayers, keepIDsFilter } from "src/app/shared/components/map/map-layer-styles";
import { ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { WaterQualityManagementPlanService } from "src/app/shared/generated/api/water-quality-management-plan.service";
import { WaterQualityManagementPlanGridDto } from "src/app/shared/generated/model/water-quality-management-plan-grid-dto";
import { StormwaterJurisdictionService } from "src/app/shared/generated/api/stormwater-jurisdiction.service";
import { DropdownToggleDirective } from "src/app/shared/directives/dropdown-toggle.directive";
import { WqmpModalComponent } from "./wqmp-modal/wqmp-modal.component";
import { WqmpUploadModalComponent } from "./wqmp-upload-modal/wqmp-upload-modal.component";
import { NeptunePageTypeEnum } from "src/app/shared/generated/enum/neptune-page-type-enum";
import { QuickBMPGridDto } from "src/app/shared/generated/model/quick-bmp-grid-dto";
import { NeptuneGridComponent } from "src/app/shared/components/neptune-grid/neptune-grid.component";
import { BtnGroupRadioInputComponent, IBtnGroupRadioInputOption } from "src/app/shared/components/inputs/btn-group-radio-input/btn-group-radio-input.component";

type ActiveTab = "wqmps" | "simple-bmps";

@Component({
    selector: "wqmps",
    standalone: true,
    imports: [
        PageHeaderComponent,
        AlertDisplayComponent,
        MapGridComponent,
        MapLayerComponent,
        MapLayerFeaturesComponent,
        MapLayerPanelComponent,
        NeptuneGridComponent,
        BtnGroupRadioInputComponent,
        AsyncPipe,
        DropdownToggleDirective,
        RouterLink,
    ],
    templateUrl: "./wqmps.component.html",
    styleUrl: "./wqmps.component.scss",
})
export class WqmpsComponent {
    public readonly MapLayerKey = MapLayerKey;
    public customRichTextTypeID = NeptunePageTypeEnum.WaterQualityMaintenancePlan;
    public wqmps$: Observable<WaterQualityManagementPlanGridDto[]>;
    public columnDefs$: Observable<ColDef[]>;
    public isLoading = true;
    /** Where the map opens: the jurisdictions the user can see. */
    public mapBounds$: Observable<MapBounds>;

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    /** The jurisdictions whose WQMPs the map shows; undefined shows them all (an admin, or someone not signed in). */
    public readonly wqmpJurisdictionIDs = signal<number[] | undefined>(undefined);
    /** The WQMP layer holds every plan; this keeps the ones in the jurisdictions the grid lists. */
    public readonly wqmpsFilter = computed<FilterSpecification | null>(() => keepIDsFilter("StormwaterJurisdictionID", this.wqmpJurisdictionIDs()));
    public readonly selectedStyleLayers = highlightStyleLayers();
    /** The plans are on when the page opens; the reference layers are there to switch on. */
    public readonly mapLayersOn = signal({ wqmps: true, parcels: false, delineations: false, jurisdictions: false });
    private readonly wqmpsLayer = viewChild<MapLayerComponent>("wqmpsLayer");
    private readonly parcelsLayer = viewChild<MapLayerComponent>("parcelsLayer");
    private readonly delineationsLayer = viewChild<MapLayerComponent>("delineationsLayer");
    private readonly jurisdictionsLayer = viewChild<MapLayerComponent>("jurisdictionsLayer");
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.mapLayersOn();
        return [
            panelItemForMapLayer("wqmps", MapLayerKey.WaterQualityManagementPlans, "wqmp", on.wqmps, this.wqmpsLayer()),
            panelItemForMapLayer("parcels", MapLayerKey.Parcels, "parcel", on.parcels, this.parcelsLayer()),
            panelItemForMapLayer("delineations", MapLayerKey.Delineations, "delineationVerified", on.delineations, this.delineationsLayer()),
            panelItemForMapLayer("jurisdictions", MapLayerKey.Jurisdictions, "jurisdictionOrange", on.jurisdictions, this.jurisdictionsLayer()),
        ];
    });

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    public currentPersonCanEdit$: Observable<boolean>;
    public isDownloadingGdb = signal(false);
    public quickBMPs$: Observable<QuickBMPGridDto[]>;
    public quickBMPColumnDefs: ColDef[];

    /** NPT-1137: tabs are sync'd to a `?tab=` query param so refresh and back-button preserve the user's view. */
    public activeTab: ActiveTab = "wqmps";
    public tabOptions: IBtnGroupRadioInputOption[] = [
        { label: "Water Quality Management Plans", value: "wqmps" },
        { label: "Simple BMPs", value: "simple-bmps" },
    ];

    // BtnGroupRadioInputComponent matches `[default]` against the option label, not its value (NPT-984).
    public get activeTabLabel(): string {
        return this.tabOptions.find((o) => o.value === this.activeTab)?.label ?? "";
    }

    @ViewChild(MapGridComponent) private hybridGrid: MapGridComponent;
    private wqmps: WaterQualityManagementPlanGridDto[] = [];
    private reload$ = new BehaviorSubject<void>(undefined);
    private static NO_BOUNDARY_ALERT = "WqmpNoBoundary";

    constructor(
        private waterQualityManagementPlanService: WaterQualityManagementPlanService,
        private stormwaterJurisdictionService: StormwaterJurisdictionService,
        private authenticationService: AuthenticationService,
        private utilityFunctionsService: UtilityFunctionsService,
        private alertService: AlertService,
        private dialogService: DialogService,
        private router: Router,
        private route: ActivatedRoute,
        private httpClient: HttpClient
    ) {}

    // NPT-943: export the WQMPs currently shown in the grid (respects the active client-side filters)
    // to a File Geodatabase. The generated client types the zip endpoint as JSON, so call HttpClient
    // directly for the blob + Content-Disposition filename.
    public downloadGdb(): void {
        // Guard the empty case: the endpoint treats an empty ID list as "all viewable" (the Data Hub
        // download path relies on that), so a grid filtered down to zero rows must NOT fall through to
        // exporting everything — surface a message and stop instead.
        const ids = this.hybridGrid?.getDisplayedEntityIDs() ?? [];
        if (ids.length === 0) {
            this.alertService.pushAlert(new Alert("There are no WQMPs matching the current filters to export.", AlertContext.Info, true));
            return;
        }
        this.isDownloadingGdb.set(true);
        const body = { WaterQualityManagementPlanIDs: ids };
        this.httpClient
            .post(`${environment.mainAppApiUrl}/water-quality-management-plans/download-gdb`, body, { responseType: "blob", observe: "response" })
            .subscribe({
                next: (response) => {
                    this.isDownloadingGdb.set(false);
                    saveBlobResponse(response, "WaterQualityManagementPlans_Export.zip");
                },
                error: () => {
                    this.isDownloadingGdb.set(false);
                    this.alertService.pushAlert(new Alert("Failed to build the WQMP geodatabase export.", AlertContext.Danger, true));
                },
            });
    }

    // Match against headerName (not `field`) because utilityFunctionsService.createBasicColumnDef
    // doesn't populate ColDef.field — it uses a valueGetter against fieldName instead. A filter
    // keyed on c.field was a silent no-op (every c.field undefined → nothing removed) which is
    // why the maintenance-contact columns stayed visible to the public despite the earlier fix.
    private maintenanceContactHeaders = new Set([
        "Maintenance Contact Organization",
        "Maintenance Contact Name",
        "Maintenance Contact Address",
        "Maintenance Contact Phone",
    ]);

    ngOnInit(): void {
        // Derive columnDefs from the current user so the grid never renders with sensitive
        // Maintenance Contact columns for anonymous users. Sharing a single getCurrentUser()
        // emission avoids multiple independent auth lookups and, via switchMap below, keeps
        // wqmps$ self-contained so the template subscription order no longer matters.
        const currentUser$ = this.authenticationService.getCurrentUser().pipe(shareReplay(1));

        this.columnDefs$ = currentUser$.pipe(
            map((user) => {
                const isAnonymousOrUnassigned = !user || this.authenticationService.isUserUnassigned(user);
                return this.buildColumnDefs(isAnonymousOrUnassigned);
            }),
            shareReplay(1)
        );

        this.currentPersonCanEdit$ = currentUser$.pipe(
            map(() => this.authenticationService.doesCurrentUserHaveJurisdictionEditPermission())
        );

        // shareReplay: the tab @switch rebuilds the map/grid on each return to the WQMP tab; replay the last
        // load instead of refetching. reload$.next() (after adding a WQMP) still flows through.
        this.wqmps$ = this.reload$.pipe(
            switchMap(() => this.loadWqmps$()),
            shareReplay(1)
        );
        this.mapBounds$ = this.stormwaterJurisdictionService.getBoundingBoxStormwaterJurisdiction().pipe(
            map((boundingBox) => boundsOfBoundingBox(boundingBox) ?? ORANGE_COUNTY_BOUNDS),
            shareReplay(1)
        );

        const initialTab = this.route.snapshot.queryParamMap.get("tab") as ActiveTab | null;
        if (initialTab && this.tabOptions.some((o) => o.value === initialTab)) {
            this.activeTab = initialTab;
        }
        // Only subscribed while the Simple BMPs tab is shown; shareReplay keeps tab switches from refetching.
        this.quickBMPs$ = this.waterQualityManagementPlanService.listQuickBMPsAsGridDtoWaterQualityManagementPlan().pipe(shareReplay(1));
        this.quickBMPColumnDefs = this.buildQuickBMPColumnDefs();
    }

    public onTabChange(value: string): void {
        const next = value as ActiveTab;
        if (this.activeTab === next) return;
        this.activeTab = next;
        if (next !== "wqmps") {
            // @switch destroys the map and grid, and the selection with them; the note about it goes too.
            this.alertService.removeAlertByUniqueCode(WqmpsComponent.NO_BOUNDARY_ALERT);
        }
        this.router.navigate([], {
            relativeTo: this.route,
            queryParams: { tab: next },
            queryParamsHandling: "merge",
            replaceUrl: true,
        });
    }

    // Loads the WQMP grid data AND derives wqmpJurisdictionIDs for the map's CQL filter from
    // the same data. Keyed on the current user so the "should we filter" decision and the
    // list fetch are atomic — no class-field side-effect reliance, and works for both the
    // initial load and the post-add refresh in openAddModal().
    private loadWqmps$(): Observable<WaterQualityManagementPlanGridDto[]> {
        return this.authenticationService.getCurrentUser().pipe(
            switchMap((user) => {
                const isAnonymousOrUnassigned = !user || this.authenticationService.isUserUnassigned(user);
                const shouldFilterMapByJurisdiction =
                    !isAnonymousOrUnassigned && !this.authenticationService.isCurrentUserAnAdministrator();
                return this.waterQualityManagementPlanService.listAsGridDtoWaterQualityManagementPlan().pipe(
                    tap((wqmps) => {
                        this.wqmps = wqmps;
                        this.wqmpJurisdictionIDs.set(
                            shouldFilterMapByJurisdiction
                                ? [
                                      ...new Set(
                                          wqmps
                                              .map((w) => w.StormwaterJurisdictionID)
                                              .filter((id): id is number => typeof id === "number" && Number.isFinite(id))
                                      ),
                                  ]
                                : undefined
                        );
                        this.isLoading = false;
                    })
                );
            })
        );
    }

    private buildColumnDefs(isAnonymousOrUnassigned: boolean): ColDef[] {
        const defs: ColDef[] = [
            this.utilityFunctionsService.createLinkColumnDef("Name", "WaterQualityManagementPlanName", "WaterQualityManagementPlanID", {
                InRouterLink: "/water-quality-management-plans/",
                FieldDefinitionType: "WaterQualityManagementPlan",
                FieldDefinitionLabelOverride: "Name",
            }),
            this.utilityFunctionsService.createLinkColumnDef("Jurisdiction", "StormwaterJurisdictionName", "StormwaterJurisdictionID", {
                InRouterLink: "/jurisdictions/",
                FieldDefinitionType: "Jurisdiction",
            }),
            this.utilityFunctionsService.createBasicColumnDef("Priority", "WaterQualityManagementPlanPriorityDisplayName", {
                UseCustomDropdownFilter: true,
            }),
            this.utilityFunctionsService.createBasicColumnDef("Status", "WaterQualityManagementPlanStatusDisplayName", {
                UseCustomDropdownFilter: true,
            }),
            this.utilityFunctionsService.createBasicColumnDef("Development Type", "WaterQualityManagementPlanDevelopmentTypeDisplayName", {
                UseCustomDropdownFilter: true,
            }),
            this.utilityFunctionsService.createBasicColumnDef("Land Use", "WaterQualityManagementPlanLandUseDisplayName", {
                UseCustomDropdownFilter: true,
            }),
            this.utilityFunctionsService.createBasicColumnDef("Permit Term", "WaterQualityManagementPlanPermitTermDisplayName", {
                UseCustomDropdownFilter: true,
            }),
            this.utilityFunctionsService.createDateColumnDef("Approval Date", "ApprovalDate", "MM/dd/yyyy"),
            this.utilityFunctionsService.createDateColumnDef("Date of Construction", "DateOfConstruction", "MM/dd/yyyy"),
            this.utilityFunctionsService.createBasicColumnDef("Hydromodification Applies", "HydromodificationAppliesTypeDisplayName", {
                UseCustomDropdownFilter: true,
                FieldDefinitionType: "HydromodificationApplies",
            }),
            this.utilityFunctionsService.createBasicColumnDef("Hydrologic Subarea", "HydrologicSubareaName", {
                UseCustomDropdownFilter: true,
            }),
            this.utilityFunctionsService.createBasicColumnDef("Maintenance Contact Organization", "MaintenanceContactOrganization"),
            this.utilityFunctionsService.createBasicColumnDef("Maintenance Contact Name", "MaintenanceContactName"),
            this.utilityFunctionsService.createBasicColumnDef("Maintenance Contact Address", "MaintenanceContactAddress"),
            this.utilityFunctionsService.createBasicColumnDef("Maintenance Contact Phone", "MaintenanceContactPhone"),
            this.utilityFunctionsService.createDecimalColumnDef("# of Inventoried BMPs", "TreatmentBMPCount", { DecimalPlacesToDisplay: 0 }),
            this.utilityFunctionsService.createDecimalColumnDef("# of Simplified BMPs", "QuickBMPCount", { DecimalPlacesToDisplay: 0 }),
            this.utilityFunctionsService.createBasicColumnDef("Modeling Approach", "WaterQualityManagementPlanModelingApproachDisplayName", {
                UseCustomDropdownFilter: true,
            }),
            this.utilityFunctionsService.createDecimalColumnDef("# of Documents", "DocumentCount", { DecimalPlacesToDisplay: 0 }),
            this.utilityFunctionsService.createBasicColumnDef("Has Required Documents", "HasRequiredDocuments", {
                FieldDefinitionType: "HasAllRequiredDocuments",
                UseCustomDropdownFilter: true,
                ValueGetter: (params) => {
                    const value = params.data?.HasRequiredDocuments;
                    if (value == null) return "";
                    return value ? "Yes" : "No";
                },
            }),
            this.utilityFunctionsService.createBasicColumnDef("Record Number", "RecordNumber"),
            this.utilityFunctionsService.createDecimalColumnDef("Recorded Parcel Acreage", "RecordedWQMPAreaInAcres", { DecimalPlacesToDisplay: 2 }),
            this.utilityFunctionsService.createDecimalColumnDef("Calculated Boundary Acreage", "CalculatedWQMPAcreage", {
                DecimalPlacesToDisplay: 1,
                FieldDefinitionType: "CalculatedBoundaryAcreage",
            }),
            this.utilityFunctionsService.createBasicColumnDef("Associated APNs", "AssociatedAPNs"),
            this.utilityFunctionsService.createDateColumnDef("Latest O&M Verification", "VerificationDate", "MM/dd/yyyy"),
            this.utilityFunctionsService.createBasicColumnDef("Trash Capture Status", "TrashCaptureStatusTypeDisplayName", {
                UseCustomDropdownFilter: true,
                FieldDefinitionType: "TrashCaptureStatus",
            }),
            this.utilityFunctionsService.createDecimalColumnDef("Trash Capture Effectiveness (%)", "TrashCaptureEffectiveness", { DecimalPlacesToDisplay: 0 }),
        ];

        return isAnonymousOrUnassigned
            ? defs.filter((c) => !this.maintenanceContactHeaders.has(c.headerName as string))
            : defs;
    }

    // NPT-1137: one row per simple BMP across the WQMPs the user can view, in the story's column order.
    // Headers wrap so long labels don't set the column width (NPT-1137 rework: columns were too wide).
    private buildQuickBMPColumnDefs(): ColDef[] {
        const defs: ColDef[] = [
            this.utilityFunctionsService.createBasicColumnDef("Simple BMP Name", "QuickBMPName"),
            this.utilityFunctionsService.createBasicColumnDef("BMP Type", "TreatmentBMPTypeName", {
                UseCustomDropdownFilter: true,
                FieldDefinitionType: "TreatmentBMPType",
                FieldDefinitionLabelOverride: "BMP Type",
            }),
            this.utilityFunctionsService.createDecimalColumnDef("Number of Individual BMPs", "NumberOfIndividualBMPs", {
                DecimalPlacesToDisplay: 0,
                FieldDefinitionType: "NumberOfIndividualBMPs",
                FieldDefinitionLabelOverride: "Number of Individual BMPs",
            }),
            this.utilityFunctionsService.createLinkColumnDef("WQMP Name", "WaterQualityManagementPlanName", "WaterQualityManagementPlanID", {
                InRouterLink: "/water-quality-management-plans/",
                FieldDefinitionType: "WaterQualityManagementPlan",
                FieldDefinitionLabelOverride: "WQMP Name",
                MaxWidth: 300,
            }),
            this.utilityFunctionsService.createLinkColumnDef("Jurisdiction", "StormwaterJurisdictionName", "StormwaterJurisdictionID", {
                InRouterLink: "/jurisdictions/",
                FieldDefinitionType: "Jurisdiction",
                UseCustomDropdownFilter: true,
            }),
            this.utilityFunctionsService.createBasicColumnDef("WQMP Status", "WaterQualityManagementPlanStatusDisplayName", {
                UseCustomDropdownFilter: true,
            }),
            this.utilityFunctionsService.createBasicColumnDef("Hydrologic Subarea", "HydrologicSubareaName", {
                UseCustomDropdownFilter: true,
            }),
            this.utilityFunctionsService.createDecimalColumnDef("% of Site Treated", "PercentOfSiteTreated", {
                DecimalPlacesToDisplay: 1,
                FieldDefinitionType: "PercentOfSiteTreated",
            }),
            this.utilityFunctionsService.createDecimalColumnDef("Recorded WQMP Area (ac)", "RecordedWQMPAreaInAcres"),
            this.utilityFunctionsService.createDecimalColumnDef("Calculated Boundary Acreage", "CalculatedBoundaryAcreage", {
                FieldDefinitionType: "CalculatedBoundaryAcreage",
            }),
            this.utilityFunctionsService.createDecimalColumnDef("Drainage Area Treated (ac)", "DrainageAreaTreatedAcres", {
                FieldDefinitionType: "DrainageAreaTreated",
            }),
            this.utilityFunctionsService.createDecimalColumnDef("% Captured", "PercentCaptured", {
                DecimalPlacesToDisplay: 1,
                FieldDefinitionType: "PercentCaptured",
                FieldDefinitionLabelOverride: "% Captured",
            }),
            this.utilityFunctionsService.createDecimalColumnDef("% Retained", "PercentRetained", {
                DecimalPlacesToDisplay: 1,
                FieldDefinitionType: "PercentRetained",
                FieldDefinitionLabelOverride: "% Retained",
            }),
            this.utilityFunctionsService.createBasicColumnDef("Dry Weather Flow Override", "DryWeatherFlowOverrideDisplayName", {
                UseCustomDropdownFilter: true,
                FieldDefinitionType: "DryWeatherFlowOverrideID",
                FieldDefinitionLabelOverride: "Dry Weather Flow Override",
            }),
            this.utilityFunctionsService.createBasicColumnDef("Notes", "QuickBMPNote", { Width: 200 }),
        ];
        return defs.map((def) => ({ ...def, wrapHeaderText: true, autoHeaderHeight: true }));
    }

    /** A plan picked in the grid that has no boundary can't be shown on the map; say so. */
    public onSelectionChange(selection: MapGridSelection): void {
        this.alertService.removeAlertByUniqueCode(WqmpsComponent.NO_BOUNDARY_ALERT);
        if (!selection.fromMap && selection.id) {
            const wqmp = this.wqmps.find((x) => x.WaterQualityManagementPlanID === selection.id);
            if (wqmp && !wqmp.HasBoundary) {
                this.alertService.pushAlert(
                    new Alert("This WQMP does not have a boundary defined and cannot be shown on the map.", AlertContext.Info, true, WqmpsComponent.NO_BOUNDARY_ALERT)
                );
            }
        }
    }

    public openAddModal(): void {
        const dialogRef = this.dialogService.open(WqmpModalComponent, {
            data: { mode: "add" },
            width: "800px",
        });
        dialogRef.afterClosed$.subscribe((result) => {
            if (result) {
                this.alertService.clearAlerts();
                this.alertService.pushAlert(new Alert("Water Quality Management Plan created successfully.", AlertContext.Success));
                // Re-use loadWqmps$ so the map's wqmpJurisdictionIDs is recomputed after add —
                // otherwise adding a WQMP in a new jurisdiction wouldn't show up on the filtered map.
                this.reload$.next();
            }
        });
    }

    // NPT-1051 rework: the modal now owns file selection so the user sees the upload
    // requirements before committing to a file. Previously a hidden <input type="file">
    // fired on Create-from-PDF click, which meant the OS file picker opened before the
    // user saw any constraints — out-of-order UX.
    public openCreateFromPdfModal(): void {
        const dialogRef = this.dialogService.open(WqmpUploadModalComponent, {
            width: "600px",
        });
        dialogRef.afterClosed$.subscribe((result) => {
            if (result?.wqmpID) {
                this.router.navigate(["/water-quality-management-plans", result.wqmpID, "review"]);
            }
        });
    }
}
