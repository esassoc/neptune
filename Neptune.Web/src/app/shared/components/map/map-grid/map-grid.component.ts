import { Component, computed, input, output, signal, viewChild } from "@angular/core";
import { AgGridAngular } from "ag-grid-angular";
import { ColDef, GridApi, GridReadyEvent, SelectionChangedEvent } from "ag-grid-community";
import { IconComponent } from "src/app/shared/components/icon/icon.component";
import { MapBounds } from "src/app/shared/components/map/map-bounds";
import { MAP_STREET_LABELS_PROVIDER } from "src/app/shared/components/map/map-street-labels";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { NeptuneGridHeaderComponent } from "src/app/shared/components/neptune-grid-header/neptune-grid-header.component";
import { NeptuneGridComponent } from "src/app/shared/components/neptune-grid/neptune-grid.component";

export type MapGridPanel = "Grid" | "Hybrid" | "Map";

/** A change of the selected record. `fromMap` says where it was picked. */
export interface MapGridSelection {
    id: number | null;
    fromMap: boolean;
}

/**
 * A list of records as a grid beside a MapLibre map, with one record selected in both.
 *
 * The page adds its layers beside this component, giving each the map from `map()`:
 *
 *  - the layer the records are drawn from, as a `map-layer` with `[interactive]="true"`, whose
 *    `(featureClick)` calls `selectFromMap($event.id)`;
 *  - the selected record, as a `map-layer-features` with `[ids]="selectedIDs()"` and
 *    `[fitBounds]="selectedInGrid()"`: a record picked in the grid is zoomed to, and one picked on the map
 *    is left where the user is already looking at it.
 *
 * Records that are points are a `map-point-cluster-layer` instead, with `[selectedID]="selectedID()"`,
 * `[goToSelected]="selectedInGrid()"` and `(pinClick)` calling `selectFromMap($event.id)`.
 *
 * Content marked `mapTopRight` goes over the map's top right corner (a layer panel), `mapOverlay` anywhere
 * over the map, and `headerActions` at the right of the grid's header.
 */
@Component({
    selector: "map-grid",
    imports: [IconComponent, NeptuneGridHeaderComponent, NeptuneGridComponent, NeptuneMaplibreMapComponent],
    templateUrl: "./map-grid.component.html",
    styleUrl: "./map-grid.component.scss",
    // A page's layer panel, passed through to the map, lists the map's Street Labels switch.
    providers: [MAP_STREET_LABELS_PROVIDER],
})
export class MapGridComponent {
    public readonly rowData = input<any[] | null>(null);
    public readonly columnDefs = input<ColDef[]>([]);
    public readonly downloadFileName = input("");
    /** The row field that holds a record's id: the id its shape has on the map. */
    public readonly entityIDField = input.required<string>();
    public readonly gridHeight = input("675px");
    /** Where the map opens: [west, south, east, north]. */
    public readonly bounds = input<MapBounds>(ORANGE_COUNTY_BOUNDS);
    /** Forwarded to the grid's footer download menu; the page owns the export itself. */
    public readonly showGdbDownloadOption = input(false);
    public readonly isDownloadingGdb = input(false);

    public readonly gdbDownloadRequested = output<void>();
    public readonly selectionChange = output<MapGridSelection>();

    public readonly selectedPanel = signal<MapGridPanel>("Hybrid");
    /** The selected record's id; null when none is. */
    public readonly selectedID = signal<number | null>(null);
    /** The selection as a list, which is what a layer's `ids` input takes. */
    public readonly selectedIDs = computed<number[]>(() => {
        const id = this.selectedID();
        return id === null ? [] : [id];
    });
    /** Whether the selection was made in the grid, so the map should go to it. */
    public readonly selectedInGrid = signal(false);

    private readonly mapHost = viewChild(NeptuneMaplibreMapComponent);
    /** The loaded map, for the page's layer components. Null until its style has loaded. */
    public readonly map = computed(() => this.mapHost()?.map() ?? null);

    public gridApi: GridApi | null = null;
    public readonly gridRef = signal<AgGridAngular | null>(null);

    public onGridReady(event: GridReadyEvent): void {
        this.gridApi = event.api;
    }

    public onGridRefReady(gridRef: AgGridAngular): void {
        this.gridRef.set(gridRef);
    }

    public showPanel(panel: MapGridPanel): void {
        this.selectedPanel.set(panel);
        // With no map in view a selection has nothing to show, so the grid stops taking one.
        if (panel === "Grid") {
            this.gridApi?.deselectAll();
            this.gridApi?.setGridOption("rowSelection", null);
            this.select(null, false);
        } else {
            this.gridApi?.setGridOption("rowSelection", "single");
        }
    }

    /** A row was clicked, or the selection was cleared, in the grid. */
    public onGridSelectionChanged(event?: SelectionChangedEvent): void {
        // What this component does to the grid itself (selecting the row for a click on the map, clearing the
        // rows for a record the grid doesn't list) comes back through here; that is not the user choosing.
        if (event?.source?.startsWith("api")) {
            return;
        }
        const row = this.gridApi?.getSelectedNodes()[0];
        const id = (row?.data?.[this.entityIDField()] as number | undefined) ?? null;
        if (id !== this.selectedID()) {
            this.select(id, false);
        }
    }

    /**
     * Select the record a click on the map landed on: its row is selected and brought to the top of the
     * grid. A record the grid doesn't list (filtered out, or not this user's) is still selected on the map.
     */
    public selectFromMap(id: number | string | null): void {
        const selectedID = id === null || id === "" || !Number.isFinite(Number(id)) ? null : Number(id);
        if (selectedID === this.selectedID()) {
            return;
        }
        this.select(selectedID, true);

        const gridApi = this.gridApi;
        if (!gridApi) {
            return;
        }
        if (selectedID === null) {
            gridApi.deselectAll();
            return;
        }
        const idField = this.entityIDField();
        let found = false;
        gridApi.forEachNode((node) => {
            if (!found && node.data?.[idField] == selectedID) {
                found = true;
                node.setSelected(true, true);
                if (node.rowIndex !== null) {
                    gridApi.ensureIndexVisible(node.rowIndex, "top");
                }
            }
        });
        if (!found) {
            gridApi.deselectAll();
        }
    }

    /** Clear the selection in the grid and on the map. */
    public clearSelection(): void {
        this.selectFromMap(null);
    }

    /**
     * The ids of the rows the grid is showing, after its filters and in its sort order. Server-side exports
     * (a GDB download) use it to export what the user has filtered to.
     */
    public getDisplayedEntityIDs(): number[] {
        const ids: number[] = [];
        const idField = this.entityIDField();
        this.gridApi?.forEachNodeAfterFilterAndSort((node) => {
            const id = node.data?.[idField];
            if (id != null) {
                ids.push(id);
            }
        });
        return ids;
    }

    private select(id: number | null, fromMap: boolean): void {
        this.selectedInGrid.set(!fromMap && id !== null);
        this.selectedID.set(id);
        this.selectionChange.emit({ id, fromMap });
    }
}
