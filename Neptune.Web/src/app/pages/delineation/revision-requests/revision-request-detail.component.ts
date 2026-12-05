import { Component, computed, OnInit, signal, viewChild } from "@angular/core";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { AsyncPipe, DatePipe } from "@angular/common";
import { FormControl, FormsModule, ReactiveFormsModule } from "@angular/forms";
import { BehaviorSubject, map, Observable, shareReplay, tap } from "rxjs";

import { RegionalSubbasinRevisionRequestService } from "src/app/shared/generated/api/regional-subbasin-revision-request.service";
import { RegionalSubbasinRevisionRequestDto } from "src/app/shared/generated/model/regional-subbasin-revision-request-dto";
import { RegionalSubbasinRevisionRequestStatusEnum } from "src/app/shared/generated/enum/regional-subbasin-revision-request-status-enum";

import { AuthenticationService } from "src/app/services/authentication.service";
import { AlertService } from "src/app/shared/services/alert.service";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";

import { boundsOfGeoJSON, MapBounds } from "src/app/shared/components/map/map-bounds";
import { MapGeojsonLayerComponent } from "src/app/shared/components/map/map-geojson-layer/map-geojson-layer.component";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { outlineStyleLayers, withOpacity } from "src/app/shared/components/map/map-layer-styles";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { FormFieldComponent, FormFieldType } from "src/app/shared/components/forms/form-field/form-field.component";
import { HttpClient } from "@angular/common/http";
import { environment } from "src/environments/environment";

/** The area a revision is asked for, in the yellow the Leaflet map drew it in. */
const REQUEST_AREA_COLOR = "#ffff00";
const REQUEST_AREA_FILL_OPACITY = 0.4;

@Component({
    selector: "revision-request-detail",
    templateUrl: "./revision-request-detail.component.html",
    styleUrl: "./revision-request-detail.component.scss",
    imports: [
        AsyncPipe,
        DatePipe,
        FormsModule,
        ReactiveFormsModule,
        RouterLink,
        NeptuneMaplibreMapComponent,
        MapLayerComponent,
        MapGeojsonLayerComponent,
        MapLayerPanelComponent,
        PageHeaderComponent,
        AlertDisplayComponent,
        FormFieldComponent,
    ],
})
export class RevisionRequestDetailComponent implements OnInit {
    public readonly MapLayerKey = MapLayerKey;
    public FormFieldType = FormFieldType;
    public StatusEnum = RegionalSubbasinRevisionRequestStatusEnum;

    public initData$: Observable<boolean>;
    public mapHeight = "550px";

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    /** The area the request is about. Null until the request has loaded, and for a request without one. */
    public readonly requestArea = signal<GeoJSON.GeoJSON | null>(null);
    /** The map opens on the county and moves to the requested area once it is known. */
    public readonly mapBounds = signal<MapBounds>(ORANGE_COUNTY_BOUNDS);
    public readonly mapBoundsPadding = 50;
    public readonly requestAreaStyleLayers = outlineStyleLayers(REQUEST_AREA_COLOR, 3, REQUEST_AREA_FILL_OPACITY);
    /** Jurisdictions are on when the page opens; subbasins are there to switch on. */
    public readonly mapLayersOn = signal({ requestArea: true, jurisdictions: true, regionalSubbasins: false });
    private readonly jurisdictionsLayer = viewChild<MapLayerComponent>("jurisdictionsLayer");
    private readonly regionalSubbasinsLayer = viewChild<MapLayerComponent>("regionalSubbasinsLayer");
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.mapLayersOn();
        const items: MapLayerPanelItem[] = [];
        if (this.requestArea()) {
            items.push({
                key: "requestArea",
                title: "Requested Revision",
                visible: on.requestArea,
                legend: [{ label: "Requested Revision", fill: withOpacity(REQUEST_AREA_COLOR, REQUEST_AREA_FILL_OPACITY), stroke: REQUEST_AREA_COLOR }],
            });
        }
        items.push(
            panelItemForMapLayer("jurisdictions", MapLayerKey.Jurisdictions, "jurisdictionOrange", on.jurisdictions, this.jurisdictionsLayer()),
            panelItemForMapLayer("regionalSubbasins", MapLayerKey.RegionalSubbasins, "regionalSubbasin", on.regionalSubbasins, this.regionalSubbasinsLayer())
        );
        return items;
    });

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    public request = signal<RegionalSubbasinRevisionRequestDto | null>(null);
    public showCloseForm = signal<boolean>(false);
    public closeNotesControl = new FormControl<string>("", { nonNullable: true });

    private requestID: number;
    private currentUserPersonID: number | null = null;

    private readonly savingSubject = new BehaviorSubject<boolean>(false);
    public readonly saving$ = this.savingSubject.asObservable();

    constructor(
        private route: ActivatedRoute,
        private router: Router,
        private alertService: AlertService,
        private authenticationService: AuthenticationService,
        private httpClient: HttpClient,
        private regionalSubbasinRevisionRequestService: RegionalSubbasinRevisionRequestService
    ) {}

    public ngOnInit(): void {
        this.requestID = Number(this.route.snapshot.paramMap.get("regionalSubbasinRevisionRequestID"));
        this.authenticationService.getCurrentUser().subscribe((user) => (this.currentUserPersonID = user?.PersonID ?? null));

        // Assigned here, not once the map is ready: the template's async pipe subscribes on its first pass.
        this.initData$ = this.regionalSubbasinRevisionRequestService.getRegionalSubbasinRevisionRequest(this.requestID).pipe(
            tap((dto) => {
                this.request.set(dto);
                this.showRequestArea(dto);
            }),
            map(() => true),
            shareReplay(1)
        );
    }

    private showRequestArea(dto: RegionalSubbasinRevisionRequestDto): void {
        let area: GeoJSON.GeoJSON | null = null;
        if (dto.GeometryGeoJson) {
            try {
                area = JSON.parse(dto.GeometryGeoJson) as GeoJSON.GeoJSON;
            } catch {
                // An area that will not parse is left off the map; the rest of the page still shows the request.
                area = null;
            }
        }
        this.requestArea.set(area);
        const bounds = boundsOfGeoJSON(area);
        if (bounds) {
            this.mapBounds.set(bounds);
        }
    }

    public canClose(): boolean {
        const dto = this.request();
        if (!dto || dto.RegionalSubbasinRevisionRequestStatusID === RegionalSubbasinRevisionRequestStatusEnum.Closed) {
            return false;
        }
        return this.authenticationService.isCurrentUserAnAdministrator() || this.currentUserPersonID === dto.RequestPersonID;
    }

    public canDownload(): boolean {
        const dto = this.request();
        if (!dto) {
            return false;
        }
        return this.authenticationService.doesCurrentUserHaveJurisdictionManagePermission();
    }

    public openCloseForm(): void {
        this.closeNotesControl.setValue("");
        this.showCloseForm.set(true);
    }

    public cancelClose(): void {
        this.showCloseForm.set(false);
    }

    public submitClose(): void {
        this.savingSubject.next(true);
        this.regionalSubbasinRevisionRequestService
            .closeRegionalSubbasinRevisionRequest(this.requestID, { CloseNotes: this.closeNotesControl.value || null })
            .subscribe({
                next: (dto) => {
                    this.savingSubject.next(false);
                    this.alertService.pushAlert(new Alert("Successfully closed the Regional Subbasin Revision Request.", AlertContext.Success, true));
                    this.request.set(dto);
                    this.showCloseForm.set(false);
                },
                error: () => this.savingSubject.next(false),
            });
    }

    public download(): void {
        const url = `${environment.mainAppApiUrl}/regional-subbasin-revision-requests/${this.requestID}/gdb`;
        this.httpClient.get(url, { responseType: "blob" }).subscribe({
            next: (blob) => {
                const objectUrl = window.URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = objectUrl;
                a.download = `BMP_${this.request()?.TreatmentBMPID}_RevisionRequest.zip`;
                a.click();
                window.URL.revokeObjectURL(objectUrl);
            },
            error: () => this.alertService.pushAlert(new Alert("Failed to download the revision request geometry.", AlertContext.Danger, true)),
        });
    }

    public bmpDetailUrl(): string {
        const dto = this.request();
        return dto ? `/treatment-bmps/${dto.TreatmentBMPID}` : "#";
    }
}
