import { StyleSpecification, validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { describe, expect, it } from "vitest";

import {
    CLICK_TARGET_LAYER_ID,
    DELINEATION_RULES,
    getMapLayerStyle,
    keepIDsFilter,
    LAND_USE_BLOCK_RULES,
    OVTA_SCORE_RULES,
    listMapLayerStyles,
    MapLayerStyleDefinition,
    REGIONAL_SUBBASIN_MIN_ZOOM,
    toLayerSpecifications,
    withClickTarget,
} from "src/app/shared/components/map/map-layer-styles";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

/** The style's layers on a stand-in vector source, as the layer component would add them to a map. */
function asStyle(definition: MapLayerStyleDefinition): StyleSpecification {
    return {
        version: 8,
        sources: { layer: { type: "vector", tiles: ["https://example.invalid/{z}/{x}/{y}.pbf"], minzoom: 0, maxzoom: 14 } },
        layers: toLayerSpecifications(definition, "test", "layer", "layer"),
    };
}

describe("map layer styles", () => {
    const styles = listMapLayerStyles();

    it("defines at least one style for every layer key", () => {
        for (const layerKey of Object.values(MapLayerKey)) {
            expect(
                styles.some((style) => style.layerKey === layerKey),
                layerKey
            ).toBe(true);
        }
    });

    for (const { layerKey, styleVariant, definition } of styles) {
        describe(`${layerKey} / ${styleVariant}`, () => {
            it("is a valid MapLibre style", () => {
                const errors = validateStyleMin(asStyle(definition));
                expect(errors.map((error) => error.message)).toEqual([]);
            });

            it("is still valid with a caller filter combined in", () => {
                const style = asStyle(definition);
                style.layers = toLayerSpecifications(definition, "test", "layer", "layer", ["==", ["get", "StormwaterJurisdictionID"], 1]);
                expect(validateStyleMin(style).map((error) => error.message)).toEqual([]);
            });

            it("has a legend row for something it draws, with unique labels", () => {
                expect(definition.legend.length).toBeGreaterThan(0);
                const labels = definition.legend.map((row) => row.label);
                expect(new Set(labels).size).toBe(labels.length);
                for (const row of definition.legend) {
                    expect(row.fill ?? row.stroke, row.label).toBeTruthy();
                }
            });

            it("can be looked up by layer key and variant", () => {
                expect(getMapLayerStyle(layerKey, styleVariant)).toBe(definition);
            });
        });
    }

    it("rejects a broken style, so a passing check above means something", () => {
        const definition = getMapLayerStyle(MapLayerKey.Parcels, "parcel");
        const style = asStyle(definition);
        (style.layers[0] as any).paint = { "fill-color": ["get"], "not-a-property": 1 };
        expect(validateStyleMin(style).length).toBeGreaterThan(0);
    });

    it("draws the delineation style's six rules: type by status", () => {
        expect(DELINEATION_RULES.length).toBe(6);
        const combinations = new Set(DELINEATION_RULES.map((rule) => `${rule.delineationType}|${rule.delineationStatus}`));
        expect(combinations.size).toBe(6);
        expect(getMapLayerStyle(MapLayerKey.Delineations, "delineation").legend.map((row) => row.label)).toEqual(DELINEATION_RULES.map((rule) => rule.label));
    });

    it("colours every land use type the legend lists, and lists every one it colours", () => {
        const style = getMapLayerStyle(MapLayerKey.LandUseBlocks, "landUseBlock");
        expect(style.legend.map((row) => row.label)).toEqual(LAND_USE_BLOCK_RULES.map((rule) => rule.label));
        const fill = JSON.stringify(style.layers.find((layer) => layer.id === "fill")!.paint);
        for (const rule of LAND_USE_BLOCK_RULES) {
            expect(fill, rule.label).toContain(`${rule.priorityLandUseTypeID},"${rule.color}"`);
        }
    });

    it("hatches an OVTA area by its score, and one never assessed in grey", () => {
        const style = getMapLayerStyle(MapLayerKey.OnlandVisualTrashAssessmentAreas, "ovtaScore");
        expect(style.legend.map((row) => row.label)).toEqual(["A", "B", "C", "D", "Not Assessed"]);
        const pattern = JSON.stringify(style.layers.find((layer) => layer.id === "fill")!.paint);
        for (const rule of OVTA_SCORE_RULES) {
            expect(pattern, rule.label).toContain(`hatch:${rule.color.slice(1)}:16:3`);
        }
        // The last value of a `match` is what anything unmatched gets, which here is an area with no score.
        expect(pattern.endsWith(`"hatch:808080:16:3"]}`)).toBe(true);
    });

    it("gives an outline-only style an unseen fill to click on, under its own layers and at the same zooms", () => {
        const outlined = getMapLayerStyle(MapLayerKey.RegionalSubbasins, "regionalSubbasin");
        const clickable = withClickTarget(outlined);

        expect(clickable.layers.map((layer) => layer.id)).toEqual([CLICK_TARGET_LAYER_ID, ...outlined.layers.map((layer) => layer.id)]);
        expect(clickable.layers[0].type).toBe("fill");
        expect(clickable.layers[0].paint).toEqual({ "fill-color": "#000000", "fill-opacity": 0 });
        expect(clickable.layers[0].minzoom).toBe(REGIONAL_SUBBASIN_MIN_ZOOM);
        expect(validateStyleMin(asStyle(clickable)).map((error) => error.message)).toEqual([]);
        // The style itself is not changed: the same definition also draws layers that take no clicks.
        expect(outlined.layers.some((layer) => layer.id === CLICK_TARGET_LAYER_ID)).toBe(false);
    });

    it("leaves a style that already fills its shapes as it is", () => {
        const filled = getMapLayerStyle(MapLayerKey.Parcels, "parcel");

        expect(withClickTarget(filled)).toBe(filled);
    });

    it("filters a layer to some ids: no list keeps everything, an empty list keeps nothing", () => {
        expect(keepIDsFilter("StormwaterJurisdictionID", undefined)).toBeNull();
        expect(keepIDsFilter("StormwaterJurisdictionID", [3, 9])).toEqual(["in", ["get", "StormwaterJurisdictionID"], ["literal", [3, 9]]]);
        // Not null: someone with no jurisdictions must not be shown every jurisdiction's shapes.
        expect(keepIDsFilter("StormwaterJurisdictionID", [])).toEqual(["in", ["get", "StormwaterJurisdictionID"], ["literal", []]]);

        const blocks = getMapLayerStyle(MapLayerKey.LandUseBlocks, "landUseBlock");
        const filtered = { ...blocks, layers: toLayerSpecifications(blocks, "test", "test-source", "test-layer", keepIDsFilter("StormwaterJurisdictionID", [3, 9])) };
        expect(validateStyleMin({ version: 8, sources: { "test-source": { type: "vector", tiles: ["https://example.test/{z}/{x}/{y}.pbf"] } }, layers: filtered.layers }).map((error) => error.message)).toEqual([]);
    });

    it("has a verified-only delineation style, which neither draws nor lists provisional ones", () => {
        const verified = getMapLayerStyle(MapLayerKey.Delineations, "delineationVerified");
        expect(verified.legend.map((row) => row.label)).toEqual(["Centralized (Verified)", "Distributed (Verified)", "WQMP Boundary (Verified)"]);
        for (const layer of verified.layers) {
            expect(JSON.stringify(layer.filter), layer.id).not.toContain("Provisional");
            expect(JSON.stringify(layer.paint), layer.id).not.toContain("Provisional");
        }
    });
});
