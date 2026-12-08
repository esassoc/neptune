import { Component, computed, signal, viewChild } from "@angular/core";
import { PageHeaderComponent } from "../../../shared/components/page-header/page-header.component";
import { AlertDisplayComponent } from "../../../shared/components/alert-display/alert-display.component";
import { first, forkJoin, map, Observable, of, shareReplay, switchMap, tap } from "rxjs";
import { LandUseBlockService } from "../../../shared/generated/api/land-use-block.service";
import { UtilityFunctionsService } from "../../../services/utility-functions.service";
import { ColDef, RowNode } from "ag-grid-community";
import { AsyncPipe } from "@angular/common";
import { LandUseBlockGridDto } from "../../../shared/generated/model/land-use-block-grid-dto";
import { NeptunePageTypeEnum } from "src/app/shared/generated/enum/neptune-page-type-enum";
import { LoadingDirective } from "src/app/shared/directives/loading.directive";
import { IconComponent } from "../../../shared/components/icon/icon.component";
import { RouterLink } from "@angular/router";
import { AuthenticationService } from "src/app/services/authentication.service";
import { boundsOfBoundingBox, MapBounds } from "src/app/shared/components/map/map-bounds";
import { MapGridComponent } from "src/app/shared/components/map/map-grid/map-grid.component";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapLayerFeaturesComponent } from "src/app/shared/components/map/map-layer-features/map-layer-features.component";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { highlightStyleLayers, keepIDsFilter } from "src/app/shared/components/map/map-layer-styles";
import { ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { StormwaterJurisdictionService } from "src/app/shared/generated/api/stormwater-jurisdiction.service";
import { TrashLandUseBlockAttributesEditModalComponent } from "src/app/shared/components/trash-land-use-blocks/modals/trash-land-use-block-attributes-edit-modal/trash-land-use-block-attributes-edit-modal.component";
import { DialogService } from "@ngneat/dialog";
import { PriorityLandUseTypes } from "src/app/shared/generated/enum/priority-land-use-type-enum";
import { PermitTypes } from "src/app/shared/generated/enum/permit-type-enum";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
import { AlertService } from "src/app/shared/services/alert.service";

/** NPT-1135: what the map shows, matching the grid's server-side scope. */
interface LandUseBlockMapScope {
    /** undefined for Admin/SitkaAdmin (no filter), [] for Unassigned (nothing), else the caller's jurisdictions. */
    jurisdictionIDs: number[] | undefined;
    /** Where the map opens: the caller's jurisdictions, or the whole county. */
    bounds: MapBounds;
}

@Component({
    selector: "trash-land-use-block-index",
    imports: [
        PageHeaderComponent,
        AlertDisplayComponent,
        AsyncPipe,
        LoadingDirective,
        IconComponent,
        MapGridComponent,
        MapLayerComponent,
        MapLayerFeaturesComponent,
        MapLayerPanelComponent,
        RouterLink,
    ],
    templateUrl: "./trash-land-use-block-index.component.html",
    styleUrl: "./trash-land-use-block-index.component.scss",
})
export class TrashLandUseBlockIndexComponent {
    public readonly MapLayerKey = MapLayerKey;
    public landUseBlocks$: Observable<LandUseBlockGridDto[]>;
    public landUseBlockColumnDefs: ColDef[];
    public richTextID = NeptunePageTypeEnum.LandUseBlock;
    public isLoading: boolean = true;

    public mapScope$: Observable<LandUseBlockMapScope>;

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    /** The scope's jurisdictions, for the layer filters and the panel. */
    private readonly mapJurisdictionIDs = signal<number[] | undefined>(undefined);
    /** NPT-1135: with no jurisdictions (Unassigned) the map has no blocks or outlines to offer. */
    public readonly mapShowsBlocks = computed(() => this.mapJurisdictionIDs()?.length !== 0);
    /**
     * The block and jurisdiction layers hold every jurisdiction's shapes; this keeps the ones in the grid's
     * scope. Both layers name the jurisdiction the same way. A block the filter leaves out can't be clicked.
     */
    public readonly mapScopeFilter = computed(() => keepIDsFilter("StormwaterJurisdictionID", this.mapJurisdictionIDs()));
    public readonly selectedStyleLayers = highlightStyleLayers();
    /** The blocks and the jurisdiction outlines are on when the page opens; the others are there to switch on. */
    public readonly mapLayersOn = signal({ landUseBlocks: true, jurisdictions: true, wqmps: false, delineations: false });
    private readonly landUseBlocksLayer = viewChild<MapLayerComponent>("landUseBlocksLayer");
    private readonly jurisdictionsLayer = viewChild<MapLayerComponent>("jurisdictionsLayer");
    private readonly wqmpsLayer = viewChild<MapLayerComponent>("wqmpsLayer");
    private readonly delineationsLayer = viewChild<MapLayerComponent>("delineationsLayer");
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.mapLayersOn();
        const scoped = this.mapShowsBlocks()
            ? [
                  panelItemForMapLayer("landUseBlocks", MapLayerKey.LandUseBlocks, "landUseBlock", on.landUseBlocks, this.landUseBlocksLayer()),
                  panelItemForMapLayer("jurisdictions", MapLayerKey.Jurisdictions, "jurisdictionOrange", on.jurisdictions, this.jurisdictionsLayer()),
              ]
            : [];
        return [
            ...scoped,
            panelItemForMapLayer("wqmps", MapLayerKey.WaterQualityManagementPlans, "wqmp", on.wqmps, this.wqmpsLayer()),
            panelItemForMapLayer("delineations", MapLayerKey.Delineations, "delineationVerified", on.delineations, this.delineationsLayer()),
        ];
    });

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    // NPT-1097: the grid rows carry only the type IDs (the names were ~127K copies each); these name them.
    private readonly priorityLandUseTypeNames = new Map(PriorityLandUseTypes.map((x) => [x.Value, x.DisplayName]));
    private readonly permitTypeNames = new Map(PermitTypes.map((x) => [x.Value, x.DisplayName]));

    constructor(
        private landUseBlockService: LandUseBlockService,
        private utilityFunctionsService: UtilityFunctionsService,
        private authenticationService: AuthenticationService,
        private stormwaterJurisdictionService: StormwaterJurisdictionService,
        private dialogService: DialogService
    ) {}

    ngOnInit() {
        // NPT-1145: the column defs depend on the user's role, so build them once the user has loaded (on a hard
        // refresh, currentUser can still be null here). Skip the null the subject can replay before the
        // user-claims call returns; the route's auth guard means a real user always follows.
        const currentUser$ = this.authenticationService.currentUserSetObservable.pipe(first((user) => !!user));
        this.landUseBlocks$ = forkJoin([currentUser$, this.landUseBlockService.listLandUseBlock()]).pipe(
            tap(() => {
                this.landUseBlockColumnDefs = this.buildColumnDefs(this.authenticationService.doesCurrentUserHaveJurisdictionEditPermission());
                this.isLoading = false;
            }),
            map(([, landUseBlocks]) => landUseBlocks)
        );
        // NPT-1135: built from the same non-null user, so a replayed null can't lock in an empty scope.
        this.mapScope$ = currentUser$.pipe(
            switchMap((user): Observable<LandUseBlockMapScope> => {
                if (this.authenticationService.isUserUnassigned(user)) {
                    return of({ jurisdictionIDs: [], bounds: ORANGE_COUNTY_BOUNDS });
                }
                const bounds$ = this.stormwaterJurisdictionService
                    .getBoundingBoxStormwaterJurisdiction()
                    .pipe(map((boundingBox) => boundsOfBoundingBox(boundingBox) ?? ORANGE_COUNTY_BOUNDS));
                if (this.authenticationService.isUserAnAdministrator(user)) {
                    return bounds$.pipe(map((bounds) => ({ jurisdictionIDs: undefined, bounds })));
                }
                // Same list the bounding-box endpoint uses, so the filter and the zoom agree. Not derived from the
                // grid rows: an assigned jurisdiction with no blocks would drop out of those.
                return forkJoin([this.stormwaterJurisdictionService.listViewableStormwaterJurisdiction(), bounds$]).pipe(
                    map(([jurisdictions, bounds]) => ({
                        jurisdictionIDs: jurisdictions.map((x) => x.StormwaterJurisdictionID),
                        bounds,
                    }))
                );
            }),
            tap((scope) => this.mapJurisdictionIDs.set(scope.jurisdictionIDs)),
            shareReplay(1)
        );
    }

    // NPT-1145: only roles that can edit get the actions column. The grid is already scoped to the user's
    // jurisdictions, and the API rejects saves outside them, so no per-row check is needed.
    private buildColumnDefs(canEdit: boolean): ColDef[] {
        const actionsColumnDefs: ColDef[] = canEdit
            ? [
                  this.utilityFunctionsService.createActionsColumnDef((params: any) => {
                      return [
                          {
                              ActionName: "Update Attributes",
                              ActionIcon: "fas fa-info-circle",
                              ActionHandler: () => this.updateAttributesModal(params.data.LandUseBlockID, params.node),
                          },
                      ];
                  }),
              ]
            : [];
        return [
            ...actionsColumnDefs,
            this.utilityFunctionsService.createBasicColumnDef("Block ID", "LandUseBlockID"),
            this.utilityFunctionsService.createBasicColumnDef("Land Use Type", "PriorityLandUseTypeID", {
                UseCustomDropdownFilter: true,
                ValueGetter: (params) => this.priorityLandUseTypeName(params.data),
                FilterValueGetter: (params) => this.priorityLandUseTypeName(params.data),
            }),
            this.utilityFunctionsService.createBasicColumnDef("Jurisdiction", "StormwaterJurisdictionName", {
                CustomDropdownFilterField: "StormwaterJurisdictionName",
            }),
            this.utilityFunctionsService.createDecimalColumnDef("Block Area", "Area"),
            this.utilityFunctionsService.createDecimalColumnDef("Trash Generation Rate", "TrashGenerationRate", {
                CustomDropdownFilterField: "TrashGenerationRate",
            }),
            this.utilityFunctionsService.createBasicColumnDef("Land Use Description", "LandUseDescription", {
                CustomDropdownFilterField: "LandUseDescription",
            }),
            this.utilityFunctionsService.createDecimalColumnDef("Median Household Income Residential", "MedianHouseholdIncomeResidential"),
            this.utilityFunctionsService.createDecimalColumnDef("Median Household Income Retail", "MedianHouseholdIncomeRetail"),
            this.utilityFunctionsService.createDecimalColumnDef("Trash Results Area", "TrashGeneratingArea"),
            this.utilityFunctionsService.createBasicColumnDef("Permit Type", "PermitTypeID", {
                ValueGetter: (params) => this.permitTypeName(params.data),
                FilterValueGetter: (params) => this.permitTypeName(params.data),
            }),
            this.utilityFunctionsService.createBasicColumnDef("Land Use for TGR", "LandUseForTGR"),
        ];
    }

    private priorityLandUseTypeName(row: LandUseBlockGridDto): string {
        return row?.PriorityLandUseTypeID != null ? (this.priorityLandUseTypeNames.get(row.PriorityLandUseTypeID) ?? null) : null;
    }

    private permitTypeName(row: LandUseBlockGridDto): string {
        return row?.PermitTypeID != null ? (this.permitTypeNames.get(row.PermitTypeID) ?? null) : null;
    }

    public currentUserHasJurisdictionEditPermission(): boolean {
        return this.authenticationService.doesCurrentUserHaveJurisdictionEditPermission();
    }

    public updateAttributesModal(landUseBlockID: number, rowNode: RowNode) {
        const dialogRef = this.dialogService.open(TrashLandUseBlockAttributesEditModalComponent, {
            data: {
                LandUseBlockID: landUseBlockID,
                PriorityLandUseTypeID: rowNode.data.PriorityLandUseTypeID,
                TrashGenerationRate: rowNode.data.TrashGenerationRate,
                LandUseDescription: rowNode.data.LandUseDescription,
                MedianHouseholdIncomeResidential: rowNode.data.MedianHouseholdIncomeResidential,
                MedianHouseholdIncomeRetail: rowNode.data.MedianHouseholdIncomeRetail,
                PermitTypeID: rowNode.data.PermitTypeID,
            },
            size: "sm",
        });

        dialogRef.afterClosed$.subscribe((result) => {
            if (result) {
                let rowNodeUpdated = rowNode.data;
                // the Land Use Type and Permit Type columns name the new IDs themselves
                rowNodeUpdated.PriorityLandUseTypeID = result.PriorityLandUseTypeID;
                rowNodeUpdated.TrashGenerationRate = result.TrashGenerationRate;
                rowNodeUpdated.LandUseDescription = result.LandUseDescription;
                rowNodeUpdated.MedianHouseholdIncomeResidential = result.MedianHouseholdIncomeResidential;
                rowNodeUpdated.MedianHouseholdIncomeRetail = result.MedianHouseholdIncomeRetail;
                rowNodeUpdated.PermitTypeID = result.PermitTypeID;
                rowNode.setData(rowNodeUpdated);
            }
        });
    }
}
