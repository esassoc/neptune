import { Component, computed, Input, OnInit, signal, viewChild } from "@angular/core";
import type { FilterSpecification } from "maplibre-gl";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapLayerFeaturesComponent } from "src/app/shared/components/map/map-layer-features/map-layer-features.component";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { highlightLegendRow, highlightStyleLayers } from "src/app/shared/components/map/map-layer-styles";
import { NeptuneMaplibreMapComponent } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { NeptuneGridComponent } from "src/app/shared/components/neptune-grid/neptune-grid.component";
import { AsyncPipe, DecimalPipe } from "@angular/common";
import { RegionalSubbasinService } from "src/app/shared/generated/api/regional-subbasin.service";
import { RegionalSubbasinDto } from "src/app/shared/generated/model/regional-subbasin-dto";
import { ColDef } from "ag-grid-community";
import { Observable, tap } from "rxjs";
import { UtilityFunctionsService } from "src/app/services/utility-functions.service";
import { FieldDefinitionComponent } from "src/app/shared/components/field-definition/field-definition.component";
import { HRUCharacteristicDto } from "src/app/shared/generated/model/hru-characteristic-dto";
import { LandUseTableComponent } from "src/app/shared/components/land-use-table/land-use-table.component";
import { GroupByPipe } from "src/app/shared/pipes/group-by.pipe";
import { TreatmentBMPHRUCharacteristicsSummarySimpleDto } from "src/app/shared/generated/model/treatment-bmphru-characteristics-summary-simple-dto";
import { SumPipe } from "src/app/shared/pipes/sum.pipe";
import { RouterLink } from "@angular/router";
import { LoadGeneratingUnitGridDto } from "src/app/shared/generated/model/models";
import { HruCharacteristicsGridComponent } from "src/app/shared/components/hru-characteristics-grid/hru-characteristics-grid.component";

@Component({
    selector: "regional-subbasin-detail",
    templateUrl: "./regional-subbasin-detail.component.html",
    styleUrls: ["./regional-subbasin-detail.component.scss"],
    standalone: true,
    imports: [
        PageHeaderComponent,
        AlertDisplayComponent,
        NeptuneMaplibreMapComponent,
        MapLayerComponent,
        MapLayerFeaturesComponent,
        MapLayerPanelComponent,
        NeptuneGridComponent,
        AsyncPipe,
        DecimalPipe,
        FieldDefinitionComponent,
        LandUseTableComponent,
        RouterLink,
        HruCharacteristicsGridComponent,
    ],
})
export class RegionalSubbasinDetailComponent implements OnInit {
    public readonly MapLayerKey = MapLayerKey;
    @Input() regionalSubbasinID!: number;
    public regionalSubbasin$: Observable<RegionalSubbasinDto>;
    public isLoading = true;
    public landUseStats$: Observable<any[]>;
    public loadGeneratingUnits$!: Observable<LoadGeneratingUnitGridDto[]>;

    // Location card. The map is drawn with MapLibre from layers the API serves (NPT-1165).
    /** The subbasin shown, as a number: the route hands the id over as text. Null until the page has read it. */
    private readonly shownRegionalSubbasinID = signal<number | null>(null);
    /** The one subbasin to fetch whole, outline in yellow and open the map on. */
    public readonly subbasinIDs = computed<number[]>(() => {
        const id = this.shownRegionalSubbasinID();
        return id === null ? [] : [id];
    });
    /** The Load Generating Units layer holds all of them; this keeps the ones in this subbasin. */
    public readonly loadGeneratingUnitsFilter = computed<FilterSpecification>(
        () => ["==", ["get", "RegionalSubbasinID"], this.shownRegionalSubbasinID() ?? -1] as unknown as FilterSpecification
    );
    public readonly subbasinStyleLayers = highlightStyleLayers();
    public readonly mapLayersOn = signal({ subbasin: true, loadGeneratingUnits: true });
    private readonly subbasinLayer = viewChild<MapLayerFeaturesComponent>("subbasinLayer");
    private readonly loadGeneratingUnitsLayer = viewChild<MapLayerComponent>("loadGeneratingUnitsLayer");
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.mapLayersOn();
        return [
            {
                key: "subbasin",
                title: "Regional Subbasin",
                visible: on.subbasin,
                legend: [highlightLegendRow("Regional Subbasin")],
                error: this.subbasinLayer()?.error() ? "The Regional Subbasin's shape could not be loaded." : null,
            },
            panelItemForMapLayer("loadGeneratingUnits", MapLayerKey.LoadGeneratingUnits, "loadGeneratingUnit", on.loadGeneratingUnits, this.loadGeneratingUnitsLayer()),
        ];
    });

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    public hruCharacteristics$!: Observable<HRUCharacteristicDto[]>;
    public landUseStatsColumnDefs: ColDef[];
    public loadGeneratingUnitsColumnDefs: ColDef[];
    public hruCharacteristicsSummaries: TreatmentBMPHRUCharacteristicsSummarySimpleDto[] = [];

    constructor(
        private regionalSubbasinService: RegionalSubbasinService,
        private utilityFunctionsService: UtilityFunctionsService,
        private groupByPipe: GroupByPipe,
        private sumPipe: SumPipe
    ) {}

    ngOnInit(): void {
        this.landUseStatsColumnDefs = [
            this.utilityFunctionsService.createBasicColumnDef("Land Use", "LandUse"),
            this.utilityFunctionsService.createDecimalColumnDef("Area (ac)", "Area"),
            this.utilityFunctionsService.createDecimalColumnDef("Impervious Cover (ac)", "ImperviousCover"),
        ];
        this.loadGeneratingUnitsColumnDefs = [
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
        this.loadData();
    }

    ngOnChanges(changes: any): void {
        if (changes["regionalSubbasinID"] && !changes["regionalSubbasinID"].firstChange) {
            this.loadData();
        }
    }

    private loadData(): void {
        const regionalSubbasinID = Number(this.regionalSubbasinID);
        this.shownRegionalSubbasinID.set(Number.isFinite(regionalSubbasinID) ? regionalSubbasinID : null);
        this.regionalSubbasin$ = this.regionalSubbasinService.getRegionalSubbasin(this.regionalSubbasinID);
        this.loadGeneratingUnits$ = this.regionalSubbasinService.listLoadGeneratingUnitsRegionalSubbasin(this.regionalSubbasinID);
        this.hruCharacteristics$ = this.regionalSubbasinService.listHRUCharacteristicsRegionalSubbasin(this.regionalSubbasinID).pipe(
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
    }
}
