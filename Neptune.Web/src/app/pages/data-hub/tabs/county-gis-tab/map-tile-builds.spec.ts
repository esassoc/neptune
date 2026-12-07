import { describe, expect, it } from "vitest";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { mapLayerDisplayName, mapTileBuildsQueuedMessage } from "./map-tile-builds";

describe("map tile builds", () => {
    it("writes a layer key as words, keeping an acronym whole", () => {
        expect(mapLayerDisplayName(MapLayerKey.Parcels)).toBe("Parcels");
        expect(mapLayerDisplayName(MapLayerKey.RegionalSubbasins)).toBe("Regional Subbasins");
        expect(mapLayerDisplayName(MapLayerKey.LandUseBlocks)).toBe("Land Use Blocks");
        expect(mapLayerDisplayName(MapLayerKey.OCTAPrioritizations)).toBe("OCTA Prioritizations");
    });

    it("names every layer the API queued a build for", () => {
        const message = mapTileBuildsQueuedMessage([MapLayerKey.Jurisdictions, MapLayerKey.LandUseBlocks, MapLayerKey.Parcels]);
        expect(message).toContain("queued for Jurisdictions, Land Use Blocks and Parcels.");
    });

    it("names a single layer without a list", () => {
        expect(mapTileBuildsQueuedMessage([MapLayerKey.Parcels])).toContain("queued for Parcels.");
    });

    it("says so when no layer is drawn from a tile file", () => {
        expect(mapTileBuildsQueuedMessage([])).toBe("No map layer is drawn from a tile file, so nothing was queued.");
    });
});
