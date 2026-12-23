import type { Map as MapLibreMap } from "maplibre-gl";

/**
 * Draw order among the layer components on one map. Every component that adds style layers registers them
 * here with its `sortOrder`, so a higher number is always drawn above a lower one, whichever component was
 * added first and whatever kind of layer each draws.
 */

interface LayerOrderEntry {
    layerIDs: readonly string[];
    sortOrder: number;
}

const layerOrders = new WeakMap<MapLibreMap, LayerOrderEntry[]>();

/** True until the map has been removed. After that it has no style, and every style call would throw. */
export function isMapUsable(map: MapLibreMap): boolean {
    return !map._removed && !!map.style;
}

/**
 * The id to pass as `beforeId` when adding style layers with this sort order: the lowest style layer of the
 * nearest component drawn above. Undefined means "add on top".
 */
export function findLayerToInsertBelow(map: MapLibreMap, sortOrder: number): string | undefined {
    const above = (layerOrders.get(map) ?? [])
        .filter((entry) => entry.sortOrder > sortOrder && entry.layerIDs.length > 0 && !!map.getLayer(entry.layerIDs[0]))
        .sort((a, b) => a.sortOrder - b.sortOrder)[0];
    return above?.layerIDs[0];
}

/** Record the style layers a component has added, bottom first. Pass the same array to `forgetStyleLayers`. */
export function rememberStyleLayers(map: MapLibreMap, layerIDs: readonly string[], sortOrder: number): void {
    const order = layerOrders.get(map) ?? [];
    layerOrders.set(map, order);
    order.push({ layerIDs, sortOrder });
}

export function forgetStyleLayers(map: MapLibreMap, layerIDs: readonly string[]): void {
    const order = layerOrders.get(map);
    if (!order) {
        return;
    }
    const index = order.findIndex((entry) => entry.layerIDs === layerIDs);
    if (index >= 0) {
        order.splice(index, 1);
    }
}
