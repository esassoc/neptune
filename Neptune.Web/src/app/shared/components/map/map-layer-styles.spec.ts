import { expression, StyleSpecification, validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { describe, expect, it } from "vitest";

import {
    CLICK_TARGET_LAYER_ID,
    CURRENT_LOAD_CLASSES,
    DELINEATION_RULES,
    getMapLayerStyle,
    HOVER_FILL_OPACITY,
    HOVER_LAYER_ID,
    keepIDsFilter,
    LAND_USE_BLOCK_RULES,
    LOAD_DELTA_CLASSES,
    OVTA_SCORE_RULES,
    PARCEL_LABEL_MIN_ZOOM,
    PERMIT_TYPE_RULES,
    listMapLayerStyles,
    MapLayerStyleDefinition,
    REGIONAL_SUBBASIN_MIN_ZOOM,
    TRASH_AREA_RULES,
    TRASH_CAPTURE_STATUS_RULES,
    toLayerSpecifications,
    withClickTarget,
    withHover,
} from "src/app/shared/components/map/map-layer-styles";
import { MAP_GLYPH_FONT_STACKS, mapGlyphsUrl } from "src/app/shared/components/map/map-glyphs";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

/** The style's layers on a stand-in vector source, as the layer component would add them to a map. */
function asStyle(definition: MapLayerStyleDefinition): StyleSpecification {
    return {
        version: 8,
        // As the map's own style has.
        glyphs: mapGlyphsUrl("https://example.invalid/"),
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

            it("is still valid as a layer that takes clicks, with its click target and hover fill", () => {
                const clickable = withHover(withClickTarget(definition), "hover1");
                expect(clickable.layers.filter((layer) => layer.id === HOVER_LAYER_ID).length).toBe(1);
                expect(validateStyleMin(asStyle(clickable)).map((error) => error.message)).toEqual([]);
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

            it("labels only in a font the map has glyphs for", () => {
                for (const layer of definition.layers) {
                    if (layer.type !== "symbol" || layer.layout?.["text-field"] === undefined) {
                        continue;
                    }
                    // Named outright: MapLibre's default fonts are not among the app's glyph files.
                    const fonts = layer.layout["text-font"];
                    expect(Array.isArray(fonts) && fonts.length > 0, layer.id).toBe(true);
                    for (const font of fonts as string[]) {
                        expect(MAP_GLYPH_FONT_STACKS, layer.id).toContain(font);
                    }
                }
            });
        });
    }

    it("labels each parcel with its parcel number, close in only", () => {
        const label = getMapLayerStyle(MapLayerKey.Parcels, "parcel").layers.find((layer) => layer.type === "symbol");

        expect(label.minzoom).toBe(PARCEL_LABEL_MIN_ZOOM);
        const textFor = (properties: Record<string, unknown>) => evaluate((label.layout as Record<string, unknown>)["text-field"], properties);
        expect(textFor({ ParcelNumber: "123-456-78" })).toBe("123-456-78");
        // No number, no label: an empty text is not drawn.
        expect(textFor({})).toBe("");
    });

    it("asks for glyphs from the app's own assets, leaving MapLibre's placeholders as they are", () => {
        expect(mapGlyphsUrl("https://example.invalid/app/")).toBe("https://example.invalid/app/assets/glyphs/{fontstack}/{range}.pbf");
    });

    it("rejects a broken style, so a passing check above means something", () => {
        const definition = getMapLayerStyle(MapLayerKey.Parcels, "parcel");
        const style = asStyle(definition);
        (style.layers[0] as any).paint = { "fill-color": ["get"], "not-a-property": 1 };
        expect(validateStyleMin(style).length).toBeGreaterThan(0);
    });

    it("draws the delineation style's four rules: Centralized and Distributed, by status", () => {
        expect(DELINEATION_RULES.length).toBe(4);
        const combinations = new Set(DELINEATION_RULES.map((rule) => `${rule.delineationType}|${rule.delineationStatus}`));
        expect(combinations.size).toBe(4);
        expect(getMapLayerStyle(MapLayerKey.Delineations, "delineation").legend.map((row) => row.label)).toEqual(DELINEATION_RULES.map((rule) => rule.label));
    });

    it("leaves WQMP boundaries to the WQMPs layer: the delineation style neither draws nor lists them", () => {
        const style = getMapLayerStyle(MapLayerKey.Delineations, "delineation");
        expect(style.legend.some((row) => row.label.includes("WQMP"))).toBe(false);
        for (const layer of style.layers) {
            expect(JSON.stringify(layer.filter), layer.id).not.toContain('"WQMP"');
        }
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

    it("fills the shape under the pointer, and no other, in the style's own colour", () => {
        const outlined = getMapLayerStyle(MapLayerKey.RegionalSubbasins, "regionalSubbasin");
        const hoverable = withHover(withClickTarget(outlined), "hover7");
        const hover = hoverable.layers.find((layer) => layer.id === HOVER_LAYER_ID)!;
        const paint = hover.paint as Record<string, unknown>;

        // An outline-only style has no fill colour to deepen; its line's colour is used.
        const line = outlined.layers.find((layer) => layer.type === "line")!;
        expect(paint["fill-color"]).toEqual((line.paint as Record<string, unknown>)["line-color"]);
        expect(hover.minzoom).toBe(REGIONAL_SUBBASIN_MIN_ZOOM);

        const opacity = expression.createExpression(paint["fill-opacity"], "layers[0].paint.fill-opacity");
        if (opacity.result !== "success") {
            throw new Error(opacity.value.map((error) => error.message).join("; "));
        }
        const shape = { type: 3, properties: {} } as any;
        expect(opacity.value.evaluate({ zoom: 12 }, shape, {})).toBe(0);
        expect(opacity.value.evaluate({ zoom: 12 }, shape, { hover7: true })).toBe(HOVER_FILL_OPACITY);
        // Another component's highlight on the same source is not this one's.
        expect(opacity.value.evaluate({ zoom: 12 }, shape, { hover8: true })).toBe(0);
        // The style itself is not changed.
        expect(outlined.layers.some((layer) => layer.id === HOVER_LAYER_ID)).toBe(false);
    });

    it("puts the hover fill over a style's shapes and under its labels", () => {
        const parcels = getMapLayerStyle(MapLayerKey.Parcels, "parcel");
        const layers = withHover(parcels, "hover1").layers;
        const firstLabel = layers.findIndex((layer) => layer.type === "symbol");

        expect(firstLabel).toBeGreaterThan(0);
        expect(layers[firstLabel - 1].id).toBe(HOVER_LAYER_ID);

        // A hatched fill has no one colour; the outline's colour stands in.
        const hatched = getMapLayerStyle(MapLayerKey.OnlandVisualTrashAssessmentAreas, "ovtaScore");
        const hover = withHover(hatched, "hover1").layers.find((layer) => layer.id === HOVER_LAYER_ID)!;
        expect((hover.paint as Record<string, unknown>)["fill-color"]).toEqual(
            (hatched.layers.find((layer) => layer.type === "line")!.paint as Record<string, unknown>)["line-color"]
        );
    });

    it("fills a parcel under the pointer in a colour of its own, its fill being too pale to show", () => {
        const parcels = getMapLayerStyle(MapLayerKey.Parcels, "parcel");
        const hover = withHover(parcels, "hover1").layers.find((layer) => layer.id === HOVER_LAYER_ID)!;
        const ownFill = parcels.layers.find((layer) => layer.type === "fill")!;

        expect(parcels.hoverColor).toBeDefined();
        expect((hover.paint as Record<string, unknown>)["fill-color"]).toBe(parcels.hoverColor);
        expect(parcels.hoverColor).not.toBe((ownFill.paint as Record<string, unknown>)["fill-color"]);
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

    /** What a paint expression gives for a shape with these attributes. */
    function evaluate(paintValue: unknown, properties: Record<string, unknown>): unknown {
        // The second argument only names where the expression sits in a style, for error messages.
        const parsed = expression.createExpression(paintValue, "layers[0].paint.fill-color");
        if (parsed.result !== "success") {
            throw new Error(parsed.value.map((error) => error.message).join("; "));
        }
        return parsed.value.evaluate({ zoom: 12 }, { type: 3, properties } as any);
    }

    function fillColorOf(layerKey: MapLayerKey, styleVariant: string): unknown {
        const fill = getMapLayerStyle(layerKey, styleVariant).layers.find((layer) => layer.type === "fill");
        return (fill.paint as Record<string, unknown>)["fill-color"];
    }

    it("colours a trash generating unit by the first area rule that fits, score A over partial capture", () => {
        const color = fillColorOf(MapLayerKey.TrashGeneratingUnits, "areaBased");
        const unit = (isPriorityLandUse: number, trashCaptureStatus: string, assessmentScore: string) =>
            evaluate(color, { IsPriorityLandUse: isPriorityLandUse, TrashCaptureStatus: trashCaptureStatus, AssessmentScore: assessmentScore });

        expect(unit(1, "Full", "A")).toBe("#006400");
        expect(unit(1, "Partial", "A")).toBe("#5ce600");
        expect(unit(1, "Partial", "B")).toBe("#b3ffbb");
        expect(unit(1, "None", "NotProvided")).toBe("#e487ff");
        expect(unit(1, "NotProvided", "C")).toBe("#e487ff");
        expect(unit(0, "Full", "A")).toBe("#2171b5");
        expect(unit(0, "Partial", "NotProvided")).toBe("#d2b48c");
        // An alternative land use unit is not lifted by a score of A.
        expect(unit(0, "None", "A")).toBe("#d2d2d2");
        expect(TRASH_AREA_RULES.map((rule) => rule.label)).toContain("PLU: OVTA Score A");
    });

    it("puts every current loading rate in a class, with each boundary in the lower class", () => {
        const color = fillColorOf(MapLayerKey.TrashGeneratingUnits, "currentLoad");
        const rate = (value: number | string) => evaluate(color, { CurrentLoadingRate: value });
        const colors = CURRENT_LOAD_CLASSES.map((loadClass) => loadClass.color);

        expect(rate(0)).toBe(colors[0]);
        // The GeoServer style drew nothing between 0 and 0.1.
        expect(rate(0.05)).toBe(colors[1]);
        expect(rate(2.5)).toBe(colors[1]);
        expect(rate(2.6)).toBe(colors[2]);
        expect(rate(7.5)).toBe(colors[2]);
        expect(rate(30)).toBe(colors[3]);
        expect(rate(30.5)).toBe(colors[4]);
        // A rate that arrives as text is read as the number it is.
        expect(rate("7.5")).toBe(colors[2]);
    });

    it("classes a change in loading rate as the old style did, and fills its gaps", () => {
        const color = fillColorOf(MapLayerKey.TrashGeneratingUnits, "loadDelta");
        const delta = (value: number) => evaluate(color, { LoadingRateDelta: value });
        const colors = LOAD_DELTA_CLASSES.map((loadClass) => loadClass.color);

        expect(delta(-45)).toBe(colors[0]);
        // -30, -7.5 and -2.5 themselves sit in the smaller reduction, as in the GeoServer style.
        expect(delta(-30)).toBe(colors[1]);
        expect(delta(-7.5)).toBe(colors[2]);
        expect(delta(-2.5)).toBe(colors[3]);
        expect(delta(-0.5)).toBe(colors[3]);
        expect(delta(0)).toBe(colors[4]);
        // The GeoServer style's "0.1 to 2.5 addition" rule could never match.
        expect(delta(0.05)).toBe(colors[5]);
        expect(delta(2.5)).toBe(colors[5]);
        expect(delta(7.5)).toBe(colors[6]);
        expect(delta(30)).toBe(colors[7]);
        expect(delta(31)).toBe(colors[8]);
    });

    it("leaves a unit with no loading rate undrawn", () => {
        for (const styleVariant of ["currentLoad", "loadDelta"]) {
            for (const layer of getMapLayerStyle(MapLayerKey.TrashGeneratingUnits, styleVariant).layers) {
                expect(JSON.stringify(layer.filter), `${styleVariant} ${layer.id}`).toContain('"has"');
            }
        }
    });

    it("colours the OVTA areas by whichever of their three scores is asked for", () => {
        const scores = { Score: "A", BaselineScore: "C", ProgressScore: null };
        const lineColor = (styleVariant: string) =>
            evaluate((getMapLayerStyle(MapLayerKey.OnlandVisualTrashAssessmentAreas, styleVariant).layers.find((layer) => layer.type === "line").paint as any)["line-color"], scores);
        const colorOf = (score: string | null) => OVTA_SCORE_RULES.find((rule) => rule.score === score).color;

        expect(lineColor("ovtaScore")).toBe(colorOf("A"));
        expect(lineColor("ovtaBaselineScore")).toBe(colorOf("C"));
        expect(lineColor("ovtaProgressScore")).toBe(colorOf(null));
    });

    it("fills land use blocks by permit type and WQMPs by trash capture status", () => {
        const permitColor = fillColorOf(MapLayerKey.LandUseBlocks, "permitType");
        expect(evaluate(permitColor, { PermitTypeID: 1 })).toBe(PERMIT_TYPE_RULES[0].color);
        expect(evaluate(permitColor, { PermitTypeID: 6 })).toBe(PERMIT_TYPE_RULES[5].color);

        const captureColor = fillColorOf(MapLayerKey.WaterQualityManagementPlans, "wqmpTrashCaptureStatus");
        expect(evaluate(captureColor, { TrashCaptureStatusTypeID: 1 })).toBe(TRASH_CAPTURE_STATUS_RULES[0].color);
        expect(evaluate(captureColor, { TrashCaptureStatusTypeID: 4 })).toBe(TRASH_CAPTURE_STATUS_RULES[3].color);
    });

    it("has a verified-only delineation style, which neither draws nor lists provisional ones", () => {
        const verified = getMapLayerStyle(MapLayerKey.Delineations, "delineationVerified");
        expect(verified.legend.map((row) => row.label)).toEqual(["Centralized (Verified)", "Distributed (Verified)"]);
        for (const layer of verified.layers) {
            expect(JSON.stringify(layer.filter), layer.id).not.toContain("Provisional");
            expect(JSON.stringify(layer.paint), layer.id).not.toContain("Provisional");
        }
    });
});
