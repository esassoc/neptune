import { Component, computed, signal, viewChild } from "@angular/core";
import { PageHeaderComponent } from "../../../../shared/components/page-header/page-header.component";
import { NeptunePageTypeEnum } from "src/app/shared/generated/enum/neptune-page-type-enum";
import type { FilterSpecification, LngLatBoundsLike } from "maplibre-gl";
import { AsyncPipe } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { Router, RouterLink } from "@angular/router";
import { Input } from "@angular/core";
import { Observable } from "rxjs";
import { tap } from "rxjs/operators";
import { OnlandVisualTrashAssessmentAreaService } from "src/app/shared/generated/api/onland-visual-trash-assessment-area.service";
import { OnlandVisualTrashAssessmentAreaDetailDto } from "src/app/shared/generated/model/onland-visual-trash-assessment-area-detail-dto";
import { OnlandVisualTrashAssessmentAreaGeometryDto } from "src/app/shared/generated/model/onland-visual-trash-assessment-area-geometry-dto";
import { OvtaAreaSourceTypeEnum } from "src/app/shared/generated/enum/ovta-area-source-type-enum";
import { BtnGroupRadioInputComponent, IBtnGroupRadioInputOption } from "src/app/shared/components/inputs/btn-group-radio-input/btn-group-radio-input.component";
import { PARCELS_MIN_ZOOM, PARCELS_ZOOM_HINT, parcelsWithPlansPanelItem, selectedLandUseBlockStyleLayers } from "src/app/pages/trash-module/ovta-workflow/ovta-workflow-map-layers";
import { landUseBlockIsInJurisdiction } from "src/app/pages/trash-module/ovta-workflow/ovta-workflow-map-rules";
import { boundsOfBoundingBox, boundsOfGeoJSON, MapBounds } from "src/app/shared/components/map/map-bounds";
import type { MapDrawGeometry } from "src/app/shared/components/map/map-draw.service";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { MapLayerSelectionComponent } from "src/app/shared/components/map/map-layer-selection/map-layer-selection.component";
import { highlightLegendRow, highlightStyleLayers, keepIDsFilter } from "src/app/shared/components/map/map-layer-styles";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapOvtaAreaLayerComponent, OVTA_TRANSECT_LAYER_TITLE, OVTA_TRANSECT_LEGEND } from "src/app/shared/components/map/map-ovta-area-layer/map-ovta-area-layer.component";
import { MapPolygonEditorComponent } from "src/app/shared/components/map/map-polygon-editor/map-polygon-editor.component";
import { featureOfGeometry, polygonGeometryOf } from "src/app/shared/components/map/map-polygon-geometry";
import { MapZoomHintComponent } from "src/app/shared/components/map/map-zoom-hint/map-zoom-hint.component";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

// NPT-1066: the edit page offers the create workflow's Land Use Block / Parcel source types
// plus freehand drawing. OvtaAreaSourceTypeEnum only covers LUB/Parcel, so "Draw" is a local
// sentinel for the manual-geometry mode.
type EditMode = OvtaAreaSourceTypeEnum | "Draw";

/** A map that goes to a small shape stops zooming in here. */
const CLOSEST_FIT_ZOOM = 18;

@Component({
    selector: "trash-ovta-area-edit-location",
    imports: [
        PageHeaderComponent,
        NeptuneMaplibreMapComponent,
        MapLayerComponent,
        MapLayerPanelComponent,
        MapLayerSelectionComponent,
        MapOvtaAreaLayerComponent,
        MapPolygonEditorComponent,
        MapZoomHintComponent,
        AsyncPipe,
        FormsModule,
        RouterLink,
        BtnGroupRadioInputComponent,
    ],
    templateUrl: "./trash-ovta-area-edit-location.component.html",
    styleUrl: "./trash-ovta-area-edit-location.component.scss",
})
export class TrashOvtaAreaEditLocationComponent {
    public readonly MapLayerKey = MapLayerKey;
    public customRichTextTypeID = NeptunePageTypeEnum.EditOVTAArea;
    public OvtaAreaSourceTypeEnum = OvtaAreaSourceTypeEnum;

    public onlandVisualTrashAssessmentArea$: Observable<OnlandVisualTrashAssessmentAreaDetailDto>;
    public mapHeight = window.innerHeight - window.innerHeight * 0.4 + "px";

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    private readonly mapHost = viewChild(NeptuneMaplibreMapComponent);
    /** Where the map opens: on the area. */
    public readonly mapBounds = signal<MapBounds>(ORANGE_COUNTY_BOUNDS);

    /** The parcels, or the land use blocks, the area is to be rebuilt from. A click on the map adds or removes one. */
    public readonly selectedParcelIDs = signal<number[]>([]);
    public readonly selectedLandUseBlockIDs = signal<number[]>([]);
    public readonly selectedParcelStyleLayers = highlightStyleLayers();
    public readonly selectedLandUseBlockStyleLayers = selectedLandUseBlockStyleLayers();
    private readonly parcelSelection = viewChild<MapLayerSelectionComponent>("parcelSelection");
    private readonly landUseBlockSelection = viewChild<MapLayerSelectionComponent>("landUseBlockSelection");

    // NPT-1066: default to Draw so opening the page shows the existing geometry, editable —
    // preserving the prior behavior. The user opts into LUB/Parcel to rebuild from a selection.
    // A signal behind a plain property, so the toggle can stay two-way bound and the map still follows.
    private readonly editMode = signal<EditMode>("Draw");
    public get mode(): EditMode {
        return this.editMode();
    }
    public set mode(value: EditMode) {
        this.editMode.set(value);
    }
    public sourceTypeOptions: IBtnGroupRadioInputOption[] = [];
    public jurisdictionHasLandUseBlocks = false;
    private readonly stormwaterJurisdictionID = signal<number | null>(null);

    /**
     * The area's shape in Draw mode: what was loaded, then whatever the user has made of it with the
     * drawing tools. Null once it has been deleted and not yet drawn again. This is what Save sends.
     */
    public readonly drawnGeometry = signal<MapDrawGeometry | null>(null);
    // Captured from the loaded detail DTO so coming back to Draw mode starts from the saved shape again.
    private savedGeometry: MapDrawGeometry | null = null;

    /** While picking land use blocks, only the area's own jurisdiction's are drawn: the ones that can be picked. */
    public readonly landUseBlocksFilter = computed<FilterSpecification | null>(() => {
        const jurisdictionID = this.stormwaterJurisdictionID();
        return this.editMode() === OvtaAreaSourceTypeEnum.LandUseBlock ? keepIDsFilter("StormwaterJurisdictionID", jurisdictionID == null ? [] : [jurisdictionID]) : null;
    });
    public readonly canSelectLandUseBlock = (properties: Record<string, unknown>): boolean => landUseBlockIsInJurisdiction(properties, this.stormwaterJurisdictionID());
    /** The jurisdiction's assessment areas, as a backdrop. */
    public readonly areasFilter = computed<FilterSpecification | null>(() => {
        const jurisdictionID = this.stormwaterJurisdictionID();
        return keepIDsFilter("StormwaterJurisdictionID", jurisdictionID == null ? [] : [jurisdictionID]);
    });
    /** A click picks a parcel or a block, unless "View Drainage Areas" has the clicks. */
    public readonly isSelectionClickable = computed(() => !(this.mapHost()?.isTracingDrainageArea() ?? false));

    public readonly parcelsMinZoom = PARCELS_MIN_ZOOM;
    public readonly parcelsZoomHint = PARCELS_ZOOM_HINT;

    /** The land use blocks, the jurisdiction's areas and the transect are on when the map opens. */
    public readonly mapLayersOn = signal({ landUseBlocks: true, areas: true, transect: true, parcels: true, selection: true });
    private readonly landUseBlocksLayer = viewChild<MapLayerComponent>("landUseBlocksLayer");
    private readonly areasLayer = viewChild<MapLayerComponent>("areasLayer");
    private readonly parcelsLayer = viewChild<MapLayerComponent>("parcelsLayer");
    private readonly parcelsWithPlansLayer = viewChild<MapLayerComponent>("parcelsWithPlansLayer");
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.mapLayersOn();
        const mode = this.editMode();
        return [
            ...(mode === "Draw"
                ? []
                : [
                      {
                          key: "selection",
                          title: mode === OvtaAreaSourceTypeEnum.Parcel ? "Selected Parcels" : "Selected Land Use Blocks",
                          visible: on.selection,
                          legend: [highlightLegendRow("Selected")],
                      },
                  ]),
            ...(mode === OvtaAreaSourceTypeEnum.Parcel ? [parcelsWithPlansPanelItem("parcels", on.parcels, this.parcelsLayer(), this.parcelsWithPlansLayer())] : []),
            { key: "transect", title: OVTA_TRANSECT_LAYER_TITLE, visible: on.transect, legend: OVTA_TRANSECT_LEGEND },
            panelItemForMapLayer("landUseBlocks", MapLayerKey.LandUseBlocks, "landUseBlock", on.landUseBlocks, this.landUseBlocksLayer()),
            panelItemForMapLayer("areas", MapLayerKey.OnlandVisualTrashAssessmentAreas, "ovtaScore", on.areas, this.areasLayer()),
        ];
    });

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    @Input() onlandVisualTrashAssessmentAreaID!: number;
    constructor(
        private router: Router,
        private onlandVisualTrashAssessmentAreaService: OnlandVisualTrashAssessmentAreaService
    ) {}

    ngOnInit(): void {
        this.onlandVisualTrashAssessmentArea$ = this.onlandVisualTrashAssessmentAreaService.getOnlandVisualTrashAssessmentArea(this.onlandVisualTrashAssessmentAreaID).pipe(
            tap((dto) => {
                this.savedGeometry = polygonGeometryOf(dto.Geometry);
                this.drawnGeometry.set(this.savedGeometry);
                this.mapBounds.set(boundsOfBoundingBox(dto.BoundingBox) ?? boundsOfGeoJSON(this.savedGeometry) ?? ORANGE_COUNTY_BOUNDS);
                this.stormwaterJurisdictionID.set(dto.StormwaterJurisdictionID ?? null);
                this.jurisdictionHasLandUseBlocks = dto.JurisdictionHasLandUseBlocks;
                // Mirrors the create workflow's toggle; the Land Use Blocks option is disabled
                // when the jurisdiction has none. "Draw" keeps the freehand option.
                this.sourceTypeOptions = [
                    { label: "Land Use Blocks", value: OvtaAreaSourceTypeEnum.LandUseBlock, disabled: !dto.JurisdictionHasLandUseBlocks },
                    { label: "Parcels", value: OvtaAreaSourceTypeEnum.Parcel },
                    { label: "Draw", value: "Draw" },
                ];
            })
        );
    }

    public save(ovtaAreaID) {
        const ovtaGeometryDto = new OnlandVisualTrashAssessmentAreaGeometryDto();
        ovtaGeometryDto.OnlandVisualTrashAssessmentAreaID = ovtaAreaID;
        if (this.mode === OvtaAreaSourceTypeEnum.LandUseBlock) {
            ovtaGeometryDto.OvtaAreaSourceTypeID = OvtaAreaSourceTypeEnum.LandUseBlock;
            ovtaGeometryDto.SelectedLandUseBlockIDs = this.selectedLandUseBlockIDs();
        } else if (this.mode === OvtaAreaSourceTypeEnum.Parcel) {
            ovtaGeometryDto.OvtaAreaSourceTypeID = OvtaAreaSourceTypeEnum.Parcel;
            ovtaGeometryDto.ParcelIDs = this.selectedParcelIDs();
        } else {
            // Draw: send the manually drawn geometry; null source type tells the API to use it.
            ovtaGeometryDto.OvtaAreaSourceTypeID = null;
            const geometry = this.drawnGeometry();
            ovtaGeometryDto.GeometryAsGeoJson = geometry ? JSON.stringify(featureOfGeometry(geometry)) : null;
        }
        this.onlandVisualTrashAssessmentAreaService.updateOnlandVisualTrashAssessmentWithParcelsOnlandVisualTrashAssessmentArea(ovtaAreaID, ovtaGeometryDto).subscribe((x) => {
            this.router.navigate(`trash/onland-visual-trash-assessment-areas/${ovtaAreaID}`.split("/"));
        });
    }

    /** NPT-1066: swap between Land Use Block / Parcel / Draw. The template draws each mode's own
     *  layers and tools; this clears what the mode left behind holds, so a save never sends a
     *  stale mix of sources. */
    public onModeChange(newMode: EditMode) {
        // NB: [(ngModel)] has already written this.mode = newMode by the time ngModelChange fires,
        // so branch on the newMode argument, not on a comparison with this.mode.
        if (newMode !== OvtaAreaSourceTypeEnum.Parcel) {
            this.selectedParcelIDs.set([]);
        }
        if (newMode !== OvtaAreaSourceTypeEnum.LandUseBlock) {
            this.selectedLandUseBlockIDs.set([]);
        }
        this.mode = newMode;

        if (newMode === "Draw") {
            // Coming back to Draw starts again from the saved shape, with its corners out.
            this.drawnGeometry.set(this.savedGeometry);
            this.fitMapTo(this.savedGeometry);
        }
    }

    /** Take the map back to what is being edited: the drawn shape, or the parcels or blocks picked so far. */
    public resetZoom() {
        const mode = this.mode;
        const shapes: GeoJSON.GeoJSON | null =
            mode === "Draw" ? this.drawnGeometry() : ((mode === OvtaAreaSourceTypeEnum.Parcel ? this.parcelSelection() : this.landUseBlockSelection())?.features() ?? null);
        // With nothing drawn or picked, the area as it was saved.
        this.fitMapTo(boundsOfGeoJSON(shapes) ? shapes : this.savedGeometry);
    }

    private fitMapTo(shapes: GeoJSON.GeoJSON | null): void {
        const map = this.mapHost()?.map();
        const bounds = boundsOfGeoJSON(shapes);
        if (map && bounds && isMapUsable(map)) {
            map.fitBounds(bounds as LngLatBoundsLike, { padding: 20, maxZoom: CLOSEST_FIT_ZOOM, animate: false });
        }
    }
}
