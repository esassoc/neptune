import { describe, expect, it } from "vitest";

import { DRAINAGE_TRACE_STYLE_LAYERS } from "src/app/shared/components/map/map-drainage-trace-style";
import { getMapLayerStyle } from "src/app/shared/components/map/map-layer-styles";
import { addStyleImages, drawStyleImage, STYLE_IMAGE_PIXEL_RATIO, styleImageIDs } from "src/app/shared/components/map/map-style-images";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

/** A stand-in for the map: it remembers the pictures it was given. */
function fakeMap(existing: string[] = []) {
    const added: { id: string; width: number; pixelRatio: number }[] = [];
    const have = new Set(existing);
    return {
        added,
        hasImage: (id: string) => have.has(id),
        addImage: (id: string, image: { width: number }, options: { pixelRatio: number }) => {
            have.add(id);
            added.push({ id, width: image.width, pixelRatio: options.pixelRatio });
        },
    };
}

describe("map style images", () => {
    it("draws a hatch or an arrowhead from its name, and nothing from any other name", () => {
        expect(drawStyleImage("hatch:818181:8:1")!.width).toBe(8 * STYLE_IMAGE_PIXEL_RATIO);
        expect(drawStyleImage("arrow:0099ab:ffffff:10")!.height).toBe(10 * STYLE_IMAGE_PIXEL_RATIO + 2 * STYLE_IMAGE_PIXEL_RATIO);
        expect(drawStyleImage("map-pin-orange")).toBe(null);
    });

    it("finds a picture named plainly in a layer's paint or layout", () => {
        expect(styleImageIDs(getMapLayerStyle(MapLayerKey.LoadGeneratingUnits, "loadGeneratingUnit").layers)).toEqual(["hatch:818181:8:1"]);
        expect(styleImageIDs(DRAINAGE_TRACE_STYLE_LAYERS)).toEqual(["arrow:0099ab:ffffff:10"]);
    });

    it("finds every picture inside an expression that chooses between them, each once", () => {
        const ids = styleImageIDs(getMapLayerStyle(MapLayerKey.OnlandVisualTrashAssessmentAreas, "ovtaScore").layers);

        // One hatch per score, and one for an area never assessed.
        expect(ids.length).toBe(5);
        expect(new Set(ids).size).toBe(5);
        expect(ids.every((id) => id.startsWith("hatch:"))).toBe(true);
    });

    it("finds none in a style drawn with plain colours", () => {
        expect(styleImageIDs(getMapLayerStyle(MapLayerKey.Parcels, "parcel").layers)).toEqual([]);
        expect(styleImageIDs([{}, { paint: null, layout: undefined }])).toEqual([]);
    });

    it("gives the map the pictures a style needs before its layers are added, and only the ones it lacks", () => {
        const layers = getMapLayerStyle(MapLayerKey.OnlandVisualTrashAssessmentAreas, "ovtaScore").layers;
        const [alreadyThere] = styleImageIDs(layers);
        const map = fakeMap([alreadyThere]);

        addStyleImages(map, layers);

        expect(map.added.length).toBe(4);
        expect(map.added.some((image) => image.id === alreadyThere)).toBe(false);
        expect(map.added.every((image) => image.pixelRatio === STYLE_IMAGE_PIXEL_RATIO)).toBe(true);

        addStyleImages(map, layers);
        expect(map.added.length, "nothing is added twice").toBe(4);
    });
});
