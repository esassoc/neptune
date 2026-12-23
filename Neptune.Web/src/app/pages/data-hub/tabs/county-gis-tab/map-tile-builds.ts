import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

/** A map layer's key as words: "RegionalSubbasins" is "Regional Subbasins", "OCTAPrioritizations" is "OCTA Prioritizations". */
export function mapLayerDisplayName(key: MapLayerKey): string {
    return key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
}

/** What to tell the person who asked for the builds, given the layers the API queued one for. */
export function mapTileBuildsQueuedMessage(keys: MapLayerKey[]): string {
    if (keys.length === 0) {
        return "No map layer is drawn from a tile file, so nothing was queued.";
    }
    const names = keys.map(mapLayerDisplayName);
    const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
    return `Map tile builds have been queued for ${list}. They run one at a time; until a layer's file is built it is drawn from the database.`;
}
