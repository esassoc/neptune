import { Component, computed, signal, viewChild } from "@angular/core";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { AsyncPipe } from "@angular/common";
import { ColDef } from "ag-grid-community";
import { map, Observable, tap } from "rxjs";
import { boundsOfBoundingBox, MapBounds } from "src/app/shared/components/map/map-bounds";
import { MapGridComponent } from "src/app/shared/components/map/map-grid/map-grid.component";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapLayerFeaturesComponent } from "src/app/shared/components/map/map-layer-features/map-layer-features.component";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { highlightStyleLayers, REGIONAL_SUBBASIN_MIN_ZOOM } from "src/app/shared/components/map/map-layer-styles";
import { MapZoomHintComponent } from "src/app/shared/components/map/map-zoom-hint/map-zoom-hint.component";
import { ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { RegionalSubbasinService } from "src/app/shared/generated/api/regional-subbasin.service";
import { RegionalSubbasinDto } from "src/app/shared/generated/model/regional-subbasin-dto";
import { StormwaterJurisdictionService } from "src/app/shared/generated/api/stormwater-jurisdiction.service";
import { UtilityFunctionsService } from "src/app/services/utility-functions.service";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { AuthenticationService } from "src/app/services/authentication.service";
import { RoleEnum } from "src/app/shared/generated/enum/role-enum";
import { ConfirmService } from "src/app/shared/services/confirm/confirm.service";
import { AlertService } from "src/app/shared/services/alert.service";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";

@Component({
    selector: "regional-subbasins",
    imports: [PageHeaderComponent, MapGridComponent, MapLayerComponent, MapLayerFeaturesComponent, MapLayerPanelComponent, MapZoomHintComponent, AsyncPipe, AlertDisplayComponent],
    templateUrl: "./regional-subbasins.component.html",
    styleUrl: "./regional-subbasins.component.scss",
})
export class RegionalSubbasinsComponent {
    public readonly MapLayerKey = MapLayerKey;
    public regionalSubbasins$: Observable<RegionalSubbasinDto[]>;
    public columnDefs: ColDef[];
    /** Where the map opens: the jurisdictions the user can see. */
    public mapBounds$: Observable<MapBounds>;
    public isLoading: boolean = true;

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    public readonly selectedStyleLayers = highlightStyleLayers();
    /** Subbasin outlines are drawn from this zoom in, as before; the county view says to zoom in. */
    public readonly regionalSubbasinsMinZoom = REGIONAL_SUBBASIN_MIN_ZOOM;
    public readonly mapLayersOn = signal({ regionalSubbasins: true });
    private readonly regionalSubbasinsLayer = viewChild<MapLayerComponent>("regionalSubbasinsLayer");
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => [
        panelItemForMapLayer("regionalSubbasins", MapLayerKey.RegionalSubbasins, "regionalSubbasin", this.mapLayersOn().regionalSubbasins, this.regionalSubbasinsLayer()),
    ]);

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    public isSitkaAdmin = false;

    constructor(
        private regionalSubbasinService: RegionalSubbasinService,
        private jurisdictionService: StormwaterJurisdictionService,
        private utilityFunctionsService: UtilityFunctionsService,
        private authenticationService: AuthenticationService,
        private confirmService: ConfirmService,
        private alertService: AlertService
    ) {}

    ngOnInit(): void {
        this.columnDefs = [
            this.utilityFunctionsService.createIDLinkColumnDef("RSB ID", "RegionalSubbasinID", {
                InRouterLink: "/regional-subbasins/",
            }),
            this.utilityFunctionsService.createBasicColumnDef("Drain ID", "DrainID"),
            this.utilityFunctionsService.createBasicColumnDef("Watershed", "Watershed"),
            this.utilityFunctionsService.createBasicColumnDef("Area (sq mi)", "AreaSqMi"),
            this.utilityFunctionsService.createBasicColumnDef("Catchment ID in OC Survey", "OCSurveyCatchmentID"),
            this.utilityFunctionsService.createBasicColumnDef("Downstream Catchment ID in OC Survey", "OCSurveyDownstreamCatchmentID"),
        ];
        this.regionalSubbasins$ = this.regionalSubbasinService.listRegionalSubbasin().pipe(tap(() => (this.isLoading = false)));
        this.mapBounds$ = this.jurisdictionService.getBoundingBoxStormwaterJurisdiction().pipe(map((boundingBox) => boundsOfBoundingBox(boundingBox) ?? ORANGE_COUNTY_BOUNDS));
        this.authenticationService.getCurrentUser().subscribe((user) => {
            this.isSitkaAdmin = user?.RoleID === RoleEnum.SitkaAdmin;
        });
    }

    refreshFromOCSurvey(): void {
        this.confirmService
            .confirm({
                title: "Refresh Regional Subbasins",
                message: "Are you sure you want to refresh the Regional Subbasins from OC Survey? This can take a while to run.",
                buttonTextYes: "Refresh",
                buttonTextNo: "Cancel",
                buttonClassYes: "btn-primary",
            })
            .then((confirmed) => {
                if (confirmed) {
                    this.regionalSubbasinService.enqueueRefreshRegionalSubbasin().subscribe(() => {
                        this.alertService.clearAlerts();
                        this.alertService.pushAlert(new Alert("Regional Subbasins refresh will run in the background.", AlertContext.Success));
                    });
                }
            });
    }
}
