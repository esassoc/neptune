import { Component, computed, ElementRef, inject, input, signal, viewChild } from "@angular/core";
import { DialogService } from "@ngneat/dialog";
import { isLocatedObservation, OBSERVATION_ID_PROPERTY, observationPinLabel, observationPins } from "src/app/pages/trash-module/ovtas/observations-map/observation-pins";
import { boundsOfPoints, MapBounds } from "src/app/shared/components/map/map-bounds";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { MAP_PIN_HEIGHT } from "src/app/shared/components/map/map-marker/map-marker.component";
import {
    MapOvtaAreaLayerComponent,
    OVTA_AREA_LAYER_TITLE,
    OVTA_AREA_LEGEND,
    OVTA_TRANSECT_LAYER_TITLE,
    OVTA_TRANSECT_LEGEND,
} from "src/app/shared/components/map/map-ovta-area-layer/map-ovta-area-layer.component";
import { MapPinClick, MapPointClusterLayerComponent } from "src/app/shared/components/map/map-point-cluster-layer/map-point-cluster-layer.component";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { PhotoLightboxComponent } from "src/app/shared/components/photo-lightbox/photo-lightbox.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { OnlandVisualTrashAssessmentObservationWithPhotoDto } from "src/app/shared/generated/model/onland-visual-trash-assessment-observation-with-photo-dto";
import { fileResourceUrl } from "src/app/shared/helpers/file-resource-url";

/**
 * An assessment's observations as a list beside a map: each observation is a pin, and picking one in
 * either place marks it in both. The map also shows the assessment's area and transect, over the land
 * use blocks.
 */
@Component({
    selector: "observations-map",
    templateUrl: "./observations-map.component.html",
    styleUrls: ["./observations-map.component.scss"],
    imports: [NeptuneMaplibreMapComponent, MapLayerComponent, MapLayerPanelComponent, MapOvtaAreaLayerComponent, MapPointClusterLayerComponent],
})
export class ObservationsMapComponent {
    private readonly dialogService = inject(DialogService);

    public readonly MapLayerKey = MapLayerKey;
    public readonly observationIDProperty = OBSERVATION_ID_PROPERTY;

    /** A page may bind this before its observations have loaded; nothing is the same as none. */
    public readonly observations = input([], {
        transform: (value: OnlandVisualTrashAssessmentObservationWithPhotoDto[] | null | undefined) => value ?? [],
    });
    public readonly onlandVisualTrashAssessmentID = input<number | null>(null);
    /** Clicking an observation's photo opens it in the photo lightbox. Off by default (the OVTA workflow's Review & Finalize step leaves it off). */
    public readonly enablePhotoLightbox = input(false);

    public readonly mapHeight = "600px";
    private readonly observationList = viewChild<ElementRef<HTMLElement>>("ovtaObservations");

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    public readonly selectedObservationID = signal<number | null>(null);
    public readonly pins = computed(() => observationPins(this.observations()));
    /** Where the map opens: around the observations that have a position. */
    public readonly mapBounds = computed<MapBounds>(
        () =>
            boundsOfPoints(
                this.observations()
                    .filter(isLocatedObservation)
                    .map((observation) => ({ longitude: observation.Longitude!, latitude: observation.Latitude! }))
            ) ?? ORANGE_COUNTY_BOUNDS
    );
    /** Extra room at the top, so a pin on the northern edge isn't cut off: a pin is drawn above its point. */
    public readonly mapBoundsPadding = { top: 20 + MAP_PIN_HEIGHT, bottom: 20, left: 20, right: 20 };
    public readonly pinLabel = (properties: Record<string, unknown>): string => observationPinLabel(this.observations(), properties[OBSERVATION_ID_PROPERTY]);

    /** Everything is on when the map opens, as it was on the Leaflet map. */
    public readonly mapLayersOn = signal({ landUseBlocks: true, area: true, transect: true, observations: true });
    private readonly landUseBlocksLayer = viewChild<MapLayerComponent>("landUseBlocksLayer");
    private readonly areaLayer = viewChild<MapOvtaAreaLayerComponent>("areaLayer");
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.mapLayersOn();
        return [
            { key: "observations", title: "Observations", visible: on.observations, pin: "violet" },
            { key: "area", title: OVTA_AREA_LAYER_TITLE, visible: on.area, legend: OVTA_AREA_LEGEND, error: this.areaLayer()?.error() ?? null },
            { key: "transect", title: OVTA_TRANSECT_LAYER_TITLE, visible: on.transect, legend: OVTA_TRANSECT_LEGEND },
            panelItemForMapLayer("landUseBlocks", MapLayerKey.LandUseBlocks, "landUseBlock", on.landUseBlocks, this.landUseBlocksLayer()),
        ];
    });

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    /** An observation was picked in the list. */
    public selectObservation(observationID: number): void {
        this.selectedObservationID.set(observationID);
        // Its pin is shown even if the observations had been switched off.
        this.mapLayersOn.update((on) => (on.observations ? on : { ...on, observations: true }));
    }

    /** An observation's pin was clicked: mark it, and bring its entry in the list into view. */
    public selectObservationFromMap(click: MapPinClick): void {
        const observationID = Number(click.id);
        this.selectedObservationID.set(observationID);
        this.observationList()?.nativeElement.querySelector(`#ovtaObservation${observationID}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }

    // The click also bubbles to the <li>, which selects the observation on the map behind the lightbox.
    public openPhotoLightbox(observation: OnlandVisualTrashAssessmentObservationWithPhotoDto): void {
        if (!this.enablePhotoLightbox()) return;
        const observationsWithPhotos = this.observations().filter((x) => x.FileResourceGUID);
        PhotoLightboxComponent.open(this.dialogService, {
            photos: observationsWithPhotos.map((x) => ({ url: this.getFileResourceUrl(x.FileResourceGUID), caption: x.Note ?? "No note provided" })),
            startIndex: Math.max(observationsWithPhotos.indexOf(observation), 0),
        });
    }

    public getFileResourceUrl(fileResourceGUID: string): string {
        return fileResourceUrl(fileResourceGUID);
    }
}
