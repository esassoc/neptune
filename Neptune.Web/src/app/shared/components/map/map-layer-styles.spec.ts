import { StyleSpecification, validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { describe, expect, it } from "vitest";

import { DELINEATION_RULES, getMapLayerStyle, listMapLayerStyles, MapLayerStyleDefinition, toLayerSpecifications } from "src/app/shared/components/map/map-layer-styles";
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

    it("has a verified-only delineation style, which neither draws nor lists provisional ones", () => {
        const verified = getMapLayerStyle(MapLayerKey.Delineations, "delineationVerified");
        expect(verified.legend.map((row) => row.label)).toEqual(["Centralized (Verified)", "Distributed (Verified)", "WQMP Boundary (Verified)"]);
        for (const layer of verified.layers) {
            expect(JSON.stringify(layer.filter), layer.id).not.toContain("Provisional");
            expect(JSON.stringify(layer.paint), layer.id).not.toContain("Provisional");
        }
    });
});
