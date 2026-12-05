import { Component, computed, signal, viewChild } from "@angular/core";
import { PageHeaderComponent } from "../../../../shared/components/page-header/page-header.component";
import { AlertDisplayComponent } from "../../../../shared/components/alert-display/alert-display.component";
import { ColDef } from "ag-grid-community";
import { BehaviorSubject, map, Observable, switchMap, tap } from "rxjs";
import { boundsOfBoundingBox, MapBounds } from "src/app/shared/components/map/map-bounds";
import { MapGridComponent } from "src/app/shared/components/map/map-grid/map-grid.component";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapLayerFeaturesComponent } from "src/app/shared/components/map/map-layer-features/map-layer-features.component";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { highlightStyleLayers } from "src/app/shared/components/map/map-layer-styles";
import { ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { UtilityFunctionsService } from "src/app/services/utility-functions.service";
import { OnlandVisualTrashAssessmentAreaService } from "src/app/shared/generated/api/onland-visual-trash-assessment-area.service";
import { OnlandVisualTrashAssessmentAreaGridDto } from "src/app/shared/generated/model/onland-visual-trash-assessment-area-grid-dto";
import { AsyncPipe } from "@angular/common";
import { LoadingDirective } from "src/app/shared/directives/loading.directive";
import { IconComponent } from "../../../../shared/components/icon/icon.component";
import { Router, RouterLink } from "@angular/router";
import { ConfirmService } from "src/app/shared/services/confirm/confirm.service";
import { OnlandVisualTrashAssessmentService } from "src/app/shared/generated/api/onland-visual-trash-assessment.service";
import { OnlandVisualTrashAssessmentSimpleDto } from "src/app/shared/generated/model/onland-visual-trash-assessment-simple-dto";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
import { AlertService } from "src/app/shared/services/alert.service";
import { AuthenticationService } from "src/app/services/authentication.service";
import { StormwaterJurisdictionService } from "src/app/shared/generated/api/stormwater-jurisdiction.service";
import { escapeHtml } from "src/app/shared/helpers/html-escape";

@Component({
    selector: "trash-ovta-area-index",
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
    templateUrl: "./trash-ovta-area-index.component.html",
    styleUrl: "./trash-ovta-area-index.component.scss",
})
export class TrashOvtaAreaIndexComponent {
    public readonly MapLayerKey = MapLayerKey;
    public onlandVisualTrashAssessmentAreas$: Observable<OnlandVisualTrashAssessmentAreaGridDto[]>;
    public ovtaAreaColumnDefs: ColDef[];
    public isLoading: boolean = true;
    /** Where the map opens: the jurisdictions the user can see. */
    public mapBounds$: Observable<MapBounds>;

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    public readonly selectedStyleLayers = highlightStyleLayers();
    public readonly mapLayersOn = signal({ ovtaAreas: true });
    private readonly ovtaAreasLayer = viewChild<MapLayerComponent>("ovtaAreasLayer");
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => [
        panelItemForMapLayer("ovtaAreas", MapLayerKey.OnlandVisualTrashAssessmentAreas, "ovtaScore", this.mapLayersOn().ovtaAreas, this.ovtaAreasLayer()),
    ]);

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    private refreshGridTrigger$ = new BehaviorSubject<void>(null);

    constructor(
        private onlandVisualTrashAssessmentService: OnlandVisualTrashAssessmentService,
        private onlandVisualTrashAssessmentAreaService: OnlandVisualTrashAssessmentAreaService,
        private utilityFunctionsService: UtilityFunctionsService,
        private router: Router,
        private alertService: AlertService,
        private confirmService: ConfirmService,
        private authenticationService: AuthenticationService,
        private stormwaterJurisdictionService: StormwaterJurisdictionService
    ) {}

    ngOnInit(): void {
        this.ovtaAreaColumnDefs = [
            this.utilityFunctionsService.createActionsColumnDef((params: any) => {
                const totalAssessments = (params.data.NumberOfAssessmentsInProgress ?? 0) + (params.data.NumberOfAssessmentsCompleted ?? 0);
                // Action menus standardize on always showing an icon, using the canonical icon-per-verb mapping.
                // NOTE: the app loads FontAwesome 4.7 (scss) + 5.2 (cdn) — use FA5 glyph names (e.g. fa-file-alt,
                // not the FA6 fa-file-lines). View => fa-file-alt, add/new => fa-plus, Delete => fa-trash text-danger.
                return [
                    {
                        ActionName: "View",
                        ActionIcon: "fas fa-file-alt",
                        ActionHandler: () => this.router.navigate(["trash", "onland-visual-trash-assessment-areas", params.data.OnlandVisualTrashAssessmentAreaID]),
                    },
                    {
                        ActionName: "Add New OVTA",
                        ActionIcon: "fas fa-plus",
                        ActionHandler: () =>
                            this.addNewOVTA(params.data.OnlandVisualTrashAssessmentAreaID, params.data.OnlandVisualTrashAssessmentAreaName, params.data.StormwaterJurisdictionID),
                    },
                    {
                        ActionName: "Delete",
                        ActionIcon: "fas fa-trash text-danger",
                        ActionHandler: () => this.deleteOVTAArea(params.data.OnlandVisualTrashAssessmentAreaID, params.data.OnlandVisualTrashAssessmentAreaName, totalAssessments),
                    },
                ];
            }),
            // NPT-1128 rework: ID column on the far left, matching the other index grids (e.g. "LGU ID", "RSB ID").
            this.utilityFunctionsService.createIDLinkColumnDef("OVTA Area ID", "OnlandVisualTrashAssessmentAreaID", {
                InRouterLink: "../onland-visual-trash-assessment-areas/",
            }),
            this.utilityFunctionsService.createLinkColumnDef("Assessment Area Name", "OnlandVisualTrashAssessmentAreaName", "OnlandVisualTrashAssessmentAreaID", {
                InRouterLink: "../onland-visual-trash-assessment-areas/",
            }),
            this.utilityFunctionsService.createBasicColumnDef("Baseline Score", "OnlandVisualTrashAssessmentBaselineScoreName", {
                CustomDropdownFilterField: "OnlandVisualTrashAssessmentBaselineScoreName",
            }),
            this.utilityFunctionsService.createBasicColumnDef("Progress Score", "OnlandVisualTrashAssessmentProgressScoreName", {
                CustomDropdownFilterField: "OnlandVisualTrashAssessmentProgressScoreName",
            }),
            this.utilityFunctionsService.createDecimalColumnDef("# of Assessments in Progress", "NumberOfAssessmentsInProgress", { DecimalPlacesToDisplay: 0 }),
            // NPT-1128 rework: completed count split into baseline vs progress.
            this.utilityFunctionsService.createDecimalColumnDef("# of Completed Baseline Assessments", "NumberOfBaselineAssessmentsCompleted", { DecimalPlacesToDisplay: 0 }),
            this.utilityFunctionsService.createDecimalColumnDef("# of Completed Progress Assessments", "NumberOfProgressAssessmentsCompleted", { DecimalPlacesToDisplay: 0 }),
            // NPT-1128 rework: acreage of the native-projection geometry.
            this.utilityFunctionsService.createDecimalColumnDef("Area (Ac)", "AreaAcres", { DecimalPlacesToDisplay: 2 }),
            this.utilityFunctionsService.createDateColumnDef("Last Assessment Date", "LastAssessmentDate", "shortDate"),
            this.utilityFunctionsService.createBasicColumnDef("Jurisdiction", "StormwaterJurisdictionName", {
                CustomDropdownFilterField: "StormwaterJurisdictionName",
            }),
            // NPT-1128 rework: live Land Use Block intersect (comma-separated when an area spans several blocks).
            this.utilityFunctionsService.createBasicColumnDef("Land Use Type", "LandUseTypes"),
            this.utilityFunctionsService.createBasicColumnDef("Land Use Block ID", "LandUseBlockIDs"),
            this.utilityFunctionsService.createBasicColumnDef("Description", "AssessmentAreaDescription"),
        ];
        this.onlandVisualTrashAssessmentAreas$ = this.refreshGridTrigger$.pipe(
            tap(() => (this.isLoading = true)),
            switchMap(() => this.onlandVisualTrashAssessmentAreaService.listOnlandVisualTrashAssessmentArea()),
            tap(() => (this.isLoading = false))
        );
        this.mapBounds$ = this.stormwaterJurisdictionService.getBoundingBoxStormwaterJurisdiction().pipe(map((boundingBox) => boundsOfBoundingBox(boundingBox) ?? ORANGE_COUNTY_BOUNDS));
    }

    public addNewOVTA(onlandVisualTrashAssessmentAreaID: number, onlandVisualTrashAssessmentAreaName: string, stormwaterJurisdictionID: number) {
        const modalContents = `<p>You are about to begin a new OVTA for Assessment Area: ${escapeHtml(onlandVisualTrashAssessmentAreaName ?? "")}. 
            This will create a new Assessment record and allow you to start entering Assessment Observations on the next page.</p>`;
        this.confirmService
            .confirm({ buttonClassYes: "btn-primary", buttonTextYes: "Continue", buttonTextNo: "Cancel", title: "Add New OVTA", message: modalContents })
            .then((confirmed) => {
                if (confirmed) {
                    var onlandVisualTrashAssessmentSimpleDto = new OnlandVisualTrashAssessmentSimpleDto();
                    onlandVisualTrashAssessmentSimpleDto.OnlandVisualTrashAssessmentAreaID = onlandVisualTrashAssessmentAreaID;
                    onlandVisualTrashAssessmentSimpleDto.StormwaterJurisdictionID = stormwaterJurisdictionID;
                    onlandVisualTrashAssessmentSimpleDto.AssessingNewArea = false;
                    this.onlandVisualTrashAssessmentService.createOnlandVisualTrashAssessment(onlandVisualTrashAssessmentSimpleDto).subscribe((response) => {
                        this.alertService.clearAlerts();
                        this.alertService.pushAlert(new Alert("Your OVTA was successfully created.", AlertContext.Success));
                        this.router.navigate([`/trash/onland-visual-trash-assessments/edit/${response.OnlandVisualTrashAssessmentID}/record-observations`]);
                    });
                }
            });
    }

    public deleteOVTAArea(onlandVisualTrashAssessmentAreaID: number, onlandVisualTrashAssessmentAreaName: string, assessmentCount: number) {
        const safeAreaName = escapeHtml(onlandVisualTrashAssessmentAreaName ?? "");
        const cascadeWarning =
            assessmentCount > 0
                ? `<br/><p>This Area has <strong>${assessmentCount} associated assessment${assessmentCount === 1 ? "" : "s"}</strong> which will also be deleted.</p>`
                : "";
        const message = `<p>Are you sure you want to delete the OVTA Area <strong>${safeAreaName}</strong>? This cannot be undone.</p>${cascadeWarning}`;
        this.confirmService.confirm({ buttonClassYes: "btn-danger", buttonTextYes: "Delete", buttonTextNo: "Cancel", title: "Delete OVTA Area", message }).then((confirmed) => {
            if (confirmed) {
                this.onlandVisualTrashAssessmentAreaService.deleteOnlandVisualTrashAssessmentArea(onlandVisualTrashAssessmentAreaID).subscribe(() => {
                    this.alertService.clearAlerts();
                    this.alertService.pushAlert(new Alert("OVTA Area was successfully deleted.", AlertContext.Success));
                    this.refreshGridTrigger$.next();
                });
            }
        });
    }

    public currentUserHasJurisdictionManagePermission(): boolean {
        return this.authenticationService.doesCurrentUserHaveJurisdictionManagePermission();
    }

    public currentUserHasJurisdictionEditPermission(): boolean {
        return this.authenticationService.doesCurrentUserHaveJurisdictionEditPermission();
    }
}
