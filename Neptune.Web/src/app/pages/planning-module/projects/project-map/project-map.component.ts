import { Component, DestroyRef, Input, OnInit, computed, effect, inject, signal, untracked, viewChild } from "@angular/core";
import type { LngLatBoundsLike } from "maplibre-gl";
import { BehaviorSubject, distinctUntilChanged, filter, forkJoin, map, shareReplay, switchMap } from "rxjs";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { DelineationUpsertDto } from "src/app/shared/generated/model/delineation-upsert-dto";
import { ProjectService } from "src/app/shared/generated/api/project.service";
import { FieldDefinitionTypeEnum } from "src/app/shared/generated/enum/field-definition-type-enum";
import { TreatmentBMPTypeWithModelingAttributesDto } from "src/app/shared/generated/model/treatment-bmp-type-with-modeling-attributes-dto";
import { TreatmentBMPDisplayDto } from "src/app/shared/generated/model/treatment-bmp-display-dto";
import { FieldDefinitionComponent } from "src/app/shared/components/field-definition/field-definition.component";
import { CommonModule, DecimalPipe } from "@angular/common";
import {
    projectDelineationFeatures,
    projectTreatmentBMPPins,
    splitDelineationsBySelection,
    TREATMENT_BMP_ID_PROPERTY,
} from "src/app/pages/planning-module/projects/project-map/project-map-view";
import { boundsOfBoundingBox, boundsOfGeoJSON, MapBounds } from "src/app/shared/components/map/map-bounds";
import { MapGeojsonFeatureClick, MapGeojsonLayerComponent } from "src/app/shared/components/map/map-geojson-layer/map-geojson-layer.component";
import { INVENTORIED_BMPS_LAYER_TITLE, MapInventoriedBmpsLayerComponent } from "src/app/shared/components/map/map-inventoried-bmps-layer/map-inventoried-bmps-layer.component";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { MapLayerStyleLayer, MODELED_DELINEATIONS_FILTER, outlineStyleLayers, withOpacity } from "src/app/shared/components/map/map-layer-styles";
import { MAP_PIN_HEIGHT } from "src/app/shared/components/map/map-marker/map-marker.component";
import { MapPinClick, MapPointClusterLayerComponent } from "src/app/shared/components/map/map-point-cluster-layer/map-point-cluster-layer.component";
import { MapRasterLayerComponent } from "src/app/shared/components/map/map-raster-layer/map-raster-layer.component";
import { OC_STORMWATER_NETWORK_LEGEND_IMAGE, OC_STORMWATER_NETWORK_TILE_SIZE, OC_STORMWATER_NETWORK_TILES } from "src/app/shared/components/map/map-raster-sources";
import { treatmentBMPPinLabel } from "src/app/shared/components/map/map-treatment-bmp-popup";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { TreatmentBMPTypeService } from "src/app/shared/generated/api/treatment-bmp-type.service";
import { TreatmentBMPTypeCustomAttributeTypeDto } from "src/app/shared/generated/model/treatment-bmp-type-custom-attribute-type-dto";
import { TreatmentBMPTypeCustomAttributeTypeService } from "src/app/shared/generated/api/treatment-bmp-type-custom-attribute-type.service";
import { CustomAttributeTypePurposeEnum } from "src/app/shared/generated/enum/custom-attribute-type-purpose-enum";
import { CustomAttributeDataTypeEnum } from "src/app/shared/generated/enum/custom-attribute-data-type-enum";
import { CustomAttributeTypeDto } from "src/app/shared/generated/model/custom-attribute-type-dto";
import { PopperDirective } from "src/app/shared/directives/popper.directive";

/** The project's delineations: a blue wash with no outline, and the selected BMP's in yellow, as on the Leaflet map. */
const PROJECT_DELINEATION_COLOR = "#0000ff";
const PROJECT_DELINEATION_FILL_OPACITY = 0.2;
const SELECTED_DELINEATION_COLOR = "#ffff00";
/** Room left around a delineation the map goes to, in pixels. */
const SELECTED_DELINEATION_PADDING = 50;
/** The closest the map goes for one small delineation; closer than this the basemap is a blur. */
const CLOSEST_FIT_ZOOM = 18;

/** Which BMP is selected, and whether it was picked in the list (the map then goes to it) or on the map. */
interface ProjectMapSelection {
    treatmentBMPID: number | null;
    fromList: boolean;
}

type ProjectMapLayer = "projectDelineations" | "projectBMPs" | "regionalSubbasins" | "stormwaterNetwork" | "jurisdictions" | "wqmps" | "delineations" | "inventoriedBMPs";

//This component could use a fair amount of cleanup. It should likely be sent in the treatment bmps and delineations instead of grabbing them itself
@Component({
    selector: "project-map",
    templateUrl: "./project-map.component.html",
    styleUrls: ["./project-map.component.scss"],
    imports: [
        CommonModule,
        FieldDefinitionComponent,
        DecimalPipe,
        NeptuneMaplibreMapComponent,
        MapLayerComponent,
        MapLayerPanelComponent,
        MapGeojsonLayerComponent,
        MapPointClusterLayerComponent,
        MapRasterLayerComponent,
        MapInventoriedBmpsLayerComponent,
        PopperDirective,
    ],
})
export class ProjectMapComponent implements OnInit {
    public readonly MapLayerKey = MapLayerKey;

    private readonly destroyRef = inject(DestroyRef);

    private readonly projectIDSubject = new BehaviorSubject<number | null>(null);
    public readonly projectID$ = this.projectIDSubject.asObservable().pipe(
        filter((id): id is number => id != null && Number.isFinite(id)),
        distinctUntilChanged()
    );

    private _projectID: number;
    @Input("projectID")
    set projectID(value: number) {
        this._projectID = value;
        this.projectIDSubject.next(value);
    }
    get projectID(): number {
        return this._projectID;
    }

    public mapHeight: string = "750px";

    public selectedTreatmentBMP: TreatmentBMPDisplayDto;

    public fieldDefinitionTypeEnum = FieldDefinitionTypeEnum;
    public treatmentBMPTypes: Array<TreatmentBMPTypeWithModelingAttributesDto>;

    public delineations: DelineationUpsertDto[];

    public projectTreatmentBMPs: Array<TreatmentBMPDisplayDto>;
    public treatmentBMPTypeCustomAttributeTypes: TreatmentBMPTypeCustomAttributeTypeDto[];

    private readonly selectedTreatmentBMPSubject = new BehaviorSubject<TreatmentBMPDisplayDto | null>(null);
    public readonly selectedTreatmentBMP$ = this.selectedTreatmentBMPSubject.asObservable();
    public readonly selectedTreatmentBMPID$ = this.selectedTreatmentBMP$.pipe(
        map((bmp) => bmp?.TreatmentBMPID ?? null),
        distinctUntilChanged()
    );

    private readonly data$ = this.projectID$.pipe(
        switchMap((projectID) =>
            forkJoin({
                treatmentBMPs: this.projectService.listTreatmentBMPsByProjectIDProject(projectID),
                delineations: this.projectService.listDelineationsByProjectIDProject(projectID),
                boundingBox: this.projectService.getBoundingBoxByProjectIDProject(projectID),
                treatmentBMPTypes: this.treatmentBMPTypeService.listTreatmentBMPType(),
                treatmentBMPTypeCustomAttributeTypes:
                    this.treatmentBMPTypeCustomAttributeTypeService.getTreatmentBMPTypeCustomAttributeTypeByCustomAttributePurposeIDTreatmentBMPTypeCustomAttributeType(
                        CustomAttributeTypePurposeEnum.Modeling
                    ),
            })
        ),
        shareReplay(1)
    );

    public readonly projectTreatmentBMPs$ = this.data$.pipe(
        map((x) => x.treatmentBMPs ?? []),
        shareReplay(1)
    );
    /** Where the map opens: the project's BMPs and delineations, or the county when it has neither. */
    public readonly mapBounds$ = this.data$.pipe(
        map((x): MapBounds => boundsOfBoundingBox(x.boundingBox) ?? ORANGE_COUNTY_BOUNDS),
        shareReplay(1)
    );

    // The map is drawn with MapLibre from layers the API serves (NPT-1165). The project's own BMPs and
    // delineations are drawn from what this component has already fetched.
    public readonly treatmentBMPIDProperty = TREATMENT_BMP_ID_PROPERTY;
    private readonly mapHost = viewChild(NeptuneMaplibreMapComponent);
    private readonly selection = signal<ProjectMapSelection>({ treatmentBMPID: null, fromList: false });
    /** The selected BMP's id, for the map. (The template's list reads the same id from `selectedTreatmentBMPID$`.) */
    public readonly selectedOnMapID = computed(() => this.selection().treatmentBMPID);
    private readonly delineationFeatures = signal<GeoJSON.Feature[]>([]);
    private readonly delineationsBySelection = computed(() => splitDelineationsBySelection(this.delineationFeatures(), this.selectedOnMapID()));
    /** The selected BMP's delineation; null when it has none. */
    public readonly selectedDelineation = computed(() => this.delineationsBySelection().selected);
    public readonly otherDelineations = computed(() => this.delineationsBySelection().others);
    public readonly treatmentBMPPins = signal<GeoJSON.FeatureCollection | null>(null);
    /** A BMP picked in the list that has no delineation to go to is gone to by its pin. */
    public readonly goToSelectedPin = computed(() => this.selection().fromList && this.selectedDelineation() === null);
    public readonly pinLabel = treatmentBMPPinLabel;
    /** Extra room at the top, so a pin on the northern edge isn't cut off: a pin is drawn above its point. */
    public readonly mapBoundsPadding = { top: 20 + MAP_PIN_HEIGHT, bottom: 20, left: 20, right: 20 };

    public readonly projectDelineationStyleLayers: MapLayerStyleLayer[] = [
        { id: "fill", type: "fill", paint: { "fill-color": PROJECT_DELINEATION_COLOR, "fill-opacity": PROJECT_DELINEATION_FILL_OPACITY } },
    ];
    public readonly selectedDelineationStyleLayers = outlineStyleLayers(SELECTED_DELINEATION_COLOR, 3, PROJECT_DELINEATION_FILL_OPACITY);
    public readonly stormwaterNetworkTiles = OC_STORMWATER_NETWORK_TILES;
    public readonly stormwaterNetworkTileSize = OC_STORMWATER_NETWORK_TILE_SIZE;
    /** This is a modeling page: the delineations it offers for reference are the ones the model analyzes. */
    public readonly modeledDelineationsFilter = MODELED_DELINEATIONS_FILTER;

    /** The project's own shapes and the stormwater network are on when the map opens; the rest are there to switch on. */
    public readonly mapLayersOn = signal<Record<ProjectMapLayer, boolean>>({
        projectDelineations: true,
        projectBMPs: true,
        regionalSubbasins: false,
        stormwaterNetwork: true,
        jurisdictions: false,
        wqmps: false,
        delineations: false,
        inventoriedBMPs: false,
    });
    private readonly regionalSubbasinsLayer = viewChild<MapLayerComponent>("regionalSubbasinsLayer");
    private readonly jurisdictionsLayer = viewChild<MapLayerComponent>("jurisdictionsLayer");
    private readonly wqmpsLayer = viewChild<MapLayerComponent>("wqmpsLayer");
    private readonly delineationsLayer = viewChild<MapLayerComponent>("delineationsLayer");
    private readonly inventoriedBMPsLayer = viewChild<MapInventoriedBmpsLayerComponent>("inventoriedBMPsLayer");
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.mapLayersOn();
        return [
            { key: "projectBMPs", title: "Project BMPs", visible: on.projectBMPs, pin: "violet" },
            {
                key: "projectDelineations",
                title: "Project Delineations",
                visible: on.projectDelineations,
                legend: [
                    { label: "Delineation", fill: withOpacity(PROJECT_DELINEATION_COLOR, PROJECT_DELINEATION_FILL_OPACITY) },
                    { label: "Selected BMP's delineation", fill: withOpacity(SELECTED_DELINEATION_COLOR, PROJECT_DELINEATION_FILL_OPACITY), stroke: SELECTED_DELINEATION_COLOR },
                ],
            },
            panelItemForMapLayer("regionalSubbasins", MapLayerKey.RegionalSubbasins, "regionalSubbasin", on.regionalSubbasins, this.regionalSubbasinsLayer()),
            { key: "stormwaterNetwork", title: "Stormwater Network", visible: on.stormwaterNetwork, legendImageUrl: OC_STORMWATER_NETWORK_LEGEND_IMAGE },
            panelItemForMapLayer("jurisdictions", MapLayerKey.Jurisdictions, "jurisdictionOrange", on.jurisdictions, this.jurisdictionsLayer()),
            panelItemForMapLayer("wqmps", MapLayerKey.WaterQualityManagementPlans, "wqmp", on.wqmps, this.wqmpsLayer()),
            panelItemForMapLayer("delineations", MapLayerKey.Delineations, "delineationVerified", on.delineations, this.delineationsLayer()),
            { key: "inventoriedBMPs", title: INVENTORIED_BMPS_LAYER_TITLE, visible: on.inventoriedBMPs, pin: "orange", error: this.inventoriedBMPsLayer()?.error() ?? null },
        ];
    });

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    constructor(
        private projectService: ProjectService,
        private treatmentBMPTypeService: TreatmentBMPTypeService,
        private treatmentBMPTypeCustomAttributeTypeService: TreatmentBMPTypeCustomAttributeTypeService
    ) {
        // A BMP picked in the list: the map goes to its delineation. (One with no delineation is gone to
        // by its pin: see `goToSelectedPin`.) A BMP picked on the map is already in view.
        effect(() => {
            const map = this.mapHost()?.map();
            const selection = this.selection();
            const delineation = this.selectedDelineation();
            if (!map || !selection.fromList || !delineation || !isMapUsable(map)) {
                return;
            }
            const bounds = boundsOfGeoJSON(delineation);
            if (bounds) {
                untracked(() => map.fitBounds(bounds as LngLatBoundsLike, { padding: SELECTED_DELINEATION_PADDING, maxZoom: CLOSEST_FIT_ZOOM, animate: false }));
            }
        });
    }

    public ngOnInit(): void {
        this.data$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((data) => {
            this.projectTreatmentBMPs = data.treatmentBMPs ?? [];
            this.delineations = data.delineations ?? [];
            this.treatmentBMPTypes = data.treatmentBMPTypes ?? [];
            this.treatmentBMPTypeCustomAttributeTypes = data.treatmentBMPTypeCustomAttributeTypes ?? [];

            this.delineationFeatures.set(projectDelineationFeatures(this.delineations));
            this.treatmentBMPPins.set(projectTreatmentBMPPins(this.projectTreatmentBMPs));

            // The first BMP's details show under the map from the start. The map stays on the whole project.
            if (this.projectTreatmentBMPs.length > 0) {
                this.select(this.projectTreatmentBMPs[0].TreatmentBMPID, false);
            } else {
                this.select(null, false);
            }
        });
    }

    /** A BMP was picked in the list. */
    public selectTreatmentBMP(treatmentBMPID: number): void {
        this.select(treatmentBMPID, true);
    }

    /** A BMP's pin was clicked on the map. */
    public selectTreatmentBMPFromPin(click: MapPinClick): void {
        this.select(Number(click.id), false);
    }

    /** A delineation was clicked on the map: its BMP is selected. */
    public selectTreatmentBMPFromDelineation(click: MapGeojsonFeatureClick): void {
        const treatmentBMPID = Number(click.properties[TREATMENT_BMP_ID_PROPERTY]);
        if (Number.isFinite(treatmentBMPID)) {
            this.select(treatmentBMPID, false);
        }
    }

    private select(treatmentBMPID: number | null, fromList: boolean): void {
        this.selectedTreatmentBMP = treatmentBMPID === null ? undefined : (this.projectTreatmentBMPs ?? []).find((x) => x.TreatmentBMPID == treatmentBMPID);
        this.selectedTreatmentBMPSubject.next(this.selectedTreatmentBMP ?? null);
        this.selection.set({ treatmentBMPID: this.selectedTreatmentBMP?.TreatmentBMPID ?? null, fromList });
    }

    public getTreatmentBMPTypeCustomAttributeTypesForTreatmentBMPType(treatmentBMPTypeID: number) {
        return this.treatmentBMPTypeCustomAttributeTypes.filter((x) => x.TreatmentBMPTypeID == treatmentBMPTypeID);
    }

    public getCustomAttributeFieldsToDisplay(treatmentBMPTypeID: number): Array<CustomAttributeTypeDto> {
        return this.getTreatmentBMPTypeCustomAttributeTypesForTreatmentBMPType(treatmentBMPTypeID)
            .sort((a, b) => a.SortOrder - b.SortOrder)
            .map((x) => x.CustomAttributeType);
    }

    public isFieldWithDropdown(customAttributeDataTypeID: number): boolean {
        return customAttributeDataTypeID == CustomAttributeDataTypeEnum.PickFromList;
    }

    public getIndexOfCustomAttribute(customAttributeTypeID: number): number {
        let value = this.selectedTreatmentBMP.CustomAttributes.findIndex((x) => x.CustomAttributeTypeID == customAttributeTypeID);
        return value;
    }

    public treatmentBMPHasDelineation(treatmentBMPID: number) {
        return this.delineations?.find((x) => x.TreatmentBMPID == treatmentBMPID) != null;
    }

    public getDelineationAreaForTreatmentBMP(treatmentBMPID: number) {
        let delineation = this.delineations?.find((x) => x.TreatmentBMPID == treatmentBMPID);

        if (delineation?.DelineationArea == null) {
            return "Not provided yet";
        }

        return `${delineation.DelineationArea} ac`;
    }
}
