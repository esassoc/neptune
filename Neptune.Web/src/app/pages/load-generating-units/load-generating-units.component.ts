import { Component, computed, signal, viewChild } from "@angular/core";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { AsyncPipe } from "@angular/common";
import { ColDef } from "ag-grid-community";
import { map, Observable, tap } from "rxjs";
import { LoadGeneratingUnitService } from "src/app/shared/generated/api/load-generating-unit.service";
import { UtilityFunctionsService } from "src/app/services/utility-functions.service";
import { AlertService } from "src/app/shared/services/alert.service";
import { boundsOfBoundingBox, MapBounds } from "src/app/shared/components/map/map-bounds";
import { MapGridComponent } from "src/app/shared/components/map/map-grid/map-grid.component";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapLayerFeaturesComponent } from "src/app/shared/components/map/map-layer-features/map-layer-features.component";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { highlightStyleLayers, MODELED_DELINEATIONS_FILTER } from "src/app/shared/components/map/map-layer-styles";
import { ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { StormwaterJurisdictionService } from "src/app/shared/generated/api/stormwater-jurisdiction.service";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { LoadGeneratingUnitGridDto } from "src/app/shared/generated/model/models";

@Component({
    selector: "load-generating-units",
    imports: [PageHeaderComponent, AlertDisplayComponent, MapGridComponent, MapLayerComponent, MapLayerFeaturesComponent, MapLayerPanelComponent, AsyncPipe],
    templateUrl: "./load-generating-units.component.html",
    styleUrl: "./load-generating-units.component.scss",
})
export class LoadGeneratingUnitsComponent {
    public readonly MapLayerKey = MapLayerKey;
    public loadGeneratingUnits$: Observable<LoadGeneratingUnitGridDto[]>;
    public columnDefs: ColDef[];
    /** Where the map opens: the jurisdictions the user can see. */
    public mapBounds$: Observable<MapBounds>;
    public isLoading: boolean = true;

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    public readonly selectedStyleLayers = highlightStyleLayers();
    /** This is a modeling page: the delineations it offers are the ones the model analyzes, verified and provisional each as a layer of its own. */
    public readonly modeledDelineationsFilter = MODELED_DELINEATIONS_FILTER;
    /** The units are on when the page opens; the reference layers are there to switch on. */
    public readonly mapLayersOn = signal({
        loadGeneratingUnits: true,
        regionalSubbasins: false,
        jurisdictions: false,
        wqmps: false,
        verifiedDelineations: false,
        provisionalDelineations: false,
    });
    private readonly loadGeneratingUnitsLayer = viewChild<MapLayerComponent>("loadGeneratingUnitsLayer");
    private readonly regionalSubbasinsLayer = viewChild<MapLayerComponent>("regionalSubbasinsLayer");
    private readonly jurisdictionsLayer = viewChild<MapLayerComponent>("jurisdictionsLayer");
    private readonly wqmpsLayer = viewChild<MapLayerComponent>("wqmpsLayer");
    private readonly verifiedDelineationsLayer = viewChild<MapLayerComponent>("verifiedDelineationsLayer");
    private readonly provisionalDelineationsLayer = viewChild<MapLayerComponent>("provisionalDelineationsLayer");
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.mapLayersOn();
        return [
            panelItemForMapLayer("loadGeneratingUnits", MapLayerKey.LoadGeneratingUnits, "loadGeneratingUnit", on.loadGeneratingUnits, this.loadGeneratingUnitsLayer()),
            panelItemForMapLayer("regionalSubbasins", MapLayerKey.RegionalSubbasins, "regionalSubbasin", on.regionalSubbasins, this.regionalSubbasinsLayer()),
            panelItemForMapLayer("jurisdictions", MapLayerKey.Jurisdictions, "jurisdictionOrange", on.jurisdictions, this.jurisdictionsLayer()),
            panelItemForMapLayer("wqmps", MapLayerKey.WaterQualityManagementPlans, "wqmp", on.wqmps, this.wqmpsLayer()),
            {
                ...panelItemForMapLayer("verifiedDelineations", MapLayerKey.Delineations, "delineationVerified", on.verifiedDelineations, this.verifiedDelineationsLayer()),
                title: "Delineations (Verified)",
            },
            {
                ...panelItemForMapLayer(
                    "provisionalDelineations",
                    MapLayerKey.Delineations,
                    "delineationProvisional",
                    on.provisionalDelineations,
                    this.provisionalDelineationsLayer()
                ),
                title: "Delineations (Provisional)",
            },
        ];
    });

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    constructor(
        private loadGeneratingUnitService: LoadGeneratingUnitService,
        private jurisdictionService: StormwaterJurisdictionService,
        private utilityFunctionsService: UtilityFunctionsService,
        private alertService: AlertService
    ) {}

    ngOnInit(): void {
        this.columnDefs = [
            this.utilityFunctionsService.createIDLinkColumnDef("LGU ID", "LoadGeneratingUnitID", {
                InRouterLink: "/load-generating-units/",
            }),
            this.utilityFunctionsService.createLinkColumnDef("TreatmentBMP", "TreatmentBMPName", "TreatmentBMPID", {
                InRouterLink: "/treatment-bmps/",
                FieldDefinitionType: "TreatmentBMP",
            }),
            this.utilityFunctionsService.createLinkColumnDef("WaterQualityManagementPlan", "WaterQualityManagementPlanName", "WaterQualityManagementPlanID", {
                InRouterLink: "/water-quality-management-plans/",
                FieldDefinitionType: "WaterQualityManagementPlan",
            }),
            this.utilityFunctionsService.createLinkColumnDef("RegionalSubbasin", "RegionalSubbasinName", "RegionalSubbasinID", {
                InRouterLink: "/regional-subbasins/",
                FieldDefinitionType: "RegionalSubbasin",
            }),
            this.utilityFunctionsService.createBasicColumnDef("Model Basin", "ModelBasinKey"),
            this.utilityFunctionsService.createDateColumnDef("Date HRU Requested", "DateHRURequested", "short"),
            this.utilityFunctionsService.createBooleanColumnDef("Is Empty", "IsEmptyResponseFromHRUService"),
        ];
        this.loadGeneratingUnits$ = this.loadGeneratingUnitService.listLoadGeneratingUnit().pipe(tap(() => (this.isLoading = false)));
        this.mapBounds$ = this.jurisdictionService.getBoundingBoxStormwaterJurisdiction().pipe(map((boundingBox) => boundsOfBoundingBox(boundingBox) ?? ORANGE_COUNTY_BOUNDS));
    }
}
