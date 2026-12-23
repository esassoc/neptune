import { StyleSpecification, validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { describe, expect, it } from "vitest";

import { parseArrowImageID } from "src/app/shared/components/map/map-arrow-image";
import { DRAINAGE_TRACE_STYLE_LAYERS, traceFlowLineWidth, TRACE_DOWNSTREAM_COLOR, TRACE_UPSTREAM_COLOR } from "src/app/shared/components/map/map-drainage-trace-style";

describe("drainage trace style", () => {
    it("is a valid MapLibre style on a GeoJSON source, as the trace component adds it", () => {
        const style: StyleSpecification = {
            version: 8,
            sources: { trace: { type: "geojson", data: { type: "FeatureCollection", features: [] } } },
            layers: DRAINAGE_TRACE_STYLE_LAYERS.map((layer) => ({ ...layer, source: "trace" })) as StyleSpecification["layers"],
        };

        expect(validateStyleMin(style).map((error) => error.message)).toEqual([]);
    });

    it("draws the areas first, the flow lines over them, and the arrowheads on top", () => {
        expect(DRAINAGE_TRACE_STYLE_LAYERS.map((layer) => layer.id)).toEqual(["area-fill", "area-line", "flow-line", "flow-arrow"]);
    });

    it("colours an area by which side of the point it is on", () => {
        const fill = JSON.stringify(DRAINAGE_TRACE_STYLE_LAYERS[0].paint);

        // Depth zero is the subbasin the point is in; it counts as upstream.
        expect(fill).toContain(`[">=",["to-number",["get","Depth"],0],0],"${TRACE_UPSTREAM_COLOR}","${TRACE_DOWNSTREAM_COLOR}"`);
    });

    it("thins a flow line with distance from the point, the same either side of it", () => {
        expect(traceFlowLineWidth(0)).toBe(3);
        expect(traceFlowLineWidth(10)).toBe(2);
        expect(traceFlowLineWidth(-10)).toBe(2);
        expect(traceFlowLineWidth(25)).toBe(0.5);
        expect(traceFlowLineWidth(26)).toBe(0.5);
        expect(traceFlowLineWidth(-400)).toBe(0.5);
    });

    it("asks for an arrowhead the map host knows how to draw, and no text", () => {
        const arrow = DRAINAGE_TRACE_STYLE_LAYERS.find((layer) => layer.type === "symbol")!;
        const layout = arrow.layout as Record<string, unknown>;

        expect(parseArrowImageID(String(layout["icon-image"]))).not.toBe(null);
        expect(layout["symbol-placement"]).toBe("line");
        // The map's style has no fonts, so a text label would fail to draw.
        expect(layout["text-field"]).toBe(undefined);
    });
});
