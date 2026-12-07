import { Component, computed, DestroyRef, inject, Input, OnInit, signal, viewChild } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { Router, RouterLink } from "@angular/router";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { AsyncPipe } from "@angular/common";
import { Observable, catchError, forkJoin, tap, map, shareReplay, debounceTime, distinctUntilChanged, switchMap, of } from "rxjs";
import { withParcelAddress, withParcelToggled } from "src/app/pages/wqmps/wqmp-detail/edit-parcels/edit-parcels-rows";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { FormFieldComponent } from "src/app/shared/components/forms/form-field/form-field.component";
import { boundsOfBoundingBox, MapBounds } from "src/app/shared/components/map/map-bounds";
import { asFeatureCollection } from "src/app/shared/components/map/map-feature-collection";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { MapLayerSelectionComponent, MapLayerSelectionToggle } from "src/app/shared/components/map/map-layer-selection/map-layer-selection.component";
import { highlightLegendRow } from "src/app/shared/components/map/map-layer-styles";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapPointClusterLayerComponent } from "src/app/shared/components/map/map-point-cluster-layer/map-point-cluster-layer.component";
import { treatmentBMPPinLabel, treatmentBMPPopupContent } from "src/app/shared/components/map/map-treatment-bmp-popup";
import { MapZoomHintComponent } from "src/app/shared/components/map/map-zoom-hint/map-zoom-hint.component";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { AlertService } from "src/app/shared/services/alert.service";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
import { WaterQualityManagementPlanService } from "src/app/shared/generated/api/water-quality-management-plan.service";
import { ParcelService } from "src/app/shared/generated/api/parcel.service";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { ParcelDisplayDto } from "src/app/shared/generated/model/parcel-display-dto";

/** Parcels are served from this zoom; closer out there are too many to a tile. */
const PARCELS_MIN_ZOOM = 13;

type EditParcelsMapLayer = "selectedParcels" | "parcels" | "wqmps" | "treatmentBMPs";

@Component({
    selector: "edit-parcels",
    imports: [
        AlertDisplayComponent,
        PageHeaderComponent,
        NeptuneMaplibreMapComponent,
        MapLayerComponent,
        MapLayerPanelComponent,
        MapLayerSelectionComponent,
        MapPointClusterLayerComponent,
        MapZoomHintComponent,
        FormFieldComponent,
        RouterLink,
        AsyncPipe,
        ReactiveFormsModule,
    ],
    templateUrl: "./edit-parcels.component.html",
    styleUrl: "./edit-parcels.component.scss",
})
export class EditParcelsComponent implements OnInit {
    @Input() waterQualityManagementPlanID!: number;

    private router = inject(Router);
    private wqmpService = inject(WaterQualityManagementPlanService);
    private parcelService = inject(ParcelService);
    private alertService = inject(AlertService);
    private destroyRef = inject(DestroyRef);

    public readonly MapLayerKey = MapLayerKey;

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    private readonly mapHost = viewChild(NeptuneMaplibreMapComponent);
    /** While "View Drainage Areas" is on, a click starts a trace and picks no parcel. */
    public readonly canPickOnMap = computed(() => !this.mapHost()?.isTracingDrainageArea());
    /** Where the map opens, before it moves to the plan's parcels. */
    public mapBounds: MapBounds = ORANGE_COUNTY_BOUNDS;
    public readonly isLoadingSubmit = signal(false);

    public loaded$: Observable<boolean>;
    /** The plan's parcels as they now stand: the map draws these and Save sends them. */
    public readonly selectedParcelIDs = signal<number[]>([]);

    // Search
    public searchControl = new FormControl("");
    public searchResults = signal<ParcelDisplayDto[]>([]);
    public showSearchResults = signal(false);
    public pickedParcel = signal<ParcelDisplayDto | null>(null);

    public selectedParcelRows = signal<ParcelDisplayDto[]>([]);

    /** The plan's BMPs, verified or not, as pins. */
    public treatmentBMPs$: Observable<GeoJSON.FeatureCollection | null>;
    public readonly treatmentBMPPinLabel = treatmentBMPPinLabel;
    public readonly treatmentBMPPopupContent = (properties: Record<string, unknown>): HTMLElement => treatmentBMPPopupContent(properties);

    public readonly mapLayersOn = signal<Record<EditParcelsMapLayer, boolean>>({ selectedParcels: true, parcels: true, wqmps: false, treatmentBMPs: true });
    private readonly parcelsLayer = viewChild<MapLayerComponent>("parcelsLayer");
    private readonly wqmpsLayer = viewChild<MapLayerComponent>("wqmpsLayer");
    private readonly parcelSelection = viewChild(MapLayerSelectionComponent);
    public readonly parcelsMinZoom = computed(() => this.parcelsLayer()?.served()?.MinZoom ?? PARCELS_MIN_ZOOM);
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.mapLayersOn();
        return [
            {
                key: "selectedParcels",
                title: "Selected Parcels",
                visible: on.selectedParcels,
                legend: [highlightLegendRow("Selected Parcel")],
                error: this.parcelSelection()?.error() ?? null,
            },
            { key: "treatmentBMPs", title: "Treatment BMPs", visible: on.treatmentBMPs, pin: "orange" },
            panelItemForMapLayer("wqmps", MapLayerKey.WaterQualityManagementPlans, "wqmp", on.wqmps, this.wqmpsLayer()),
            panelItemForMapLayer("parcels", MapLayerKey.Parcels, "parcel", on.parcels, this.parcelsLayer()),
        ];
    });

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    ngOnInit(): void {
        this.loaded$ = forkJoin([
            this.wqmpService.getParcelIDsWaterQualityManagementPlan(this.waterQualityManagementPlanID),
            this.wqmpService.getBoundaryWaterQualityManagementPlan(this.waterQualityManagementPlanID),
        ]).pipe(
            tap(([parcelIDs, boundaryData]) => {
                this.selectedParcelIDs.set(parcelIDs ?? []);
                this.selectedParcelRows.set(boundaryData.Parcels ?? []);
                this.mapBounds = boundsOfBoundingBox(boundaryData.BoundingBox) ?? ORANGE_COUNTY_BOUNDS;
            }),
            map(() => true),
            shareReplay(1)
        );

        this.treatmentBMPs$ = this.wqmpService.listTreatmentBMPsAsFeatureCollectionWaterQualityManagementPlan(this.waterQualityManagementPlanID, false).pipe(
            map((response) => asFeatureCollection(response)),
            // The pins are a reference: if they can't be read, parcels can still be picked.
            catchError(() => of(null))
        );

        this.searchControl.valueChanges
            .pipe(
                debounceTime(300),
                distinctUntilChanged(),
                switchMap((term) => {
                    const picked = this.pickedParcel();
                    if (picked && term !== picked.ParcelNumber) {
                        this.pickedParcel.set(null);
                    }
                    if (!term || term.length < 2) {
                        return of([]);
                    }
                    return this.parcelService.searchParcel(term);
                }),
                takeUntilDestroyed(this.destroyRef)
            )
            .subscribe((results) => {
                this.searchResults.set(results);
                this.showSearchResults.set(results.length > 0);
            });
    }

    public pickSearchResult(parcel: ParcelDisplayDto): void {
        this.pickedParcel.set(parcel);
        this.searchControl.setValue(parcel.ParcelNumber, { emitEvent: false });
        this.searchResults.set([]);
        this.showSearchResults.set(false);
    }

    public addPickedParcel(): void {
        const picked = this.pickedParcel();
        if (!picked) return;
        if (!this.selectedParcelIDs().includes(picked.ParcelID)) {
            // The map fetches the parcel's shape and highlights it.
            this.selectedParcelIDs.update((ids) => [...ids, picked.ParcelID]);
            this.selectedParcelRows.update((rows) => [...rows, picked]);
        }
        this.pickedParcel.set(null);
        this.searchControl.setValue("", { emitEvent: false });
    }

    public removeParcel(parcelID: number): void {
        this.selectedParcelIDs.update((ids) => ids.filter((id) => id !== parcelID));
        this.selectedParcelRows.update((rows) => rows.filter((p) => p.ParcelID !== parcelID));
    }

    /** A click on the map added a parcel or took one out; the map has already changed `selectedParcelIDs`. */
    public onParcelToggled(toggle: MapLayerSelectionToggle): void {
        const wasListed = this.selectedParcelRows().some((row) => row.ParcelID === toggle.id);
        this.selectedParcelRows.update((rows) => withParcelToggled(rows, toggle));
        if (!toggle.selected || wasListed) {
            return;
        }
        // The parcel layer is readable without signing in and carries no address, so the address of a parcel
        // added from the map is read here. Without it the parcel is still listed, by its number.
        this.parcelService
            .getParcel(toggle.id)
            .pipe(
                catchError(() => of(null)),
                takeUntilDestroyed(this.destroyRef)
            )
            .subscribe((parcel) => {
                if (parcel) {
                    this.selectedParcelRows.update((rows) => withParcelAddress(rows, toggle.id, parcel.ParcelAddress));
                }
            });
    }

    public save(): void {
        this.isLoadingSubmit.set(true);
        this.alertService.clearAlerts();

        this.wqmpService.updateParcelsWaterQualityManagementPlan(this.waterQualityManagementPlanID, this.selectedParcelIDs()).subscribe({
            next: () => {
                this.isLoadingSubmit.set(false);
                // Navigate first — the edit-parcels' <app-alert-display> clears alerts on destroy
                // (alert-display.component.ts:31), so we push the success alert only after the
                // new detail page's alert-display has mounted.
                this.router.navigate(["/water-quality-management-plans", this.waterQualityManagementPlanID]).then(() => {
                    this.alertService.pushAlert(new Alert("Successfully updated WQMP parcels.", AlertContext.Success));
                });
            },
            error: () => {
                this.isLoadingSubmit.set(false);
                this.alertService.pushAlert(new Alert("An error occurred while saving parcels.", AlertContext.Danger));
            },
        });
    }

    public cancel(): void {
        this.router.navigate(["/water-quality-management-plans", this.waterQualityManagementPlanID]);
    }

    public hideSearchResults(): void {
        setTimeout(() => this.showSearchResults.set(false), 200);
    }
}
