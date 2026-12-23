import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, signal, untracked } from "@angular/core";
import type { Map as MapLibreMap } from "maplibre-gl";
import { ringsOfGeometry } from "src/app/shared/components/map/map-draw-rings";
import { MapDrawGeometry, MapDrawService, MapSnapShapes } from "src/app/shared/components/map/map-draw.service";
import { MapGeojsonLayerComponent } from "src/app/shared/components/map/map-geojson-layer/map-geojson-layer.component";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";
import { MapLayerStyleLayer, outlineStyleLayers } from "src/app/shared/components/map/map-layer-styles";

/** The colour of a shape being drawn or edited, and of the shape at rest between edits. */
export const POLYGON_EDITOR_COLOR = "#4782ff";

/**
 * One polygon a page lets the user draw, reshape or delete on a MapLibre map: a delineation, a boundary, an
 * assessment area. The page binds `geometry` both ways and saves whatever it holds; every change the user
 * makes, corner by corner, is written back to it straight away, so a Save pressed in the middle of an edit
 * saves what is on the screen.
 *
 * Put it inside `neptune-maplibre-map`: its buttons sit along the top of the map.
 *
 * A shape in several parts, or with holes in it, shows the corners of one outline at a time; a click on
 * another part or on a hole brings up that one's.
 *
 * What it can't reshape, and says so: a shape whose outline already crosses itself. That one can still be
 * deleted and drawn again.
 */
@Component({
    selector: "map-polygon-editor",
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MapGeojsonLayerComponent],
    providers: [MapDrawService],
    templateUrl: "./map-polygon-editor.component.html",
    styleUrl: "./map-polygon-editor.component.scss",
})
export class MapPolygonEditorComponent {
    private readonly draw = inject(MapDrawService);

    /** The loaded map (the host's `map()` signal). */
    public readonly map = input<MapLibreMap | null>(null);
    /** The shape, in longitude/latitude. Null is no shape: the user is offered "Add". */
    public readonly geometry = model<MapDrawGeometry | null>(null);
    /** What the shape is called on the buttons: "Add Delineation", "Edit Delineation". */
    public readonly noun = input("Shape");
    /** False shows the shape and no buttons. */
    public readonly enabled = input(true);
    /** False takes the shape and its buttons off the map, as a layer switched off. A shape being edited is left as it stands first. */
    public readonly visible = input(true);
    /** Whether "Delete" is offered. */
    public readonly canDelete = input(true);
    /** Open a shape the page loads with its corners out, ready to drag, as soon as the map has it. */
    public readonly editOnLoad = input(false);
    /** A click on the shape at rest puts its corners out, as "Edit" does. Off where a click on the map means something else. */
    public readonly editOnClick = input(false);
    /** Draw order among the layer components on the same map: a higher number is drawn above a lower one. */
    public readonly sortOrder = input(0);
    /** How the shape is drawn while it is not being edited. */
    public readonly styleLayers = input<MapLayerStyleLayer[]>(outlineStyleLayers(POLYGON_EDITOR_COLOR, 2, 0.4));
    /**
     * What else on the map a corner of this shape snaps to, when it is placed or dragged within 20 pixels:
     * the corners and edges of neighbouring shapes, a line, a pin's point. One collection or a list of
     * them. The shape's own other parts and holes are always snapped to.
     */
    public readonly snapTo = input<MapSnapShapes>(null);

    /** "idle", "drawing" a new shape, or "editing" one. */
    public readonly mode = this.draw.mode;
    public readonly isWorking = computed(() => this.mode() !== "idle");
    /** Why the shape could not be opened for editing. */
    public readonly error = signal<string | null>(null);
    /** True when the shape has more than one outline to edit: several parts, or a hole. Only one shows its corners at a time. */
    public readonly hasSeveralOutlines = computed(() => {
        const geometry = this.geometry();
        return geometry ? ringsOfGeometry(geometry).length > 1 : false;
    });
    /** True while a shape being drawn has a corner to take back. */
    public readonly canUndoCorner = this.draw.canUndoCorner;
    /** Whether corners snap. The user switches it with the Snapping button. */
    public readonly isSnapping = this.draw.isSnapping;
    /** True when there is something for a corner to snap to, and so a reason to offer the switch. */
    public readonly hasSnapTargets = computed(() => {
        const shapes = this.snapTo();
        const collections = !shapes ? [] : "features" in shapes ? [shapes] : shapes;
        return collections.some((collection) => (collection?.features.length ?? 0) > 0) || this.hasSeveralOutlines();
    });

    /** The shape at rest, as GeoJSON for the layer that draws it; nothing while the drawing tool has it. */
    public readonly shapeAtRest = computed<GeoJSON.Feature | null>(() => {
        const geometry = this.geometry();
        return geometry && !this.isWorking() ? { type: "Feature", geometry, properties: {} } : null;
    });

    /** The shape as this component last wrote it to `geometry`, to tell the page's changes from its own. */
    private lastWritten: string | null = null;
    /** The shape before the edit in progress, which Cancel puts back. */
    private beforeEdit: MapDrawGeometry | null = null;
    private hasOpenedOnLoad = false;

    constructor() {
        effect(() => {
            const map = this.map();
            if (map && isMapUsable(map)) {
                untracked(() => this.draw.attach(map));
            }
        });

        effect(() => {
            const shapes = this.snapTo();
            untracked(() => this.draw.setSnapShapes(shapes));
        });

        // What the user does to the shape goes to the page as it happens.
        effect(() => {
            const drawn = this.draw.geometry();
            if (this.draw.mode() !== "editing" || !drawn) {
                return;
            }
            if (!this.draw.isChanged()) {
                // Back to the shape it started as (a corner added, then deleted again): the page gets its own shape back.
                if (this.lastWritten !== JSON.stringify(this.beforeEdit)) {
                    untracked(() => this.write(this.beforeEdit));
                }
                return;
            }
            this.lastWritten = JSON.stringify(drawn);
            untracked(() => this.geometry.set(drawn));
        });

        // A shape the page puts in while one is being edited (it reloaded after a save, or another record
        // was picked) ends the edit: the corners on the map belong to the shape before.
        effect(() => {
            const geometry = this.geometry();
            const json = JSON.stringify(geometry);
            if (json === this.lastWritten) {
                return;
            }
            this.lastWritten = json;
            untracked(() => {
                this.error.set(null);
                if (this.isWorking()) {
                    this.draw.stop();
                }
            });
        });

        effect(() => {
            const map = this.map();
            const geometry = this.geometry();
            if (!map || !geometry || !this.editOnLoad() || !this.enabled() || !this.visible() || this.hasOpenedOnLoad) {
                return;
            }
            this.hasOpenedOnLoad = true;
            untracked(() => this.startEdit());
        });

        effect(() => {
            const isOffered = this.enabled() && this.visible();
            if (!isOffered && untracked(() => this.isWorking())) {
                untracked(() => this.finish());
            }
        });
    }

    /** Start a new shape: click to add corners; click the first corner again, or press Enter, to finish. */
    public startDraw(): void {
        this.error.set(null);
        this.beforeEdit = this.geometry();
        this.draw.startPolygon();
    }

    /** Put the shape's corners out: drag one to move it, drag a midpoint to add one, right-click one to delete it. */
    public startEdit(): void {
        const geometry = this.geometry();
        if (!geometry) {
            return;
        }
        this.beforeEdit = geometry;
        const result = this.draw.editPolygon(geometry);
        this.error.set(result.ok ? null : `${result.reason ?? "This shape can't be edited here."} Delete it and draw it again to change it.`);
    }

    /**
     * Leave the shape as it now stands. A new shape with too few corners to be one is dropped. An edit that
     * moved nothing leaves the page the shape it gave: read back from the drawing tool the same shape is a
     * new object, which the page would take for a change.
     */
    public finish(): void {
        const isUnchangedEdit = this.mode() === "editing" && !this.draw.isChanged();
        const drawn = this.draw.current();
        this.draw.stop();
        if (isUnchangedEdit) {
            this.write(this.beforeEdit);
        } else if (drawn) {
            this.write(drawn);
        }
    }

    /**
     * Put back the shape as it was before this edit, or no shape if it was being drawn new. The page is
     * handed the very object it gave, so it can tell "back as it was" from a new shape.
     */
    public cancel(): void {
        this.draw.stop();
        this.write(this.beforeEdit);
    }

    public remove(): void {
        this.draw.stop();
        this.error.set(null);
        this.write(null);
    }

    /** Take back the corner placed last in the shape being drawn. */
    public undoLastCorner(): void {
        this.draw.undoLastCorner();
    }

    /** Turn snapping off, to put a corner near another shape without landing on it, or back on. */
    public toggleSnapping(): void {
        this.draw.setSnapping(!this.draw.isSnapping());
    }

    /**
     * Put a different shape in from the page's own code (the same shape with fewer corners, say) and, with
     * `edit`, put its corners straight out. Setting `geometry` does the first half; it always leaves the
     * new shape at rest.
     */
    public setShape(geometry: MapDrawGeometry | null, edit = false): void {
        this.draw.stop();
        this.error.set(null);
        this.write(geometry);
        if (edit && geometry) {
            this.startEdit();
        }
    }

    private write(geometry: MapDrawGeometry | null): void {
        this.lastWritten = JSON.stringify(geometry);
        this.geometry.set(geometry);
    }
}
