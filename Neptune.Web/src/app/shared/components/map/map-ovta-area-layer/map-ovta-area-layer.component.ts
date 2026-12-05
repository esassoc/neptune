import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from "@angular/core";
import type { Map as MapLibreMap } from "maplibre-gl";
import { forkJoin, Observable } from "rxjs";
import { asFeatureCollection } from "src/app/shared/components/map/map-feature-collection";
import { MapGeojsonLayerComponent } from "src/app/shared/components/map/map-geojson-layer/map-geojson-layer.component";
import { MapLayerLegendRow, MapLayerStyleLayer, withOpacity } from "src/app/shared/components/map/map-layer-styles";
import { OnlandVisualTrashAssessmentAreaService } from "src/app/shared/generated/api/onland-visual-trash-assessment-area.service";
import { OnlandVisualTrashAssessmentService } from "src/app/shared/generated/api/onland-visual-trash-assessment.service";

/** An assessment area: a blue wash with no outline, as on the Leaflet maps. */
const OVTA_AREA_COLOR = "#0000ff";
const OVTA_AREA_FILL_OPACITY = 0.2;
const TRANSECT_COLOR = "#ff42ff";
const TRANSECT_WIDTH = 2;

export const OVTA_AREA_LAYER_TITLE = "Assessment Area";
export const OVTA_TRANSECT_LAYER_TITLE = "Transect";
export const OVTA_AREA_LEGEND: MapLayerLegendRow[] = [{ label: OVTA_AREA_LAYER_TITLE, fill: withOpacity(OVTA_AREA_COLOR, OVTA_AREA_FILL_OPACITY) }];
export const OVTA_TRANSECT_LEGEND: MapLayerLegendRow[] = [{ label: OVTA_TRANSECT_LAYER_TITLE, stroke: TRANSECT_COLOR }];

const AREA_STYLE_LAYERS: MapLayerStyleLayer[] = [{ id: "fill", type: "fill", paint: { "fill-color": OVTA_AREA_COLOR, "fill-opacity": OVTA_AREA_FILL_OPACITY } }];
const TRANSECT_STYLE_LAYERS: MapLayerStyleLayer[] = [
    { id: "line", type: "line", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": TRANSECT_COLOR, "line-width": TRANSECT_WIDTH } },
];

/**
 * One OVTA assessment area and its transect line on a MapLibre map. Give it the area's id, or an
 * assessment's id for the area and transect as that assessment has them.
 *
 * It renders nothing itself; it can sit anywhere in the page's template.
 */
@Component({
    selector: "map-ovta-area-layer",
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MapGeojsonLayerComponent],
    templateUrl: "./map-ovta-area-layer.component.html",
    styleUrl: "./map-ovta-area-layer.component.scss",
})
export class MapOvtaAreaLayerComponent {
    private readonly areaService = inject(OnlandVisualTrashAssessmentAreaService);
    private readonly assessmentService = inject(OnlandVisualTrashAssessmentService);

    /** The loaded map (the host's `map()` signal or its `mapReady` event). */
    public readonly map = input<MapLibreMap | null>(null);
    /** The assessment area to show. Ignored when `assessmentID` is given. */
    public readonly areaID = input<number | null>(null);
    /** An assessment, to show the area and transect it was made with. */
    public readonly assessmentID = input<number | null>(null);
    public readonly areaVisible = input(true);
    public readonly transectVisible = input(true);
    /** Draw order for the area; the transect is drawn just above it. */
    public readonly sortOrder = input(0);

    public readonly area = signal<GeoJSON.FeatureCollection | null>(null);
    public readonly transect = signal<GeoJSON.FeatureCollection | null>(null);
    /** Set when the shapes could not be fetched; nothing is drawn then. */
    public readonly error = signal<string | null>(null);

    public readonly areaStyleLayers = AREA_STYLE_LAYERS;
    public readonly transectStyleLayers = TRANSECT_STYLE_LAYERS;

    /** Counts up to fetch the shapes again: see `refresh`. */
    private readonly refreshCount = signal(0);

    constructor() {
        effect((onCleanup) => {
            const areaID = this.areaID();
            const assessmentID = this.assessmentID();
            this.refreshCount();
            const shapes$ = this.shapesRequest(areaID, assessmentID);
            if (!shapes$) {
                this.area.set(null);
                this.transect.set(null);
                this.error.set(null);
                return;
            }
            const request = shapes$.subscribe({
                next: ({ area, transect }) => {
                    this.error.set(null);
                    this.area.set(asFeatureCollection(area));
                    this.transect.set(asFeatureCollection(transect));
                },
                error: () => {
                    this.area.set(null);
                    this.transect.set(null);
                    this.error.set("The assessment area could not be loaded.");
                },
            });
            // A newer id, or the page closing, drops an answer still on its way.
            onCleanup(() => request.unsubscribe());
        });
    }

    /** Fetch the shapes again, after a save that can have changed them (recording observations moves the transect). */
    public refresh(): void {
        this.refreshCount.update((count) => count + 1);
    }

    private shapesRequest(areaID: number | null, assessmentID: number | null): Observable<{ area: unknown; transect: unknown }> | null {
        if (assessmentID != null) {
            return forkJoin({
                area: this.assessmentService.getAreaAsFeatureCollectionOnlandVisualTrashAssessment(assessmentID),
                transect: this.assessmentService.getTransectLineAsFeatureCollectionOnlandVisualTrashAssessment(assessmentID),
            });
        }
        if (areaID != null) {
            return forkJoin({
                area: this.areaService.getAreaAsFeatureCollectionOnlandVisualTrashAssessmentArea(areaID),
                transect: this.areaService.getTransectLineAsFeatureCollectionOnlandVisualTrashAssessmentArea(areaID),
            });
        }
        return null;
    }
}
