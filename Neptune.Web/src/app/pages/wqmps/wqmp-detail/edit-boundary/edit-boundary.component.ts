import { Component, computed, inject, Input, OnInit, signal, viewChild } from "@angular/core";
import { Router, RouterLink } from "@angular/router";
import { AsyncPipe } from "@angular/common";
import { catchError, map, Observable, of, tap, shareReplay } from "rxjs";

import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { boundsOfBoundingBox, boundsOfGeoJSON, MapBounds } from "src/app/shared/components/map/map-bounds";
import type { MapDrawGeometry } from "src/app/shared/components/map/map-draw.service";
import { asFeatureCollection } from "src/app/shared/components/map/map-feature-collection";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MAP_PIN_HEIGHT } from "src/app/shared/components/map/map-marker/map-marker.component";
import { MapPointClusterLayerComponent } from "src/app/shared/components/map/map-point-cluster-layer/map-point-cluster-layer.component";
import { MapPolygonEditorComponent } from "src/app/shared/components/map/map-polygon-editor/map-polygon-editor.component";
import { featureOfGeometry, polygonGeometryOf } from "src/app/shared/components/map/map-polygon-geometry";
import { treatmentBMPPinLabel, treatmentBMPPopupContent } from "src/app/shared/components/map/map-treatment-bmp-popup";
import { MapZoomHintComponent } from "src/app/shared/components/map/map-zoom-hint/map-zoom-hint.component";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { AlertService } from "src/app/shared/services/alert.service";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
import { WaterQualityManagementPlanService } from "src/app/shared/generated/api/water-quality-management-plan.service";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { WaterQualityManagementPlanBoundaryResponseDto } from "src/app/shared/generated/model/water-quality-management-plan-boundary-response-dto";
import { ParcelDisplayDto } from "src/app/shared/generated/model/parcel-display-dto";
import { WaterQualityManagementPlanBoundaryUpsertDto } from "src/app/shared/generated/model/water-quality-management-plan-boundary-upsert-dto";

/** Parcels are served from this zoom; closer out there are too many to a tile. */
const PARCELS_MIN_ZOOM = 13;

type EditBoundaryMapLayer = "parcels" | "wqmps" | "treatmentBMPs";

@Component({
    selector: "edit-boundary",
    imports: [
        AlertDisplayComponent,
        PageHeaderComponent,
        NeptuneMaplibreMapComponent,
        MapLayerComponent,
        MapLayerPanelComponent,
        MapPointClusterLayerComponent,
        MapPolygonEditorComponent,
        MapZoomHintComponent,
        RouterLink,
        AsyncPipe,
    ],
    templateUrl: "./edit-boundary.component.html",
    styleUrl: "./edit-boundary.component.scss",
})
export class EditBoundaryComponent implements OnInit {
    @Input() waterQualityManagementPlanID!: number;

    private router = inject(Router);
    private wqmpService = inject(WaterQualityManagementPlanService);
    private alertService = inject(AlertService);

    public readonly MapLayerKey = MapLayerKey;

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    public mapHeight = "650px";
    /** Where the map opens: the boundary if the plan has one, else the box the API suggests. */
    public mapBounds: MapBounds = ORANGE_COUNTY_BOUNDS;
    /** Room for a BMP pin that sits on the top edge of the boundary's box. */
    public readonly mapBoundsPadding = { top: 20 + MAP_PIN_HEIGHT, bottom: 20, left: 20, right: 20 };
    public readonly isLoadingSubmit = signal(false);

    /** The boundary as it now stands on the map, in longitude/latitude. Null is no boundary. */
    public readonly boundary = signal<MapDrawGeometry | null>(null);

    public boundaryData$: Observable<WaterQualityManagementPlanBoundaryResponseDto>;
    public parcels: ParcelDisplayDto[] = [];
    public calculatedAcreage: number | null = null;

    /** The plan's BMPs, verified or not, as pins. */
    public treatmentBMPs$: Observable<GeoJSON.FeatureCollection | null>;
    public readonly treatmentBMPPinLabel = treatmentBMPPinLabel;
    public readonly treatmentBMPPopupContent = (properties: Record<string, unknown>): HTMLElement => treatmentBMPPopupContent(properties);

    public readonly mapLayersOn = signal<Record<EditBoundaryMapLayer, boolean>>({ parcels: true, wqmps: false, treatmentBMPs: true });
    private readonly parcelsLayer = viewChild<MapLayerComponent>("parcelsLayer");
    private readonly wqmpsLayer = viewChild<MapLayerComponent>("wqmpsLayer");
    public readonly parcelsMinZoom = computed(() => this.parcelsLayer()?.served()?.MinZoom ?? PARCELS_MIN_ZOOM);
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.mapLayersOn();
        return [
            { key: "treatmentBMPs", title: "Treatment BMPs", visible: on.treatmentBMPs, pin: "orange" },
            panelItemForMapLayer("wqmps", MapLayerKey.WaterQualityManagementPlans, "wqmp", on.wqmps, this.wqmpsLayer()),
            panelItemForMapLayer("parcels", MapLayerKey.Parcels, "parcel", on.parcels, this.parcelsLayer()),
        ];
    });

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    ngOnInit(): void {
        this.boundaryData$ = this.wqmpService.getBoundaryWaterQualityManagementPlan(this.waterQualityManagementPlanID).pipe(
            tap((response) => {
                this.parcels = response.Parcels ?? [];
                this.calculatedAcreage = response.CalculatedWQMPAcreage ?? null;
                const boundary = polygonGeometryOf(response.BoundaryAsFeatureCollection);
                this.boundary.set(boundary);
                this.mapBounds = boundsOfGeoJSON(boundary) ?? boundsOfBoundingBox(response.BoundingBox) ?? ORANGE_COUNTY_BOUNDS;
            }),
            shareReplay(1)
        );

        this.treatmentBMPs$ = this.wqmpService.listTreatmentBMPsAsFeatureCollectionWaterQualityManagementPlan(this.waterQualityManagementPlanID, false).pipe(
            map((response) => asFeatureCollection(response)),
            // The pins are a reference: if they can't be read, the boundary can still be edited.
            catchError(() => of(null)),
            // Read once for the pins and for the boundary's corners to snap to.
            shareReplay(1)
        );
    }

    public save(): void {
        this.isLoadingSubmit.set(true);
        this.alertService.clearAlerts();

        // No shape on the map saves the plan with no boundary.
        const dto: WaterQualityManagementPlanBoundaryUpsertDto = {};
        const boundary = this.boundary();
        if (boundary) {
            dto.GeometryAsGeoJson = JSON.stringify(featureOfGeometry(boundary));
        }

        this.wqmpService.updateBoundaryWaterQualityManagementPlan(this.waterQualityManagementPlanID, dto).subscribe({
            next: () => {
                this.isLoadingSubmit.set(false);
                // Navigate first — the edit-boundary's <app-alert-display> clears alerts on destroy
                // (alert-display.component.ts:31), so we push the success alert only after the
                // new detail page's alert-display has mounted.
                this.router.navigate(["/water-quality-management-plans", this.waterQualityManagementPlanID]).then(() => {
                    this.alertService.pushAlert(new Alert("Successfully updated WQMP boundary.", AlertContext.Success));
                });
            },
            error: () => {
                this.isLoadingSubmit.set(false);
                this.alertService.pushAlert(new Alert("An error occurred while saving the boundary.", AlertContext.Danger));
            },
        });
    }

    public cancel(): void {
        this.router.navigate(["/water-quality-management-plans", this.waterQualityManagementPlanID]);
    }
}
