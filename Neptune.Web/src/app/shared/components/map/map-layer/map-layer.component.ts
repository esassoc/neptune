import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal, untracked } from "@angular/core";
import type { FilterSpecification, LngLat, Map as MapLibreMap, MapMouseEvent, MapSourceDataEvent, PointLike, VectorTileSource } from "maplibre-gl";
import { MapLayerManifestService } from "src/app/shared/components/map/map-layer-manifest.service";
import { findLayerToInsertBelow, forgetStyleLayers, isMapUsable, rememberStyleLayers } from "src/app/shared/components/map/map-layer-order";
import { combineFilters, getMapLayerStyle, MapLayerStyleDefinition, toLayerSpecifications, withClickTarget, withHover } from "src/app/shared/components/map/map-layer-styles";
import { addStyleImages } from "src/app/shared/components/map/map-style-images";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { MapLayerManifestItemDto } from "src/app/shared/generated/model/map-layer-manifest-item-dto";
import { RefreshPattern } from "src/app/shared/generated/model/refresh-pattern";

/** A click on a feature of an interactive layer. `properties` are the tile's attributes; the geometry is not included because a tile clips it. */
export interface MapLayerFeatureClick {
    layerKey: MapLayerKey;
    /** The feature drawn on top. */
    id: number | string | null;
    /**
     * Every feature under the click, top first. Where shapes overlap, the one on top is often not the one
     * meant (a small shape inside a large one), so a caller can fetch these and choose, by size for instance.
     */
    ids: (number | string)[];
    properties: Record<string, unknown>;
    lngLat: LngLat;
}

/** Half the side of the box searched around a click, in pixels, so a thin or small shape is still easy to hit. */
const CLICK_TOLERANCE_PIXELS = 3;

/** How long reload() waits for the source before giving up on the "loaded" signal. */
const RELOAD_TIMEOUT_MS = 30000;

/** How often a live-edited layer asks the API whether its data has changed. */
const LIVE_VERSION_CHECK_MS = 30000;

/** Per map: how many components use each source. */
const sourceUseCounts = new WeakMap<MapLibreMap, Map<string, number>>();

let nextInstanceNumber = 1;

/**
 * One served map layer on a MapLibre map: it reads the layer's manifest entry, adds the vector source the
 * manifest calls for (a PMTiles file when one has been built, API tiles otherwise) and the style layers of
 * the chosen variant. Components showing the same layer key on one map share a source.
 *
 * It renders nothing itself; it can sit anywhere in the page's template.
 */
@Component({
    selector: "map-layer",
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: "./map-layer.component.html",
    styleUrl: "./map-layer.component.scss",
})
export class MapLayerComponent {
    private readonly manifestService = inject(MapLayerManifestService);

    /** The loaded map (from the host's `mapReady`). Nothing is added until it is set. */
    public readonly map = input<MapLibreMap | null>(null);
    public readonly layerKey = input.required<MapLayerKey>();
    /** A variant defined for this layer key in map-layer-styles.ts. */
    public readonly styleVariant = input.required<string>();
    public readonly visible = input(true);
    /** A MapLibre filter in expression syntax, applied on top of the style's own filter. */
    public readonly filter = input<FilterSpecification | null>(null);
    /** Whether clicks on the layer emit `featureClick` and the pointer shows over it. */
    public readonly interactive = input(false);
    /** Draw order among map-layer components on the same map: a higher number is drawn above a lower one. */
    public readonly sortOrder = input(0);

    public readonly featureClick = output<MapLayerFeatureClick>();

    /** Set once the source and style layers are on the map. */
    public readonly isAttached = signal(false);
    /** Set when the layer could not be added: not in the manifest, or no such style. */
    public readonly error = signal<string | null>(null);

    private readonly instanceNumber = nextInstanceNumber++;
    private attachedMap: MapLibreMap | null = null;
    private manifestItem: MapLayerManifestItemDto | null = null;

    /**
     * What this layer is drawing from right now: how it is served and at which data version. It changes when
     * the layer moves to a new version, so a legend or panel that shows it stays true.
     */
    public readonly served = signal<MapLayerManifestItemDto | null>(null);
    private definition: MapLayerStyleDefinition | null = null;
    private currentSourceID: string | null = null;
    private layerIDs: string[] = [];
    private isOverFeature = false;
    private wasHidden = false;

    /**
     * The feature-state key that marks the shape under the pointer. Components showing one layer key share a
     * source, and so its feature state; a key of its own keeps one component's highlight out of another's style.
     */
    private readonly hoverStateKey = `hover${this.instanceNumber}`;
    private hoveredID: number | string | null = null;

    constructor() {
        // Add the layer when the map arrives; rebuild it if the layer key or the style variant changes, or
        // it starts or stops taking clicks. The cleanup also runs when the component is destroyed.
        effect((onCleanup) => {
            const map = this.map();
            const layerKey = this.layerKey();
            const styleVariant = this.styleVariant();
            const isInteractive = this.interactive();
            if (!map) {
                return;
            }
            const subscription = this.manifestService.getLayer(layerKey).subscribe({
                next: (manifestItem) => untracked(() => this.attach(map, layerKey, styleVariant, isInteractive, manifestItem)),
                error: () => this.error.set(`The map layer list could not be loaded, so ${layerKey} is not shown.`),
            });
            onCleanup(() => {
                subscription.unsubscribe();
                this.detach();
            });
        });

        effect(() => {
            const visible = this.visible();
            if (this.isAttached()) {
                untracked(() => this.applyVisibility(visible));
            }
        });

        effect(() => {
            const filter = this.filter();
            if (this.isAttached()) {
                untracked(() => this.applyFilter(filter));
            }
        });
    }

    /** The id of the MapLibre source this layer draws from; null until attached. */
    public get sourceID(): string | null {
        return this.currentSourceID;
    }

    /** The ids of this component's style layers on the map, bottom first. */
    public get styleLayerIDs(): readonly string[] {
        return this.layerIDs;
    }

    /**
     * Ask the API whether the layer's data has moved to a new version, and if it has, point the source at the
     * new version's tiles (or PMTiles file). Tile URLs carry the version, so the browser and the API can both
     * keep a tile for as long as its version is current; a new version is a new URL. The tiles on screen stay
     * until their replacements arrive.
     *
     * Call it after saving an edit. A live-edited layer also calls it by itself every so often, which is how
     * a map picks up other people's edits.
     *
     * Resolves when the source has finished loading the new tiles, or at once when the version hasn't moved.
     *
     * @param reuseManifestNewerThanMs accept a layer list read within this many milliseconds instead of
     * asking again. Leave it at zero after a save, when only a fresh read will show the new version.
     */
    public reload(reuseManifestNewerThanMs = 0): Promise<void> {
        const map = this.attachedMap;
        const sourceID = this.currentSourceID;
        const manifestItem = this.manifestItem;
        if (!map || !sourceID || !manifestItem || !isMapUsable(map)) {
            return Promise.resolve();
        }
        const source = map.getSource(sourceID) as VectorTileSource | undefined;
        if (!source) {
            return Promise.resolve();
        }

        return new Promise<void>((resolve) => {
            this.manifestService.refresh(reuseManifestNewerThanMs);
            this.manifestService.getLayer(this.layerKey()).subscribe({
                next: (fresh) => {
                    // Only the same kind of source is repointed here. A layer that has switched between tiles
                    // and a PMTiles file is picked up the next time the page loads.
                    const wasPmtiles = this.manifestService.isServedAsPmtiles(manifestItem);
                    if (!fresh || this.manifestItem !== manifestItem || !isMapUsable(map) || this.manifestService.isServedAsPmtiles(fresh) !== wasPmtiles) {
                        resolve();
                        return;
                    }
                    const unchanged = wasPmtiles ? fresh.PmtilesUrl === manifestItem.PmtilesUrl : fresh.TilesUrl === manifestItem.TilesUrl;
                    if (unchanged) {
                        resolve();
                        return;
                    }
                    this.manifestItem = fresh;
                    this.served.set(fresh);
                    const loaded = this.whenSourceLoaded(map, sourceID);
                    if (wasPmtiles) {
                        source.setUrl(this.manifestService.pmtilesUrl(fresh));
                    } else {
                        source.setTiles([this.manifestService.tilesUrl(fresh)]);
                    }
                    loaded.then(resolve);
                },
                error: () => resolve(),
            });
        });
    }

    private versionCheckTimer: ReturnType<typeof setInterval> | null = null;

    /** A live-edited layer checks for a new version on a timer, while the tab is showing and the layer is switched on. */
    private startVersionChecks(manifestItem: MapLayerManifestItemDto): void {
        this.stopVersionChecks();
        if (manifestItem.Refresh !== RefreshPattern.Live) {
            return;
        }
        this.versionCheckTimer = setInterval(() => {
            if (document.visibilityState === "visible" && this.visible()) {
                // Layers on one page tick together; they share one read of the layer list.
                void this.reload(LIVE_VERSION_CHECK_MS / 2);
            }
        }, LIVE_VERSION_CHECK_MS);
    }

    private stopVersionChecks(): void {
        if (this.versionCheckTimer != null) {
            clearInterval(this.versionCheckTimer);
            this.versionCheckTimer = null;
        }
    }

    /**
     * Resolves at the first `sourcedata` event that reports the source loaded after it has been seen loading.
     * The "seen loading" step matters: the first event after a URL change still describes the old tiles.
     * `idle` (nothing left to load or draw) and a timeout are fallbacks for a view with no tiles to fetch.
     */
    private whenSourceLoaded(map: MapLibreMap, sourceID: string): Promise<void> {
        return new Promise<void>((resolve) => {
            let sawLoading = false;
            const finish = () => {
                map.off("sourcedata", onSourceData);
                map.off("idle", finish);
                clearTimeout(timeout);
                resolve();
            };
            const onSourceData = (event: MapSourceDataEvent) => {
                if (event.sourceId !== sourceID) {
                    return;
                }
                if (!event.isSourceLoaded) {
                    sawLoading = true;
                } else if (sawLoading) {
                    finish();
                }
            };
            const timeout = setTimeout(finish, RELOAD_TIMEOUT_MS);
            map.on("sourcedata", onSourceData);
            map.on("idle", finish);
        });
    }

    private attach(map: MapLibreMap, layerKey: MapLayerKey, styleVariant: string, isInteractive: boolean, manifestItem: MapLayerManifestItemDto | null): void {
        if (this.isAttached() || !isMapUsable(map)) {
            return;
        }
        const style = getMapLayerStyle(layerKey, styleVariant);
        if (!manifestItem) {
            this.error.set(`The API does not serve a map layer called ${layerKey}.`);
            return;
        }
        if (!style) {
            this.error.set(`The ${layerKey} map layer has no "${styleVariant}" style.`);
            return;
        }
        this.error.set(null);
        // A layer that takes clicks must be clickable anywhere inside a shape, also when its style only outlines
        // it, and its shapes fill in under the pointer to show that they can be clicked.
        const definition = isInteractive ? withHover(withClickTarget(style), this.hoverStateKey) : style;

        const sourceID = `map-layer-${layerKey}`;
        const useCounts = sourceUseCounts.get(map) ?? new Map<string, number>();
        sourceUseCounts.set(map, useCounts);
        if (!map.getSource(sourceID)) {
            map.addSource(sourceID, this.manifestService.buildSource(manifestItem));
        }
        useCounts.set(sourceID, (useCounts.get(sourceID) ?? 0) + 1);

        const layers = toLayerSpecifications(definition, `${sourceID}-${styleVariant}-${this.instanceNumber}`, sourceID, manifestItem.SourceLayer, this.filter());
        const beforeID = findLayerToInsertBelow(map, this.sortOrder());
        // Before the layers, not after: a tile built while a hatch is missing is drawn without it.
        addStyleImages(map, layers);
        for (const layer of layers) {
            layer.layout = { ...layer.layout, visibility: this.visible() ? "visible" : "none" };
            map.addLayer(layer, beforeID);
        }

        this.attachedMap = map;
        this.wasHidden = !this.visible();
        this.manifestItem = manifestItem;
        this.served.set(manifestItem);
        this.startVersionChecks(manifestItem);
        this.definition = definition;
        this.currentSourceID = sourceID;
        this.layerIDs = layers.map((layer) => layer.id);

        rememberStyleLayers(map, this.layerIDs, this.sortOrder());

        map.on("click", this.onMapClick);
        map.on("mousemove", this.onMapMouseMove);
        map.on("mouseout", this.onMapMouseOut);
        this.isAttached.set(true);
    }

    private detach(): void {
        // While the source can still be named: its other users keep its feature state.
        this.setHovered(null);
        const map = this.attachedMap;
        const sourceID = this.currentSourceID;
        const layerIDs = this.layerIDs;
        this.attachedMap = null;
        this.manifestItem = null;
        this.served.set(null);
        this.stopVersionChecks();
        this.definition = null;
        this.currentSourceID = null;
        this.layerIDs = [];
        this.isAttached.set(false);
        if (!map || !sourceID) {
            return;
        }

        forgetStyleLayers(map, layerIDs);
        const useCounts = sourceUseCounts.get(map);
        const remainingUses = (useCounts?.get(sourceID) ?? 1) - 1;
        useCounts?.set(sourceID, remainingUses);

        // The host may already have removed the map (it is destroyed along with this component); then there is nothing to undo.
        if (!isMapUsable(map)) {
            return;
        }
        map.off("click", this.onMapClick);
        map.off("mousemove", this.onMapMouseMove);
        map.off("mouseout", this.onMapMouseOut);
        if (this.isOverFeature) {
            map.getCanvas().style.cursor = "";
            this.isOverFeature = false;
        }
        for (const layerID of layerIDs) {
            if (map.getLayer(layerID)) {
                map.removeLayer(layerID);
            }
        }
        if (remainingUses <= 0 && map.getSource(sourceID)) {
            map.removeSource(sourceID);
            useCounts?.delete(sourceID);
        }
    }

    private applyVisibility(visible: boolean): void {
        const map = this.attachedMap;
        if (!map || !isMapUsable(map)) {
            return;
        }
        for (const layerID of this.layerIDs) {
            map.setLayoutProperty(layerID, "visibility", visible ? "visible" : "none");
        }
        if (!visible) {
            this.setHovered(null);
        }
        // A hidden live layer stops checking for new versions, so it catches up when it is shown again.
        if (visible && this.wasHidden && this.manifestItem?.Refresh === RefreshPattern.Live) {
            void this.reload(LIVE_VERSION_CHECK_MS / 2);
        }
        this.wasHidden = !visible;
    }

    private applyFilter(filter: FilterSpecification | null): void {
        const map = this.attachedMap;
        if (!map || !this.definition || !isMapUsable(map)) {
            return;
        }
        this.definition.layers.forEach((layer, index) => {
            map.setFilter(this.layerIDs[index], combineFilters(layer.filter, filter));
        });
    }

    private featuresAt(map: MapLibreMap, point: { x: number; y: number }) {
        const box: [PointLike, PointLike] = [
            [point.x - CLICK_TOLERANCE_PIXELS, point.y - CLICK_TOLERANCE_PIXELS],
            [point.x + CLICK_TOLERANCE_PIXELS, point.y + CLICK_TOLERANCE_PIXELS],
        ];
        return map.queryRenderedFeatures(box, { layers: this.layerIDs });
    }

    private readonly onMapClick = (event: MapMouseEvent): void => {
        const map = this.attachedMap;
        if (!map || !this.interactive() || !this.visible() || this.layerIDs.length === 0) {
            return;
        }
        // The first feature is the one drawn on top. A feature with no id is a dot standing in for a shape too
        // small to see at this zoom; it can't be identified, so it is skipped.
        const identifiable = this.featuresAt(map, event.point).filter((candidate) => this.idOf(candidate) != null);
        const feature = identifiable[0];
        if (!feature) {
            return;
        }
        const properties = (feature.properties ?? {}) as Record<string, unknown>;
        const id = this.idOf(feature);
        // A shape comes back once per style layer and once per tile it crosses; each id is listed once.
        const ids = [...new Set(identifiable.map((candidate) => this.idOf(candidate)!))];
        this.featureClick.emit({ layerKey: this.layerKey(), id, ids, properties, lngLat: event.lngLat });
    };

    private readonly onMapMouseMove = (event: MapMouseEvent): void => {
        const map = this.attachedMap;
        if (!map) {
            return;
        }
        const features = this.interactive() && this.visible() && this.layerIDs.length > 0 ? this.featuresAt(map, event.point) : [];
        const isOver = features.length > 0;
        if (isOver !== this.isOverFeature) {
            this.isOverFeature = isOver;
            map.getCanvas().style.cursor = isOver ? "pointer" : "";
        }
        // The shape a click here would pick.
        this.setHovered(features.map((candidate) => this.idOf(candidate)).find((id) => id != null) ?? null);
    };

    private readonly onMapMouseOut = (): void => this.setHovered(null);

    private idOf(candidate: { id?: number | string; properties?: unknown }): number | string | null {
        const idAttribute = this.manifestItem?.IDAttribute;
        return candidate.id ?? (idAttribute ? ((candidate.properties ?? {}) as Record<string, number | string | undefined>)[idAttribute] : undefined) ?? null;
    }

    /** Moves this component's highlight to the shape with `id`, or takes it away. */
    private setHovered(id: number | string | null): void {
        const previous = this.hoveredID;
        if (id === previous) {
            return;
        }
        this.hoveredID = id;
        const map = this.attachedMap;
        const source = this.currentSourceID;
        const sourceLayer = this.manifestItem?.SourceLayer;
        if (!map || !source || !sourceLayer || !isMapUsable(map) || !map.getSource(source)) {
            return;
        }
        if (previous != null) {
            map.setFeatureState({ source, sourceLayer, id: previous }, { [this.hoverStateKey]: false });
        }
        if (id != null) {
            map.setFeatureState({ source, sourceLayer, id }, { [this.hoverStateKey]: true });
        }
    }
}
