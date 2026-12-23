import type { Map as MapLibreMap } from "maplibre-gl";
import { describe, expect, it } from "vitest";

import { findLayerToInsertBelow, forgetStyleLayers, isMapUsable, rememberStyleLayers } from "src/app/shared/components/map/map-layer-order";

/** A stand-in map that knows only which style layers exist. */
function fakeMap(existingLayerIDs: string[] = []): { map: MapLibreMap; layers: Set<string> } {
    const layers = new Set(existingLayerIDs);
    const map = { _removed: false, style: {}, getLayer: (id: string) => (layers.has(id) ? { id } : undefined) } as unknown as MapLibreMap;
    return { map, layers };
}

describe("map layer order", () => {
    it("adds on top when nothing is drawn above", () => {
        const { map, layers } = fakeMap();
        layers.add("low-fill");
        rememberStyleLayers(map, ["low-fill"], 10);

        expect(findLayerToInsertBelow(map, 20)).toBe(undefined);
    });

    it("inserts below the nearest component drawn above, at that component's lowest layer", () => {
        const { map, layers } = fakeMap();
        for (const id of ["top-fill", "top-line", "middle-fill", "middle-line"]) {
            layers.add(id);
        }
        // Registered out of order, as components attach in whatever order their data arrives.
        rememberStyleLayers(map, ["top-fill", "top-line"], 60);
        rememberStyleLayers(map, ["middle-fill", "middle-line"], 40);

        expect(findLayerToInsertBelow(map, 10)).toBe("middle-fill");
        expect(findLayerToInsertBelow(map, 50)).toBe("top-fill");
        expect(findLayerToInsertBelow(map, 60)).toBe(undefined);
    });

    it("ignores a component whose layers are gone or forgotten", () => {
        const { map, layers } = fakeMap();
        const removedFromMap = ["removed-fill"];
        const forgotten = ["forgotten-fill"];
        layers.add("forgotten-fill");
        layers.add("kept-fill");
        rememberStyleLayers(map, removedFromMap, 20);
        rememberStyleLayers(map, forgotten, 30);
        rememberStyleLayers(map, ["kept-fill"], 40);
        forgetStyleLayers(map, forgotten);

        expect(findLayerToInsertBelow(map, 10)).toBe("kept-fill");
    });

    it("keeps each map's order to itself", () => {
        const first = fakeMap(["a"]);
        const second = fakeMap(["a"]);
        rememberStyleLayers(first.map, ["a"], 50);

        expect(findLayerToInsertBelow(first.map, 10)).toBe("a");
        expect(findLayerToInsertBelow(second.map, 10)).toBe(undefined);
    });

    it("treats a removed map as unusable", () => {
        const { map } = fakeMap();
        expect(isMapUsable(map)).toBe(true);
        (map as unknown as { _removed: boolean })._removed = true;
        expect(isMapUsable(map)).toBe(false);
    });
});
