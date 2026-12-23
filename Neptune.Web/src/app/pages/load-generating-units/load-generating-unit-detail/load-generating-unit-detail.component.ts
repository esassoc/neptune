import { Component, computed, OnInit, Input, signal, SimpleChanges, OnChanges, viewChild } from "@angular/core";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { FieldDefinitionComponent } from "src/app/shared/components/field-definition/field-definition.component";
import { FieldDefinitionTypeEnum } from "src/app/shared/generated/enum/field-definition-type-enum";
import { RouterModule } from "@angular/router";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapLayerFeaturesComponent } from "src/app/shared/components/map/map-layer-features/map-layer-features.component";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { highlightLegendRow, highlightStyleLayers } from "src/app/shared/components/map/map-layer-styles";
import { NeptuneMaplibreMapComponent } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { AsyncPipe, DatePipe, DecimalPipe } from "@angular/common";
import { LoadGeneratingUnitService } from "src/app/shared/generated/api/load-generating-unit.service";
import { LoadGeneratingUnitDto } from "src/app/shared/generated/model/load-generating-unit-dto";
import { HRULogDto } from "src/app/shared/generated/model/hru-log-dto";
import { HRUCharacteristicDto } from "src/app/shared/generated/model/hru-characteristic-dto";
import { Observable } from "rxjs";
import { UtilityFunctionsService } from "src/app/services/utility-functions.service";
import { HruCharacteristicsGridComponent } from "src/app/shared/components/hru-characteristics-grid/hru-characteristics-grid.component";

@Component({
    selector: "load-generating-unit-detail",
    templateUrl: "./load-generating-unit-detail.component.html",
    styleUrls: ["./load-generating-unit-detail.component.scss"],
    standalone: true,
    imports: [
        PageHeaderComponent,
        AlertDisplayComponent,
        NeptuneMaplibreMapComponent,
        MapLayerComponent,
        MapLayerFeaturesComponent,
        MapLayerPanelComponent,
        AsyncPipe,
        FieldDefinitionComponent,
        RouterModule,
        DatePipe,
        DecimalPipe,
        HruCharacteristicsGridComponent,
    ],
})
export class LoadGeneratingUnitDetailComponent implements OnInit, OnChanges {
    public readonly MapLayerKey = MapLayerKey;
    FieldDefinitionTypeEnum = FieldDefinitionTypeEnum;
    @Input() loadGeneratingUnitID!: number;
    public loadGeneratingUnit$!: Observable<LoadGeneratingUnitDto>;
    public hruCharacteristics$!: Observable<HRUCharacteristicDto[]>;

    // Map card. The map is drawn with MapLibre from layers the API serves (NPT-1165).
    public readonly unitStyleLayers = highlightStyleLayers();
    /** The unit itself is on when the page opens; the subbasins around it are there to switch on. */
    public readonly mapLayersOn = signal({ unit: true, regionalSubbasins: false });
    private readonly unitLayer = viewChild<MapLayerFeaturesComponent>("unitLayer");
    private readonly regionalSubbasinsLayer = viewChild<MapLayerComponent>("regionalSubbasinsLayer");
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.mapLayersOn();
        return [
            {
                key: "unit",
                title: "Load Generating Unit",
                visible: on.unit,
                legend: [highlightLegendRow("Load Generating Unit")],
                error: this.unitLayer()?.error() ? "The Load Generating Unit's shape could not be loaded." : null,
            },
            panelItemForMapLayer("regionalSubbasins", MapLayerKey.RegionalSubbasins, "regionalSubbasin", on.regionalSubbasins, this.regionalSubbasinsLayer()),
        ];
    });

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    constructor(private loadGeneratingUnitService: LoadGeneratingUnitService, private utilityFunctionsService: UtilityFunctionsService) {}

    ngOnInit(): void {
        this.loadData();
    }

    ngOnChanges(changes: SimpleChanges): void {
        if (changes["loadGeneratingUnitID"] && !changes["loadGeneratingUnitID"].firstChange) {
            this.loadData();
        }
    }

    private loadData(): void {
        this.loadGeneratingUnit$ = this.loadGeneratingUnitService.getLoadGeneratingUnit(this.loadGeneratingUnitID);
        this.hruCharacteristics$ = this.loadGeneratingUnitService.listHRUCharacteristicsLoadGeneratingUnit(this.loadGeneratingUnitID);
    }

    downloadHRURequest(hruLog: HRULogDto | null | undefined): void {
        if (hruLog?.HRURequest) {
            const json = typeof hruLog.HRURequest === "string" ? hruLog.HRURequest : JSON.stringify(hruLog.HRURequest, null, 2);
            const blob = new Blob([json], { type: "application/json" });
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = "HRURequest_LGU" + this.loadGeneratingUnitID + "_HRULog" + hruLog.HRULogID + ".json";
            a.click();
            window.URL.revokeObjectURL(url);
        }
    }

    downloadHRUResponse(hruLog: HRULogDto | null | undefined): void {
        if (hruLog?.HRUResponse) {
            const json = typeof hruLog.HRUResponse === "string" ? hruLog.HRUResponse : JSON.stringify(hruLog.HRUResponse, null, 2);
            const blob = new Blob([json], { type: "application/json" });
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = "HRUResponse_LGU" + this.loadGeneratingUnitID + "_HRULog" + hruLog.HRULogID + ".json";
            a.click();
            window.URL.revokeObjectURL(url);
        }
    }
}
