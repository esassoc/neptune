import { Injectable, OnDestroy, signal } from "@angular/core";
import type { Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
import { GeoJSONStoreFeatures, HexColor, TerraDraw, TerraDrawModeUndoRedo, TerraDrawPolygonMode, TerraDrawSelectMode, ValidateNotSelfIntersecting } from "terra-draw";
import { TerraDrawMapLibreGLAdapter } from "terra-draw-maplibre-gl-adapter";
import { DrawRing, geometryOfRings, ringsOfGeometry, ringUnderClick } from "src/app/shared/components/map/map-draw-rings";
import { SNAP_PIXELS, SnapLine, snapLineOf, snapLinesOfFeatures, snapPosition, SnapView } from "src/app/shared/components/map/map-draw-snapping";
import { MAP_PIN_HEIGHT, MAP_PIN_WIDTH } from "src/app/shared/components/map/map-marker/map-marker.component";

export type MapDrawGeometry = GeoJSON.Polygon | GeoJSON.MultiPolygon;
export type MapDrawMode = "idle" | "drawing" | "editing";
/** Shapes to snap to: one collection, or several (the page's pins and its lines, say), any of which may not have arrived yet. */
export type MapSnapShapes = GeoJSON.FeatureCollection | readonly (GeoJSON.FeatureCollection | null | undefined)[] | null | undefined;

/** Whether a shape could be loaded for editing, and if not, why. */
export interface MapDrawResult {
    ok: boolean;
    reason?: string;
}

/** terra-draw rejects coordinates with more decimal places than this; 9 places is about a tenth of a millimetre. */
const COORDINATE_PRECISION = 9;

/** The draft colour the Leaflet delineation editor uses. */
const DRAFT_COLOR = "#4782ff";
const HANDLE_COLOR = "#ffffff";
/** A hole is drawn over its outline's fill, so it is filled pale to read as cut out of it. */
const HOLE_COLOR = "#ffffff";
const DRAFT_FILL_OPACITY = 0.4;
const HOLE_FILL_OPACITY = 0.7;

/** Where a ring belongs in the shape it was loaded from: which polygon, and outline (0) or hole (1 and up). */
const PART_PROPERTY = "shapePart";
const RING_PROPERTY = "shapeRing";

function isHole(feature: GeoJSONStoreFeatures): boolean {
    const ring = feature.properties?.[RING_PROPERTY];
    return typeof ring === "number" && ring > 0;
}

/** A ring of the shape: a polygon in terra-draw's store that isn't a handle, a midpoint or still being drawn. */
function isFinishedRing(feature: GeoJSONStoreFeatures): boolean {
    return feature.geometry.type === "Polygon" && feature.properties?.mode === "polygon" && !feature.properties?.currentlyDrawing;
}

/**
 * On the map's canvas container while a polygon is being drawn, and while a corner of a finished one is being
 * dragged. Pins and clusters let the pointer through then (_maplibre.scss): a click on a pin places a corner,
 * and a corner dragged over a pin keeps moving, and either snaps to the pin's point. Between drags the pins
 * of a shape being edited take clicks as usual.
 */
const DRAWING_CLASS = "map-drawing-shape";

/** A click this close to a ring's edge, in pixels, counts as a click on the ring. */
const RING_PICK_PIXELS = 6;

function isWithinPixelsOfRing(map: MapLibreMap, click: { x: number; y: number }, coordinates: readonly GeoJSON.Position[], pixels: number): boolean {
    let previous = map.project(coordinates[0] as [number, number]);
    for (let index = 1; index < coordinates.length; index++) {
        const next = map.project(coordinates[index] as [number, number]);
        const dx = next.x - previous.x;
        const dy = next.y - previous.y;
        const lengthSquared = dx * dx + dy * dy;
        // How far along the edge the nearest point to the click lies: 0 at one corner, 1 at the other.
        const along = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((click.x - previous.x) * dx + (click.y - previous.y) * dy) / lengthSquared));
        if (Math.hypot(click.x - (previous.x + along * dx), click.y - (previous.y + along * dy)) <= pixels) {
            return true;
        }
        previous = next;
    }
    return false;
}

const fillColorOf = (feature: GeoJSONStoreFeatures): HexColor => (isHole(feature) ? HOLE_COLOR : DRAFT_COLOR);
const fillOpacityOf = (feature: GeoJSONStoreFeatures): number => (isHole(feature) ? HOLE_FILL_OPACITY : DRAFT_FILL_OPACITY);

function roundCoordinate(value: number): number {
    return Number(value.toFixed(COORDINATE_PRECISION));
}

type FeatureID = NonNullable<GeoJSONStoreFeatures["id"]>;

/** What terra-draw hands a snapping function: where the pointer is, and which ring the point belongs to. */
interface SnapPointer {
    containerX: number;
    containerY: number;
}
interface SnapContext extends Pick<SnapView, "project" | "unproject"> {
    currentId?: FeatureID;
}

/**
 * Polygon drawing and editing on one MapLibre map, on top of terra-draw. Shapes go in and come out as GeoJSON
 * in longitude/latitude (EPSG:4326).
 *
 * One instance serves one map: provide it in the page component's `providers`, then call `attach` with the
 * loaded map.
 *
 * A shape is edited ring by ring: each part of a multipolygon, and each hole in a part, is an outline of its
 * own with its own corners, and `current` puts them back together. Click a part or a hole to bring up its
 * corners. Nothing here keeps a hole inside its outline or parts from overlapping; the API repairs what it is
 * sent before storing it.
 *
 * A corner being placed or dragged snaps to a corner or an edge within 20 pixels: of the shape's other rings,
 * and of whatever shapes the page hands `setSnapShapes`. Never to its own ring, which would only fold the
 * ring onto itself. `setSnapping(false)` turns it off.
 *
 * While a polygon is being drawn, `undoLastCorner` takes back the corner placed last, one at a time.
 *
 * What terra-draw does not edit, and `editPolygon` reports instead: a shape that already crosses itself.
 */
@Injectable()
export class MapDrawService implements OnDestroy {
    private map: MapLibreMap | null = null;
    private draw: TerraDraw | null = null;
    /** The shape `editPolygon` loaded (or "null" for a new drawing), to tell a real change from a selection update. */
    private initialGeometryJson = JSON.stringify(null);
    private restoreCooperativeGestures = false;
    /** True from a press on the map until the pointer is let go, while a shape is being drawn or edited. */
    private isPointerDownOnMap = false;

    /** The page's shapes to snap to. */
    private snapShapeLines: SnapLine[] = [];
    /**
     * The shape's own finished rings as runs to snap to, by ring. Kept here and not read from terra-draw on
     * every move of the pointer: its snapshot copies every corner handle and midpoint with the rings.
     */
    private readonly ringSnapLines = new Map<FeatureID, SnapLine>();
    /** Rings whose corners have moved since their run was made. */
    private readonly staleRingSnapLines = new Set<FeatureID>();

    private readonly modeSignal = signal<MapDrawMode>("idle");
    private readonly geometrySignal = signal<MapDrawGeometry | null>(null);
    private readonly isChangedSignal = signal(false);
    private readonly isSnappingSignal = signal(true);
    private readonly canUndoCornerSignal = signal(false);

    /** What the tool is doing now. */
    public readonly mode = this.modeSignal.asReadonly();
    /** The shape as it stands, updated on every change; null while idle or before a first polygon is finished. */
    public readonly geometry = this.geometrySignal.asReadonly();
    /** True once the user has changed the shape since `startPolygon` or `editPolygon`. */
    public readonly isChanged = this.isChangedSignal.asReadonly();
    /** Whether a corner snaps to what is near it. On until `setSnapping(false)`. */
    public readonly isSnapping = this.isSnappingSignal.asReadonly();
    /** True while a polygon is being drawn and has a corner that `undoLastCorner` can take back. */
    public readonly canUndoCorner = this.canUndoCornerSignal.asReadonly();

    public setSnapping(on: boolean): void {
        this.isSnappingSignal.set(on);
    }

    /**
     * Take back the corner placed last in the polygon being drawn; again for the one before it. For a
     * misplaced click, which otherwise costs the whole drawing. Does nothing once the polygon is finished:
     * from then on a corner is dragged or deleted like any other.
     */
    public undoLastCorner(): void {
        const draw = this.draw;
        if (draw?.enabled && this.modeSignal() === "drawing" && draw.canUndo()) {
            draw.undo();
        }
        this.refreshCanUndoCorner();
    }

    private setMode(mode: MapDrawMode): void {
        this.modeSignal.set(mode);
        this.refreshPointerThroughPins();
    }

    /** A press on the map itself, which is how a corner drag starts; a press on a pin never reaches the canvas. */
    private readonly onCanvasPointerDown = (): void => {
        this.isPointerDownOnMap = true;
        this.refreshPointerThroughPins();
    };

    private readonly onPointerUp = (): void => {
        if (this.isPointerDownOnMap) {
            this.isPointerDownOnMap = false;
            this.refreshPointerThroughPins();
        }
    };

    /** See `DRAWING_CLASS`. */
    private refreshPointerThroughPins(): void {
        const mode = this.modeSignal();
        try {
            this.map?.getCanvasContainer().classList.toggle(DRAWING_CLASS, mode === "drawing" || (mode === "editing" && this.isPointerDownOnMap));
        } catch {
            // The map was removed first; its container went with it.
        }
    }

    private watchPointer(map: MapLibreMap): void {
        map.getCanvas().addEventListener("pointerdown", this.onCanvasPointerDown);
        window.addEventListener("pointerup", this.onPointerUp);
        window.addEventListener("pointercancel", this.onPointerUp);
    }

    private unwatchPointer(): void {
        try {
            this.map?.getCanvas().removeEventListener("pointerdown", this.onCanvasPointerDown);
        } catch {
            // The map was removed first; its canvas went with it.
        }
        window.removeEventListener("pointerup", this.onPointerUp);
        window.removeEventListener("pointercancel", this.onPointerUp);
        this.isPointerDownOnMap = false;
    }

    private refreshCanUndoCorner(): void {
        const draw = this.draw;
        this.canUndoCornerSignal.set(!!draw?.enabled && this.modeSignal() === "drawing" && draw.canUndo());
    }

    /**
     * What a corner snaps to besides the shape's own other rings: the corners and edges of other shapes, the
     * length of a line, a pin's point. Takes effect at once, mid-edit included.
     */
    public setSnapShapes(shapes: MapSnapShapes): void {
        const collections = !shapes ? [] : "features" in shapes ? [shapes] : shapes;
        this.snapShapeLines = collections.flatMap((collection) => snapLinesOfFeatures(collection));
    }

    /** The map must have finished loading its style (the host's `mapReady` has fired). */
    public attach(map: MapLibreMap): void {
        if (this.map === map) {
            return;
        }
        this.stop();
        this.map = map;
        this.draw = null;
    }

    /** Draw a new polygon: click to add corners, click the first corner or press Enter to finish, Escape to start over. */
    public startPolygon(): void {
        const draw = this.begin();
        if (!draw) {
            return;
        }
        draw.setMode("polygon");
        this.setMode("drawing");
        this.refreshCanUndoCorner();
    }

    /**
     * Load a shape for editing: drag a corner to move it, drag a midpoint to add a corner, right-click a corner
     * to delete it.
     */
    public editPolygon(geometry: MapDrawGeometry): MapDrawResult {
        const draw = this.begin();
        if (!draw) {
            return { ok: false, reason: "The map is not ready for editing." };
        }

        // terra-draw refuses a polygon with holes, so every ring goes in as a polygon of its own, marked with
        // its place in the shape; `read` puts them back together.
        const features = ringsOfGeometry(geometry).map(
            (ring) =>
                ({
                    id: draw.getFeatureId(),
                    type: "Feature",
                    geometry: { type: "Polygon", coordinates: [ring.coordinates.map(([longitude, latitude]) => [roundCoordinate(longitude), roundCoordinate(latitude)])] },
                    properties: { mode: "polygon", [PART_PROPERTY]: ring.part, [RING_PROPERTY]: ring.ring },
                }) as GeoJSONStoreFeatures
        );
        const rejected = draw.addFeatures(features).find((result) => !result.valid);
        if (rejected) {
            this.stop();
            return { ok: false, reason: rejected.reason ?? "The shape could not be loaded for editing." };
        }
        features.forEach((feature) => this.staleRingSnapLines.add(feature.id as FeatureID));

        draw.setMode("select");
        draw.selectFeature(features[0].id);
        const loaded = this.read();
        this.initialGeometryJson = JSON.stringify(loaded);
        this.setMode("editing");
        this.geometrySignal.set(loaded);
        this.isChangedSignal.set(false);
        return { ok: true };
    }

    /** The shape as it stands, in EPSG:4326; null when there is none (idle, or a polygon still being drawn). */
    public current(): MapDrawGeometry | null {
        return this.read();
    }

    /**
     * Which ring a click brings up the corners of. A hole lies inside its outline and terra-draw, asked what
     * was clicked, answers with whichever of the two it happens to come to last; and a hole with no width has
     * no inside to click. So the choice is made here, after terra-draw has made its own: the smallest ring
     * the click is in or right beside.
     */
    private readonly onMapClick = (event: MapMouseEvent): void => {
        const draw = this.draw;
        const map = this.map;
        if (!map || !draw?.enabled || this.modeSignal() !== "editing") {
            return;
        }
        const rings = draw
            .getSnapshot()
            .filter(isFinishedRing)
            .map((feature) => ({ feature, coordinates: (feature.geometry as GeoJSON.Polygon).coordinates[0] }));
        if (rings.length < 2) {
            return;
        }
        const picked = ringUnderClick(rings, [event.lngLat.lng, event.lngLat.lat], (ring) => isWithinPixelsOfRing(map, event.point, ring.coordinates, RING_PICK_PIXELS));
        if (picked?.feature.id != null && !picked.feature.properties?.selected) {
            draw.selectFeature(picked.feature.id);
        }
    };

    /**
     * Where the corner under the pointer snaps to, or undefined to leave it where the pointer is. terra-draw
     * asks on every move of the pointer while a corner is being placed or dragged.
     */
    private readonly snapToNearby = (pointer: SnapPointer, context: SnapContext): GeoJSON.Position | undefined => {
        const draw = this.draw;
        if (!this.isSnappingSignal() || !draw?.enabled) {
            return undefined;
        }
        for (const id of this.staleRingSnapLines) {
            // The ring being dragged changes with every move and is never snapped to: its run waits until another ring is dragged.
            if (id === context.currentId) {
                continue;
            }
            this.staleRingSnapLines.delete(id);
            const ring = draw.getSnapshotFeature(id);
            const line = ring && isFinishedRing(ring) ? snapLineOf((ring.geometry as GeoJSON.Polygon).coordinates[0]) : null;
            if (line) {
                this.ringSnapLines.set(id, line);
            } else {
                this.ringSnapLines.delete(id);
            }
        }
        const lines = [...this.snapShapeLines];
        this.ringSnapLines.forEach((line, id) => {
            if (id !== context.currentId) {
                lines.push(line);
            }
        });
        return snapPosition({ x: pointer.containerX, y: pointer.containerY }, lines, {
            project: context.project,
            unproject: context.unproject,
            pixels: SNAP_PIXELS,
            precision: COORDINATE_PRECISION,
            // The pages' points are drawn as pins, and a click on a pin's head is further from its point than the reach.
            pointPicture: { width: MAP_PIN_WIDTH, height: MAP_PIN_HEIGHT },
        });
    };

    /** End drawing or editing and take the shape off the map. The caller reads `current()` first if it wants to keep it. */
    public stop(): void {
        try {
            this.map?.off("click", this.onMapClick);
        } catch {
            // The map was removed first; its listeners went with it.
        }
        this.unwatchPointer();
        if (this.draw?.enabled) {
            try {
                this.draw.stop();
                if (this.restoreCooperativeGestures) {
                    this.map?.cooperativeGestures.enable();
                }
            } catch {
                // The map was removed first; its layers went with it.
            }
        }
        this.restoreCooperativeGestures = false;
        this.ringSnapLines.clear();
        this.staleRingSnapLines.clear();
        this.setMode("idle");
        this.geometrySignal.set(null);
        this.isChangedSignal.set(false);
        this.canUndoCornerSignal.set(false);
    }

    public ngOnDestroy(): void {
        this.stop();
        this.draw = null;
        this.map = null;
    }

    /** Start terra-draw (creating it on first use) with an empty store. */
    private begin(): TerraDraw | null {
        if (!this.map) {
            return null;
        }
        if (!this.draw) {
            this.draw = this.create(this.map);
        }
        if (this.draw.enabled) {
            this.draw.clear();
        } else {
            this.draw.start();
            // With cooperative gestures (touch devices) one finger scrolls the page, which would take every
            // corner drag away from the map. They are off while a shape is being drawn or edited.
            if (this.map.cooperativeGestures.isEnabled()) {
                this.map.cooperativeGestures.disable();
                this.restoreCooperativeGestures = true;
            }
        }
        // Registered after terra-draw has started, and so after its own listeners: see `onMapClick`.
        this.map.off("click", this.onMapClick);
        this.map.on("click", this.onMapClick);
        this.watchPointer(this.map);
        this.ringSnapLines.clear();
        this.staleRingSnapLines.clear();
        this.initialGeometryJson = JSON.stringify(null);
        this.geometrySignal.set(null);
        this.isChangedSignal.set(false);
        this.canUndoCornerSignal.set(false);
        return this.draw;
    }

    private create(map: MapLibreMap): TerraDraw {
        const draw = new TerraDraw({
            adapter: new TerraDrawMapLibreGLAdapter({ map, coordinatePrecision: COORDINATE_PRECISION }),
            // Each corner placed while drawing is remembered, so the last can be taken back. No key is bound to it.
            undoRedo: { modeLevel: new TerraDrawModeUndoRedo() },
            modes: [
                new TerraDrawPolygonMode({
                    validation: ValidateNotSelfIntersecting,
                    // A dot shows where the next corner will land when it is about to snap.
                    snapping: { toCustom: this.snapToNearby, showSnappingPoint: true },
                    styles: {
                        snappingPointColor: HANDLE_COLOR,
                        snappingPointOutlineColor: DRAFT_COLOR,
                        snappingPointWidth: 5,
                        snappingPointOutlineWidth: 2,
                        // These also draw the rings that aren't the selected one while a shape is edited.
                        fillColor: fillColorOf,
                        fillOpacity: fillOpacityOf,
                        outlineColor: DRAFT_COLOR,
                        outlineWidth: 2,
                        closingPointColor: HANDLE_COLOR,
                        closingPointOutlineColor: DRAFT_COLOR,
                        closingPointOutlineWidth: 2,
                    },
                }),
                new TerraDrawSelectMode({
                    // The shape stays selected until editing stops, and no key deletes it, rotates it or scales it.
                    allowManualDeselection: false,
                    keyEvents: { deselect: null, delete: null, rotate: null, scale: null },
                    flags: {
                        polygon: {
                            feature: {
                                draggable: false,
                                selfIntersectable: false,
                                validation: ValidateNotSelfIntersecting,
                                coordinates: { draggable: true, midpoints: true, deletable: true, snappable: { toCustom: this.snapToNearby } },
                            },
                        },
                    },
                    styles: {
                        selectedPolygonColor: fillColorOf,
                        selectedPolygonFillOpacity: fillOpacityOf,
                        selectedPolygonOutlineColor: DRAFT_COLOR,
                        selectedPolygonOutlineWidth: 2,
                        selectionPointColor: HANDLE_COLOR,
                        selectionPointOutlineColor: DRAFT_COLOR,
                        selectionPointWidth: 5,
                        selectionPointOutlineWidth: 2,
                        midPointColor: DRAFT_COLOR,
                        midPointOutlineColor: HANDLE_COLOR,
                        midPointWidth: 4,
                        midPointOutlineWidth: 1,
                    },
                }),
            ],
        });

        // Every edit, including each step of a drag, arrives as a change. So do selection and handle updates that
        // leave the shape as it was, which is why "changed" compares against the shape that was loaded.
        draw.on("change", (ids, type) => {
            if (this.modeSignal() === "idle" || type === "styling") {
                return;
            }
            for (const id of ids) {
                if (this.ringSnapLines.has(id)) {
                    this.staleRingSnapLines.add(id);
                }
            }
            const geometry = this.read();
            this.geometrySignal.set(geometry);
            this.isChangedSignal.set(JSON.stringify(geometry) !== this.initialGeometryJson);
        });

        // A corner placed or taken back while drawing.
        draw.on("history", () => this.refreshCanUndoCorner());

        // A finished drawing becomes an editable shape straight away, so its corners can be adjusted before saving.
        draw.on("finish", (id, context) => {
            if (context.mode === "polygon" && context.action === "draw") {
                this.staleRingSnapLines.add(id);
                draw.setMode("select");
                draw.selectFeature(id);
                this.setMode("editing");
                this.canUndoCornerSignal.set(false);
                const finished = this.read();
                this.geometrySignal.set(finished);
                // A shape now exists where there was none: that is a change, whether or not a corner is moved after.
                this.isChangedSignal.set(JSON.stringify(finished) !== this.initialGeometryJson);
            }
        });

        return draw;
    }

    /** The finished polygons in terra-draw's store, as one geometry. Handles, midpoints and a polygon still being drawn are left out. */
    private read(): MapDrawGeometry | null {
        if (!this.draw?.enabled) {
            return null;
        }
        const rings = this.draw
            .getSnapshot()
            .filter(isFinishedRing)
            .map((feature): DrawRing => {
                const part = feature.properties?.[PART_PROPERTY];
                const ring = feature.properties?.[RING_PROPERTY];
                // A polygon drawn here carries neither mark: it is an outline, and a part by itself.
                return { part: typeof part === "number" ? part : null, ring: typeof ring === "number" ? ring : 0, coordinates: (feature.geometry as GeoJSON.Polygon).coordinates[0] };
            });
        return geometryOfRings(rings);
    }
}
