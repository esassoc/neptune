import type { ExpressionSpecification, FilterSpecification } from "maplibre-gl";
import { arrowImageID } from "src/app/shared/components/map/map-arrow-image";
import { MapLayerStyleLayer } from "src/app/shared/components/map/map-layer-styles";

/**
 * How a drainage-area trace is drawn. The API answers a trace with the Regional Subbasins upstream and
 * downstream of a point, each with a `Depth` (how many steps from the point: zero or more upstream,
 * negative downstream), and the line each one drains along.
 */

export const TRACE_UPSTREAM_COLOR = "#5600ff";
export const TRACE_DOWNSTREAM_COLOR = "#ff4345";
export const TRACE_AREA_FILL_OPACITY = 0.4;
export const TRACE_FLOW_COLOR = "#0099ab";
const TRACE_ARROW_FILL_COLOR = "#ffffff";
const TRACE_ARROW_SIZE = 10;
/** An arrowhead every this many pixels along a flow line. */
const TRACE_ARROW_SPACING = 100;

const IS_AREA = ["match", ["geometry-type"], ["Polygon", "MultiPolygon"], true, false] as unknown as FilterSpecification;
const IS_FLOW_LINE = ["match", ["geometry-type"], ["LineString", "MultiLineString"], true, false] as unknown as FilterSpecification;

const AREA_COLOR = ["case", [">=", ["to-number", ["get", "Depth"], 0], 0], TRACE_UPSTREAM_COLOR, TRACE_DOWNSTREAM_COLOR] as unknown as ExpressionSpecification;

/** A flow line thins with distance from the point: 3 pixels beside it, down to half a pixel 25 steps away and beyond. */
export function traceFlowLineWidth(depth: number): number {
    const steps = Math.abs(depth) * 0.1;
    return steps > 2.5 ? 0.5 : 3 - steps;
}

const STEPS = ["*", ["abs", ["to-number", ["get", "Depth"], 0]], 0.1];
const FLOW_LINE_WIDTH = ["case", [">", STEPS, 2.5], 0.5, ["-", 3, STEPS]] as unknown as ExpressionSpecification;

/** Bottom first: the areas, then the flow lines over them, then the arrowheads along the lines. */
export const DRAINAGE_TRACE_STYLE_LAYERS: MapLayerStyleLayer[] = [
    { id: "area-fill", type: "fill", filter: IS_AREA, paint: { "fill-color": AREA_COLOR, "fill-opacity": TRACE_AREA_FILL_OPACITY } },
    { id: "area-line", type: "line", filter: IS_AREA, paint: { "line-color": AREA_COLOR, "line-width": 1 } },
    { id: "flow-line", type: "line", filter: IS_FLOW_LINE, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": TRACE_FLOW_COLOR, "line-width": FLOW_LINE_WIDTH } },
    {
        id: "flow-arrow",
        type: "symbol",
        filter: IS_FLOW_LINE,
        layout: {
            "symbol-placement": "line",
            "symbol-spacing": TRACE_ARROW_SPACING,
            "icon-image": arrowImageID(TRACE_FLOW_COLOR, TRACE_ARROW_FILL_COLOR, TRACE_ARROW_SIZE),
            // Arrowheads on neighbouring lines may overlap; hiding some would leave a line with no direction.
            "icon-allow-overlap": true,
            "icon-ignore-placement": true,
        },
    },
];
