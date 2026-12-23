import { AsyncPipe } from "@angular/common";
import { Component, computed, signal, viewChild } from "@angular/core";
import { ColDef } from "ag-grid-community";
import { map, Observable, shareReplay } from "rxjs";
import { UtilityFunctionsService } from "src/app/services/utility-functions.service";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { CustomRichTextComponent } from "src/app/shared/components/custom-rich-text/custom-rich-text.component";
import { boundsOfBoundingBox, MapBounds } from "src/app/shared/components/map/map-bounds";
import { MapGridComponent } from "src/app/shared/components/map/map-grid/map-grid.component";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapLayerFeaturesComponent } from "src/app/shared/components/map/map-layer-features/map-layer-features.component";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { highlightStyleLayers } from "src/app/shared/components/map/map-layer-styles";
import { MapZoomHintComponent } from "src/app/shared/components/map/map-zoom-hint/map-zoom-hint.component";
import { ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { ParcelService } from "src/app/shared/generated/api/parcel.service";
import { StormwaterJurisdictionService } from "src/app/shared/generated/api/stormwater-jurisdiction.service";
import { NeptunePageTypeEnum } from "src/app/shared/generated/enum/neptune-page-type-enum";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { ParcelGridDto } from "src/app/shared/generated/model/parcel-grid-dto";

/** Parcels are drawn from this zoom in; there are too many to draw the whole county's. */
const PARCELS_MIN_ZOOM = 13;

@Component({
    selector: "parcels",
    standalone: true,
    imports: [
        PageHeaderComponent,
        AlertDisplayComponent,
        CustomRichTextComponent,
        MapGridComponent,
        MapLayerComponent,
        MapLayerFeaturesComponent,
        MapLayerPanelComponent,
        MapZoomHintComponent,
        AsyncPipe,
    ],
    templateUrl: "./parcels.component.html",
})
export class ParcelsComponent {
    public readonly MapLayerKey = MapLayerKey;
    public parcels$: Observable<ParcelGridDto[]>;
    /** Where the map opens: the jurisdictions the user can see. */
    public mapBounds$: Observable<MapBounds>;
    public columnDefs: ColDef[];
    public customRichTextTypeID: number = NeptunePageTypeEnum.ParcelList;

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    public readonly selectedStyleLayers = highlightStyleLayers();
    public readonly mapLayersOn = signal({ parcels: true });
    private readonly parcelsLayer = viewChild<MapLayerComponent>("parcelsLayer");
    public readonly parcelsMinZoom = computed(() => this.parcelsLayer()?.served()?.MinZoom ?? PARCELS_MIN_ZOOM);
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => [
        panelItemForMapLayer("parcels", MapLayerKey.Parcels, "parcel", this.mapLayersOn().parcels, this.parcelsLayer()),
    ]);

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    constructor(
        private parcelService: ParcelService,
        private stormwaterJurisdictionService: StormwaterJurisdictionService,
        private utilityFunctionsService: UtilityFunctionsService
    ) {}

    ngOnInit(): void {
        this.columnDefs = [
            this.utilityFunctionsService.createBasicColumnDef("APN", "ParcelNumber"),
            this.utilityFunctionsService.createBasicColumnDef("Address", "ParcelAddress"),
            this.utilityFunctionsService.createBasicColumnDef("City/State", "ParcelCityState"),
            this.utilityFunctionsService.createBasicColumnDef("ZIP", "ParcelZipCode"),
            this.utilityFunctionsService.createDecimalColumnDef("Area (acres)", "ParcelAreaInAcres", { DecimalPlacesToDisplay: 2 }),
        ];

        this.parcels$ = this.parcelService.listParcel().pipe(shareReplay(1));
        this.mapBounds$ = this.stormwaterJurisdictionService.getBoundingBoxStormwaterJurisdiction().pipe(map((boundingBox) => boundsOfBoundingBox(boundingBox) ?? ORANGE_COUNTY_BOUNDS));
    }
}
