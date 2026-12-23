import { Component, computed, signal, viewChild } from "@angular/core";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { AsyncPipe } from "@angular/common";
import { ColDef } from "ag-grid-community";
import { map, Observable, tap } from "rxjs";
import { StormwaterJurisdictionService } from "src/app/shared/generated/api/stormwater-jurisdiction.service";
import { StormwaterJurisdictionGridDto } from "src/app/shared/generated/model/stormwater-jurisdiction-grid-dto";
import { UtilityFunctionsService } from "src/app/services/utility-functions.service";
import { AlertService } from "src/app/shared/services/alert.service";
import { NeptunePageTypeEnum } from "src/app/shared/generated/enum/neptune-page-type-enum";
import { boundsOfBoundingBox, MapBounds } from "src/app/shared/components/map/map-bounds";
import { MapGridComponent } from "src/app/shared/components/map/map-grid/map-grid.component";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapLayerFeaturesComponent } from "src/app/shared/components/map/map-layer-features/map-layer-features.component";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { highlightStyleLayers } from "src/app/shared/components/map/map-layer-styles";
import { ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

@Component({
    selector: "jurisdictions",
    standalone: true,
    imports: [PageHeaderComponent, AlertDisplayComponent, MapGridComponent, MapLayerComponent, MapLayerFeaturesComponent, MapLayerPanelComponent, AsyncPipe],
    templateUrl: "./jurisdictions.component.html",
    styleUrl: "./jurisdictions.component.scss",
})
export class JurisdictionsComponent {
    public readonly MapLayerKey = MapLayerKey;
    public jurisdictions$: Observable<StormwaterJurisdictionGridDto[]>;
    public columnDefs: ColDef[];
    public customRichTextTypeID = NeptunePageTypeEnum.Jurisdiction;
    /** Where the map opens: the jurisdictions the user can see. */
    public mapBounds$: Observable<MapBounds>;
    public isLoading: boolean = true;

    // The map is drawn with MapLibre from layers the API serves (NPT-1165). A click on the map selects the
    // jurisdiction's row; a click on a row only moves the map, and leaves the grid alone, so the row's Name
    // link still works (NPT-1061-2).
    public readonly selectedStyleLayers = highlightStyleLayers();
    public readonly mapLayersOn = signal({ jurisdictions: true });
    private readonly jurisdictionsLayer = viewChild<MapLayerComponent>("jurisdictionsLayer");
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => [
        panelItemForMapLayer("jurisdictions", MapLayerKey.Jurisdictions, "jurisdictionOrange", this.mapLayersOn().jurisdictions, this.jurisdictionsLayer()),
    ]);

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    constructor(private jurisdictionService: StormwaterJurisdictionService, private utilityFunctionsService: UtilityFunctionsService, private alertService: AlertService) {}

    ngOnInit(): void {
        this.columnDefs = [
            this.utilityFunctionsService.createLinkColumnDef("Name", "StormwaterJurisdictionName", "StormwaterJurisdictionID", {
                InRouterLink: "/jurisdictions/",
            }),
            this.utilityFunctionsService.createBasicColumnDef("# of Users", "NumberOfUsers"),
            this.utilityFunctionsService.createBasicColumnDef("# of BMPs", "NumberOfBMPs"),
            this.utilityFunctionsService.createBasicColumnDef("Public BMP Visibility", "StormwaterJurisdictionPublicBMPVisibilityTypeName"),
            this.utilityFunctionsService.createBasicColumnDef("Public WQMP Visibility", "StormwaterJurisdictionPublicWQMPVisibilityTypeName"),
        ];
        this.jurisdictions$ = this.jurisdictionService.listStormwaterJurisdiction().pipe(tap(() => (this.isLoading = false)));
        this.mapBounds$ = this.jurisdictionService.getBoundingBoxStormwaterJurisdiction().pipe(map((boundingBox) => boundsOfBoundingBox(boundingBox) ?? ORANGE_COUNTY_BOUNDS));
    }
}
