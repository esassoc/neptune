import { Component, computed, OnInit, signal, viewChild } from "@angular/core";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { AsyncPipe } from "@angular/common";
import { FormControl, FormsModule, ReactiveFormsModule } from "@angular/forms";
import { BehaviorSubject, forkJoin, map, Observable, shareReplay, tap } from "rxjs";
import * as turf from "@turf/turf";

import { TreatmentBMPService } from "src/app/shared/generated/api/treatment-bmp.service";
import { RegionalSubbasinService } from "src/app/shared/generated/api/regional-subbasin.service";
import { RegionalSubbasinRevisionRequestService } from "src/app/shared/generated/api/regional-subbasin-revision-request.service";
import { TreatmentBMPDto } from "src/app/shared/generated/model/treatment-bmp-dto";

import { AlertService } from "src/app/shared/services/alert.service";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";

import { boundsOfGeoJSON, MapBounds } from "src/app/shared/components/map/map-bounds";
import type { MapDrawGeometry } from "src/app/shared/components/map/map-draw.service";
import { MapLayerPanelComponent } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { outlineStyleLayers } from "src/app/shared/components/map/map-layer-styles";
import { MapPolygonEditorComponent } from "src/app/shared/components/map/map-polygon-editor/map-polygon-editor.component";
import { countPolygonCorners, featureOfGeometry, polygonGeometryOf } from "src/app/shared/components/map/map-polygon-geometry";
import { MapReferenceLayerKey, MapReferenceLayersComponent } from "src/app/shared/components/map/map-reference-layers/map-reference-layers.component";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";

import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { FormFieldComponent, FormFieldType } from "src/app/shared/components/forms/form-field/form-field.component";

@Component({
    selector: "revision-request-new",
    templateUrl: "./revision-request-new.component.html",
    styleUrl: "./revision-request-new.component.scss",
    imports: [
        AsyncPipe,
        FormsModule,
        ReactiveFormsModule,
        RouterLink,
        NeptuneMaplibreMapComponent,
        MapLayerPanelComponent,
        MapPolygonEditorComponent,
        MapReferenceLayersComponent,
        PageHeaderComponent,
        AlertDisplayComponent,
        FormFieldComponent,
    ],
})
export class RevisionRequestNewComponent implements OnInit {
    public FormFieldType = FormFieldType;

    public initData$: Observable<boolean>;

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    public mapHeight = "550px";
    /** Where the map is: the county until the BMP's upstream catchment arrives, then the catchment. */
    public readonly mapBounds = signal<MapBounds>(ORANGE_COUNTY_BOUNDS);
    /** The background layers this map offers; the jurisdictions are on when it opens. */
    public readonly referenceLayerKeys: readonly MapReferenceLayerKey[] = ["regionalSubbasins", "stormwaterNetwork", "jurisdictions"];

    public treatmentBMP = signal<TreatmentBMPDto | null>(null);
    public notesControl = new FormControl<string>("", { nonNullable: true });

    private treatmentBMPID: number;

    /** The requested shape as it now stands on the map, in longitude/latitude. Null is no shape. */
    public readonly geometry = signal<MapDrawGeometry | null>(null);
    public readonly hasGeometry = computed(() => this.geometry() != null);
    private readonly polygonEditor = viewChild(MapPolygonEditorComponent);
    /** The shape between edits: yellow, as the request is drawn on its own page. */
    public readonly polygonStyleLayers = outlineStyleLayers("#ffff00", 2, 0.4);

    private readonly savingSubject = new BehaviorSubject<boolean>(false);
    public readonly saving$ = this.savingSubject.asObservable();

    // turf.simplify tolerance in degrees (~5m). Tunable: larger thins more aggressively but distorts;
    // smaller preserves shape but removes fewer vertices. Tune during browser verification if needed.
    private readonly simplifyTolerance = 0.00005;

    constructor(
        private route: ActivatedRoute,
        private router: Router,
        private alertService: AlertService,
        private treatmentBMPService: TreatmentBMPService,
        private regionalSubbasinService: RegionalSubbasinService,
        private regionalSubbasinRevisionRequestService: RegionalSubbasinRevisionRequestService
    ) {}

    public ngOnInit(): void {
        this.treatmentBMPID = Number(this.route.snapshot.paramMap.get("treatmentBMPID"));

        this.initData$ = forkJoin({
            bmp: this.treatmentBMPService.getByIDTreatmentBMP(this.treatmentBMPID),
            feature: this.regionalSubbasinService.getUpstreamDelineationForBMPRegionalSubbasin(this.treatmentBMPID),
        }).pipe(
            tap(({ bmp, feature }) => {
                this.treatmentBMP.set(bmp);
                this.showUpstreamCatchment(feature as unknown as GeoJSON.Feature | null);
            }),
            map(() => true),
            shareReplay(1)
        );
    }

    /** The BMP's upstream catchment is the shape the request starts from; the editor opens it with its corners out. */
    private showUpstreamCatchment(feature: GeoJSON.Feature | null): void {
        const geometry = polygonGeometryOf(feature);
        if (!geometry) {
            this.alertService.pushAlert(new Alert("No upstream catchment is available for this BMP.", AlertContext.Warning, true));
            return;
        }
        this.geometry.set(geometry);
        const bounds = boundsOfGeoJSON(geometry);
        if (bounds) {
            this.mapBounds.set(bounds);
        }
    }

    // Reduces vertex count on the current polygon using turf.simplify, for delineations traced with an
    // excessive number of vertices. Puts the thinned geometry back on the map for continued editing.
    public thinVertices(): void {
        const geometry = this.geometry();
        if (!geometry) {
            this.alertService.pushAlert(new Alert("There is no geometry to thin.", AlertContext.Warning, true));
            return;
        }
        const before = countPolygonCorners(geometry);

        const simplified = turf.simplify(featureOfGeometry(geometry) as any, { tolerance: this.simplifyTolerance, highQuality: true, mutate: false }) as GeoJSON.Feature;
        const thinned = polygonGeometryOf(simplified);
        if (!thinned) {
            this.alertService.pushAlert(new Alert("The polygon could not be thinned.", AlertContext.Warning, true));
            return;
        }
        const after = countPolygonCorners(thinned);

        const polygonEditor = this.polygonEditor();
        if (polygonEditor) {
            polygonEditor.setShape(thinned, true);
        } else {
            this.geometry.set(thinned);
        }

        this.alertService.pushAlert(new Alert(`Thinned the polygon from ${before} to ${after} vertices.`, AlertContext.Info, true));
    }

    public submit(): void {
        const geometry = this.geometry();
        if (!geometry) {
            this.alertService.pushAlert(new Alert("No geometry to submit.", AlertContext.Warning, true));
            return;
        }
        const feature = featureOfGeometry(geometry);

        const kinks = turf.kinks(feature as any);
        if (kinks.features.length > 0) {
            this.alertService.pushAlert(new Alert("The drawn polygon has self-intersecting edges. Please fix the geometry before submitting.", AlertContext.Danger, true));
            return;
        }

        this.savingSubject.next(true);
        this.regionalSubbasinRevisionRequestService
            .createRegionalSubbasinRevisionRequest(this.treatmentBMPID, {
                GeoJson: JSON.stringify(feature),
                Notes: this.notesControl.value || null,
            })
            .subscribe({
                next: (dto) => {
                    this.savingSubject.next(false);
                    this.alertService.pushAlert(new Alert("Successfully submitted the Regional Subbasin Revision Request.", AlertContext.Success, true));
                    this.router.navigate(["delineation", "revision-requests", dto.RegionalSubbasinRevisionRequestID]);
                },
                error: () => this.savingSubject.next(false),
            });
    }

    public cancel(): void {
        this.router.navigate(["delineation", "delineation-map"], { queryParams: { treatmentBMPID: this.treatmentBMPID } });
    }
}
