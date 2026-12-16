import type {
    CircleLayerSpecification,
    ExpressionSpecification,
    FillLayerSpecification,
    FilterSpecification,
    LayerSpecification,
    LineLayerSpecification,
    SymbolLayerSpecification,
} from "maplibre-gl";
import { MAP_FONT_BOLD_ITALIC } from "src/app/shared/components/map/map-glyphs";
import { hatchPatternID } from "src/app/shared/components/map/map-hatch-pattern";
import type { MapPinColor } from "src/app/shared/components/map/map-marker/map-marker.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

/**
 * How each served map layer is drawn, and the legend that goes with it.
 *
 * A style is a list of MapLibre style layers with no `source` or `source-layer`: the layer component adds
 * those when it knows which source the manifest gave it. The legend rows come from the same rule tables the
 * paint expressions are built from, so the legend can't drift from what is drawn.
 *
 * A text label must name its `text-font`, and only a font from map-glyphs.ts: the map has glyphs for those
 * and no others, and MapLibre draws nothing, without an error, for a font it can't fetch.
 */

/**
 * A fill, line, circle or symbol layer without its source. `id` is a suffix; the caller prefixes it to make
 * it unique on the map. A symbol layer may place an image (an arrowhead along a line, say) or a text label.
 */
export type MapLayerStyleLayer =
    | Omit<FillLayerSpecification, "source" | "source-layer">
    | Omit<LineLayerSpecification, "source" | "source-layer">
    | Omit<CircleLayerSpecification, "source" | "source-layer">
    | Omit<SymbolLayerSpecification, "source" | "source-layer">;

/**
 * One legend row. `fill` and `stroke` are CSS colors, with the layer's opacity already applied. `hatch` is
 * the color of a diagonal hatch, for a layer filled with one. `pin` is the color of a pin, for a layer of
 * pins colored by what they mark.
 */
export interface MapLayerLegendRow {
    label: string;
    fill?: string;
    stroke?: string;
    hatch?: string;
    pin?: MapPinColor;
}

export interface MapLayerStyleDefinition {
    /** Shown above the legend rows and beside the layer's on/off toggle. */
    title: string;
    layers: MapLayerStyleLayer[];
    legend: MapLayerLegendRow[];
    /**
     * The colour the shape under the pointer is filled in, for a style whose own colour is too pale to show
     * when it deepens. Without it `withHover` uses the style's own colour.
     */
    hoverColor?: string;
}

/** "#rrggbb" plus an opacity, as a CSS color for a legend swatch. */
export function withOpacity(hexColor: string, opacity: number): string {
    const red = parseInt(hexColor.slice(1, 3), 16);
    const green = parseInt(hexColor.slice(3, 5), 16);
    const blue = parseInt(hexColor.slice(5, 7), 16);
    return `rgba(${red}, ${green}, ${blue}, ${opacity})`;
}

/**
 * A plain outline with a translucent fill, for GeoJSON a page draws itself (`map-geojson-layer`): one
 * record's boundary, a highlight. Points and lines in the data are not drawn.
 */
export function outlineStyleLayers(color: string, outlineWidth: number, fillOpacity: number): MapLayerStyleLayer[] {
    const isPolygon = ["==", ["geometry-type"], "Polygon"] as unknown as FilterSpecification;
    return [
        { id: "fill", type: "fill", filter: isPolygon, paint: { "fill-color": color, "fill-opacity": fillOpacity } },
        { id: "line", type: "line", filter: isPolygon, paint: { "line-color": color, "line-width": outlineWidth } },
    ];
}

/** The yellow every map marks a chosen shape in: the record a page is about, or the row picked in a grid. */
export const HIGHLIGHT_COLOR = "#fcfc12";
export const HIGHLIGHT_FILL_OPACITY = 0.1;

/** A chosen shape: a yellow outline over a faint yellow fill, so what is underneath still shows. */
export function highlightStyleLayers(): MapLayerStyleLayer[] {
    return outlineStyleLayers(HIGHLIGHT_COLOR, 2, HIGHLIGHT_FILL_OPACITY);
}

/** The legend row that goes with `highlightStyleLayers`. */
export function highlightLegendRow(label: string): MapLayerLegendRow {
    return { label, fill: withOpacity(HIGHLIGHT_COLOR, HIGHLIGHT_FILL_OPACITY), stroke: HIGHLIGHT_COLOR };
}

// ---------------------------------------------------------------------------------------------------------
// parcel (from the GeoServer style parcel.sld): a faint grey fill and a grey outline.
// The fill is nearly invisible on purpose; it is what makes a parcel clickable anywhere inside it.
// Close in, each parcel carries its parcel number, in white with a grey halo as the SLD drew it.
// ---------------------------------------------------------------------------------------------------------

const PARCEL_FILL_COLOR = "#dddddd";
const PARCEL_FILL_OPACITY = 0.1;
const PARCEL_OUTLINE_COLOR = "#bbbbbb";
const PARCEL_OUTLINE_WIDTH = 1;
// The parcel under the pointer. The fill's own grey is too pale to show on the light basemaps, so it takes
// a dark one, which darkens the aerial photo as well.
const PARCEL_HOVER_COLOR = "#333333";

/**
 * The SLD labelled parcels below a scale of 1:10,000, which the old map reached at its zoom 16. MapLibre's
 * zoom for the same view is one lower.
 */
export const PARCEL_LABEL_MIN_ZOOM = 15;
const PARCEL_LABEL_COLOR = "#ffffff";
const PARCEL_LABEL_HALO_COLOR = "#777777";

const PARCEL_STYLE: MapLayerStyleDefinition = {
    title: "Parcels",
    layers: [
        { id: "fill", type: "fill", paint: { "fill-color": PARCEL_FILL_COLOR, "fill-opacity": PARCEL_FILL_OPACITY } },
        { id: "line", type: "line", paint: { "line-color": PARCEL_OUTLINE_COLOR, "line-width": PARCEL_OUTLINE_WIDTH } },
        // One label inside each parcel. Where two would overlap MapLibre draws one of them, so a block of
        // narrow lots fills in as the map is zoomed.
        {
            id: "label",
            type: "symbol",
            minzoom: PARCEL_LABEL_MIN_ZOOM,
            layout: {
                "text-field": ["to-string", ["get", "ParcelNumber"]],
                "text-font": [MAP_FONT_BOLD_ITALIC],
                "text-size": 11,
                "text-max-width": 8,
                "text-padding": 2,
            },
            paint: { "text-color": PARCEL_LABEL_COLOR, "text-halo-color": PARCEL_LABEL_HALO_COLOR, "text-halo-width": 1.5 },
        },
    ],
    legend: [{ label: "Parcel", fill: withOpacity(PARCEL_FILL_COLOR, PARCEL_FILL_OPACITY), stroke: PARCEL_OUTLINE_COLOR }],
    hoverColor: PARCEL_HOVER_COLOR,
};

// ---------------------------------------------------------------------------------------------------------
// delineation (from the GeoServer style delineation.sld): six rules, DelineationType x DelineationStatus.
// Same order as the SLD. A feature matching no rule is not drawn, as in GeoServer.
// ---------------------------------------------------------------------------------------------------------

interface DelineationRule {
    label: string;
    delineationType: string;
    delineationStatus: string;
    color: string;
}

export const DELINEATION_RULES: readonly DelineationRule[] = [
    { label: "Centralized (Verified)", delineationType: "Centralized", delineationStatus: "Verified", color: "#611570" },
    { label: "Distributed (Verified)", delineationType: "Distributed", delineationStatus: "Verified", color: "#0000ff" },
    { label: "Centralized (Provisional)", delineationType: "Centralized", delineationStatus: "Provisional", color: "#af25cb" },
    { label: "Distributed (Provisional)", delineationType: "Distributed", delineationStatus: "Provisional", color: "#8ac0ff" },
    // No rows for WQMP-boundary delineations: WQMP boundaries are drawn by their own WQMPs layer, as the old map did.
];

const DELINEATION_FILL_OPACITY = 0.4;
const DELINEATION_OUTLINE_WIDTH = 2;

function delineationRuleCondition(rule: DelineationRule): ExpressionSpecification {
    return ["all", ["==", ["get", "DelineationType"], rule.delineationType], ["==", ["get", "DelineationStatus"], rule.delineationStatus]];
}

/** A delineation style that draws the given rules, and lists the same rules in its legend. */
function delineationStyle(title: string, rules: readonly DelineationRule[]): MapLayerStyleDefinition {
    // `case` over the rules. The fallback is never drawn, because the layer filter keeps only features a rule matches.
    const color = ["case", ...rules.flatMap((rule) => [delineationRuleCondition(rule), rule.color]), "#000000"] as unknown as ExpressionSpecification;
    const filter = ["any", ...rules.map(delineationRuleCondition)] as unknown as FilterSpecification;
    return {
        title,
        layers: [
            { id: "fill", type: "fill", filter, paint: { "fill-color": color, "fill-opacity": DELINEATION_FILL_OPACITY } },
            { id: "line", type: "line", filter, paint: { "line-color": color, "line-width": DELINEATION_OUTLINE_WIDTH, "line-opacity": 1 } },
            // When zoomed out, the API sends a delineation too small to see as a single point instead of its outline.
            // Draw those as dots in the same colors, so the map still shows where delineations are.
            {
                id: "dot",
                type: "circle",
                filter: ["all", ["==", ["geometry-type"], "Point"], filter] as unknown as FilterSpecification,
                paint: { "circle-color": color, "circle-radius": 2, "circle-opacity": 0.8 },
            },
        ],
        legend: rules.map((rule) => ({ label: rule.label, fill: withOpacity(rule.color, DELINEATION_FILL_OPACITY), stroke: rule.color })),
    };
}

const DELINEATION_STYLE = delineationStyle("Delineations", DELINEATION_RULES);

/** Verified delineations only: what the Leaflet `delineations-layer` drew unless a page asked for provisional ones. */
const DELINEATION_VERIFIED_STYLE = delineationStyle(
    "Verified Delineations",
    DELINEATION_RULES.filter((rule) => rule.delineationStatus === "Verified")
);

/** Provisional delineations only, for a page that lists the two statuses as layers of their own. */
const DELINEATION_PROVISIONAL_STYLE = delineationStyle(
    "Provisional Delineations",
    DELINEATION_RULES.filter((rule) => rule.delineationStatus === "Provisional")
);

// ---------------------------------------------------------------------------------------------------------
// regional_subbasin (from regional_subbasin.sld): a dark outline, drawn only when zoomed in.
// The SLD stops drawing above a scale of 1:75,000, which is zoom 13 on the Leaflet maps and 12 here
// (a MapLibre zoom level shows what the Leaflet level one higher does).
// ---------------------------------------------------------------------------------------------------------

const REGIONAL_SUBBASIN_OUTLINE_COLOR = "#2e2b31";
const REGIONAL_SUBBASIN_OUTLINE_WIDTH = 2;
export const REGIONAL_SUBBASIN_MIN_ZOOM = 12;

const REGIONAL_SUBBASIN_STYLE: MapLayerStyleDefinition = {
    title: "Regional Subbasins",
    layers: [{ id: "line", type: "line", minzoom: REGIONAL_SUBBASIN_MIN_ZOOM, paint: { "line-color": REGIONAL_SUBBASIN_OUTLINE_COLOR, "line-width": REGIONAL_SUBBASIN_OUTLINE_WIDTH } }],
    legend: [{ label: "Regional Subbasin", stroke: REGIONAL_SUBBASIN_OUTLINE_COLOR }],
};

// ---------------------------------------------------------------------------------------------------------
// jurisdiction_orange (from jurisdiction_orange.sld): an orange outline, no fill.
// ---------------------------------------------------------------------------------------------------------

const JURISDICTION_OUTLINE_COLOR = "#ff6c2d";
const JURISDICTION_OUTLINE_WIDTH = 1;

const JURISDICTION_ORANGE_STYLE: MapLayerStyleDefinition = {
    title: "Jurisdictions",
    layers: [{ id: "line", type: "line", paint: { "line-color": JURISDICTION_OUTLINE_COLOR, "line-width": JURISDICTION_OUTLINE_WIDTH } }],
    legend: [{ label: "Jurisdiction", stroke: JURISDICTION_OUTLINE_COLOR }],
};

// ---------------------------------------------------------------------------------------------------------
// water_quality_management_plan (from water_quality_management_plan.sld): one pink rule for every plan.
// ---------------------------------------------------------------------------------------------------------

const WQMP_COLOR = "#de54b2";
const WQMP_FILL_OPACITY = 0.4;
const WQMP_OUTLINE_WIDTH = 2;
const IS_POINT = ["==", ["geometry-type"], "Point"] as unknown as FilterSpecification;
const IS_NOT_POINT = ["!=", ["geometry-type"], "Point"] as unknown as FilterSpecification;

const WQMP_STYLE: MapLayerStyleDefinition = {
    title: "WQMPs",
    layers: [
        { id: "fill", type: "fill", filter: IS_NOT_POINT, paint: { "fill-color": WQMP_COLOR, "fill-opacity": WQMP_FILL_OPACITY } },
        { id: "line", type: "line", filter: IS_NOT_POINT, paint: { "line-color": WQMP_COLOR, "line-width": WQMP_OUTLINE_WIDTH } },
        // When zoomed out, a plan too small to see arrives as a single point; it is drawn as a dot.
        { id: "dot", type: "circle", filter: IS_POINT, paint: { "circle-color": WQMP_COLOR, "circle-radius": 2, "circle-opacity": 0.8 } },
    ],
    legend: [{ label: "WQMP Boundary", fill: withOpacity(WQMP_COLOR, WQMP_FILL_OPACITY), stroke: WQMP_COLOR }],
};

// ---------------------------------------------------------------------------------------------------------
// load_generating_unit (from load_generating_unit.sld): a grey diagonal hatch with a grey outline, the
// same for every unit. The hatch lets the layers underneath show through.
// ---------------------------------------------------------------------------------------------------------

const LOAD_GENERATING_UNIT_COLOR = "#818181";

const LOAD_GENERATING_UNIT_STYLE: MapLayerStyleDefinition = {
    title: "Load Generating Units",
    layers: [
        { id: "fill", type: "fill", filter: IS_NOT_POINT, paint: { "fill-pattern": hatchPatternID(LOAD_GENERATING_UNIT_COLOR, 8, 1) } },
        { id: "line", type: "line", filter: IS_NOT_POINT, paint: { "line-color": LOAD_GENERATING_UNIT_COLOR, "line-width": 1 } },
        // When zoomed out, a unit too small to see arrives as a single point; it is drawn as a dot.
        { id: "dot", type: "circle", filter: IS_POINT, paint: { "circle-color": LOAD_GENERATING_UNIT_COLOR, "circle-radius": 2, "circle-opacity": 0.8 } },
    ],
    legend: [{ label: "Load Generating Unit", hatch: LOAD_GENERATING_UNIT_COLOR, stroke: LOAD_GENERATING_UNIT_COLOR }],
};

// ---------------------------------------------------------------------------------------------------------
// land_use_block (from land_use_block.sld): a fill for each priority land use type, with no outline.
// The colours are the SLD's defaults; nothing in the app ever overrode them. The seventh rule's default is
// used as written there, although the SLD looked it up under the sixth rule's name.
// ---------------------------------------------------------------------------------------------------------

interface LandUseBlockRule {
    priorityLandUseTypeID: number;
    label: string;
    color: string;
}

export const LAND_USE_BLOCK_RULES: readonly LandUseBlockRule[] = [
    { priorityLandUseTypeID: 1, label: "Commercial", color: "#c2fbfc" },
    { priorityLandUseTypeID: 2, label: "High Density Residential", color: "#c0d6fc" },
    { priorityLandUseTypeID: 3, label: "Industrial", color: "#b4fcb3" },
    { priorityLandUseTypeID: 4, label: "Mixed Urban", color: "#fcb6b9" },
    { priorityLandUseTypeID: 5, label: "Commercial-Retail", color: "#f2cafc" },
    { priorityLandUseTypeID: 6, label: "Public Transportation Stations", color: "#fcd6b6" },
    { priorityLandUseTypeID: 7, label: "ALU", color: "#ffffed" },
];

const LAND_USE_BLOCK_FILL_OPACITY = 0.7;

/** `match` on the block's type. A type with no rule is drawn clear, as GeoServer left it undrawn. */
const LAND_USE_BLOCK_COLOR = [
    "match",
    ["get", "PriorityLandUseTypeID"],
    ...LAND_USE_BLOCK_RULES.flatMap((rule) => [rule.priorityLandUseTypeID, rule.color]),
    "rgba(0, 0, 0, 0)",
] as unknown as ExpressionSpecification;

const LAND_USE_BLOCK_STYLE: MapLayerStyleDefinition = {
    title: "Land Use Blocks",
    layers: [
        { id: "fill", type: "fill", filter: IS_NOT_POINT, paint: { "fill-color": LAND_USE_BLOCK_COLOR, "fill-opacity": LAND_USE_BLOCK_FILL_OPACITY } },
        // When zoomed out and read from the database, a block too small to see arrives as a single point.
        { id: "dot", type: "circle", filter: IS_POINT, paint: { "circle-color": LAND_USE_BLOCK_COLOR, "circle-radius": 2, "circle-opacity": LAND_USE_BLOCK_FILL_OPACITY } },
    ],
    legend: LAND_USE_BLOCK_RULES.map((rule) => ({ label: rule.label, fill: withOpacity(rule.color, LAND_USE_BLOCK_FILL_OPACITY) })),
};

// ---------------------------------------------------------------------------------------------------------
// ovta_score (from ovta_score.sld): each OVTA area hatched and outlined in the colour of its score, which
// is that of its most recently completed assessment. An area never assessed is grey.
// ---------------------------------------------------------------------------------------------------------

interface OvtaScoreRule {
    /** The area's Score in the tiles; null is an area with no completed assessment. */
    score: string | null;
    label: string;
    color: string;
}

export const OVTA_SCORE_RULES: readonly OvtaScoreRule[] = [
    { score: "A", label: "A", color: "#00ff00" },
    { score: "B", label: "B", color: "#ebc400" },
    { score: "C", label: "C", color: "#ff7f7f" },
    { score: "D", label: "D", color: "#c500ff" },
    { score: null, label: "Not Assessed", color: "#808080" },
];

const OVTA_NOT_ASSESSED = OVTA_SCORE_RULES.find((rule) => rule.score === null)!;
const OVTA_SCORED_RULES = OVTA_SCORE_RULES.filter((rule) => rule.score !== null);

/** `match` on one of the area's scores, giving `valueFor(rule)`; anything else, and no score at all, is "Not Assessed". */
function byOvtaScore(scoreAttribute: string, valueFor: (rule: OvtaScoreRule) => string): ExpressionSpecification {
    return [
        "match",
        ["coalesce", ["get", scoreAttribute], ""],
        ...OVTA_SCORED_RULES.flatMap((rule) => [rule.score, valueFor(rule)]),
        valueFor(OVTA_NOT_ASSESSED),
    ] as unknown as ExpressionSpecification;
}

/**
 * The OVTA areas coloured by one of their three scores (ovta_score.sld, ovta_baseline_score.sld and
 * ovta_progress_score.sld are the same style reading a different attribute).
 */
function ovtaScoreStyle(scoreAttribute: string): MapLayerStyleDefinition {
    const color = byOvtaScore(scoreAttribute, (rule) => rule.color);
    return {
        title: "OVTA Areas",
        layers: [
            { id: "fill", type: "fill", filter: IS_NOT_POINT, paint: { "fill-pattern": byOvtaScore(scoreAttribute, (rule) => hatchPatternID(rule.color, 16, 3)) } },
            { id: "line", type: "line", filter: IS_NOT_POINT, paint: { "line-color": color, "line-width": 1 } },
            // When zoomed out, an area too small to see arrives as a single point; it is drawn as a dot.
            { id: "dot", type: "circle", filter: IS_POINT, paint: { "circle-color": color, "circle-radius": 2, "circle-opacity": 0.8 } },
        ],
        legend: OVTA_SCORE_RULES.map((rule) => ({ label: rule.label, hatch: rule.color, stroke: rule.color })),
    };
}

/** The score of the area's most recently completed assessment. */
const OVTA_SCORE_STYLE = ovtaScoreStyle("Score");
const OVTA_BASELINE_SCORE_STYLE = ovtaScoreStyle("BaselineScore");
const OVTA_PROGRESS_SCORE_STYLE = ovtaScoreStyle("ProgressScore");

/**
 * The areas as a plain blue wash with no outline, for the map where one is picked to reassess: there the
 * question is where the areas are, not how they scored.
 */
const OVTA_AREA_PLAIN_COLOR = "#0000ff";
const OVTA_AREA_PLAIN_FILL_OPACITY = 0.2;

const OVTA_AREA_PLAIN_STYLE: MapLayerStyleDefinition = {
    title: "Assessment Areas",
    layers: [
        { id: "fill", type: "fill", filter: IS_NOT_POINT, paint: { "fill-color": OVTA_AREA_PLAIN_COLOR, "fill-opacity": OVTA_AREA_PLAIN_FILL_OPACITY } },
        // When zoomed out, an area too small to see arrives as a single point; it is drawn as a dot.
        { id: "dot", type: "circle", filter: IS_POINT, paint: { "circle-color": OVTA_AREA_PLAIN_COLOR, "circle-radius": 2, "circle-opacity": 0.5 } },
    ],
    legend: [{ label: "Assessment Area", fill: withOpacity(OVTA_AREA_PLAIN_COLOR, OVTA_AREA_PLAIN_FILL_OPACITY) }],
};

// ---------------------------------------------------------------------------------------------------------
// permit_type (from permit_type.sld): the land use blocks filled by permit type, with no outline. The
// colours are the SLD's defaults; nothing in the app ever overrode them.
// ---------------------------------------------------------------------------------------------------------

interface PermitTypeRule {
    permitTypeID: number;
    label: string;
    color: string;
}

export const PERMIT_TYPE_RULES: readonly PermitTypeRule[] = [
    { permitTypeID: 1, label: "Phase I MS4", color: "#e69f00" },
    { permitTypeID: 2, label: "Phase II MS4", color: "#56b4e9" },
    { permitTypeID: 3, label: "IGP", color: "#009e73" },
    { permitTypeID: 4, label: "Individual Permit", color: "#f0e442" },
    { permitTypeID: 5, label: "CalTrans MS4", color: "#0072b2" },
    { permitTypeID: 6, label: "Other", color: "#cc79a7" },
];

const PERMIT_TYPE_FILL_OPACITY = 0.7;

/** `match` on the block's permit type. A type with no rule is drawn clear. */
const PERMIT_TYPE_COLOR = [
    "match",
    ["get", "PermitTypeID"],
    ...PERMIT_TYPE_RULES.flatMap((rule) => [rule.permitTypeID, rule.color]),
    "rgba(0, 0, 0, 0)",
] as unknown as ExpressionSpecification;

const PERMIT_TYPE_STYLE: MapLayerStyleDefinition = {
    title: "Permit Types",
    layers: [
        { id: "fill", type: "fill", filter: IS_NOT_POINT, paint: { "fill-color": PERMIT_TYPE_COLOR, "fill-opacity": PERMIT_TYPE_FILL_OPACITY } },
        { id: "dot", type: "circle", filter: IS_POINT, paint: { "circle-color": PERMIT_TYPE_COLOR, "circle-radius": 2, "circle-opacity": PERMIT_TYPE_FILL_OPACITY } },
    ],
    legend: PERMIT_TYPE_RULES.map((rule) => ({ label: rule.label, fill: withOpacity(rule.color, PERMIT_TYPE_FILL_OPACITY) })),
};

// ---------------------------------------------------------------------------------------------------------
// wqmp_trash_capture_status (from wqmp_trash_capture_status.sld): each plan filled in the colour of its
// trash capture status, with no outline. GeoServer read the colour from the row; the tiles carry the
// status id, and the colours here are the TrashCaptureStatusType lookup table's.
// ---------------------------------------------------------------------------------------------------------

interface TrashCaptureStatusRule {
    trashCaptureStatusTypeID: number;
    label: string;
    color: string;
}

export const TRASH_CAPTURE_STATUS_RULES: readonly TrashCaptureStatusRule[] = [
    { trashCaptureStatusTypeID: 1, label: "Full Trash Capture", color: "#e83521" },
    { trashCaptureStatusTypeID: 2, label: "Partial Trash Capture", color: "#5289ff" },
    { trashCaptureStatusTypeID: 3, label: "No Trash Capture", color: "#3d3d3e" },
    { trashCaptureStatusTypeID: 4, label: "None Provided", color: "#878688" },
];

const WQMP_TRASH_CAPTURE_FILL_OPACITY = 0.35;

const WQMP_TRASH_CAPTURE_COLOR = [
    "match",
    ["get", "TrashCaptureStatusTypeID"],
    ...TRASH_CAPTURE_STATUS_RULES.flatMap((rule) => [rule.trashCaptureStatusTypeID, rule.color]),
    "rgba(0, 0, 0, 0)",
] as unknown as ExpressionSpecification;

const WQMP_TRASH_CAPTURE_STATUS_STYLE: MapLayerStyleDefinition = {
    title: "WQMPs",
    layers: [
        { id: "fill", type: "fill", filter: IS_NOT_POINT, paint: { "fill-color": WQMP_TRASH_CAPTURE_COLOR, "fill-opacity": WQMP_TRASH_CAPTURE_FILL_OPACITY } },
        // When zoomed out, a plan too small to see arrives as a single point; it is drawn as a dot.
        { id: "dot", type: "circle", filter: IS_POINT, paint: { "circle-color": WQMP_TRASH_CAPTURE_COLOR, "circle-radius": 2, "circle-opacity": 0.8 } },
    ],
    legend: TRASH_CAPTURE_STATUS_RULES.map((rule) => ({ label: rule.label, fill: withOpacity(rule.color, WQMP_TRASH_CAPTURE_FILL_OPACITY) })),
};

// ---------------------------------------------------------------------------------------------------------
// tgu_style (from tgu_style.sld): the trash generating units of the Area-Based Results, filled by whether
// the unit is priority land use (PLU) or alternative land use (ALU), and how its trash is dealt with.
//
// The SLD's rules overlap: a PLU unit with partial capture in an area scored A matched two rules and was
// painted twice, the "score A" green on top. The rules here are in the order that reproduces what was on
// top, and each unit takes the first that matches.
// ---------------------------------------------------------------------------------------------------------

interface TrashAreaRule {
    label: string;
    color: string;
    opacity: number;
    /** The units the rule colours. Null is "every unit no earlier rule took". */
    condition: ExpressionSpecification | null;
}

const IS_PRIORITY_LAND_USE = ["==", ["to-number", ["get", "IsPriorityLandUse"], 0], 1] as unknown as ExpressionSpecification;
const trashCaptureIs = (status: string) => ["==", ["get", "TrashCaptureStatus"], status] as unknown as ExpressionSpecification;
const HAS_SCORE_A = ["==", ["get", "AssessmentScore"], "A"] as unknown as ExpressionSpecification;
const both = (first: ExpressionSpecification, second: ExpressionSpecification) => ["all", first, second] as unknown as ExpressionSpecification;

export const TRASH_AREA_RULES: readonly TrashAreaRule[] = [
    { label: "PLU: Full Trash Capture", color: "#006400", opacity: 0.8, condition: both(IS_PRIORITY_LAND_USE, trashCaptureIs("Full")) },
    { label: "PLU: OVTA Score A", color: "#5ce600", opacity: 0.7, condition: both(IS_PRIORITY_LAND_USE, HAS_SCORE_A) },
    { label: "PLU: Partial Capture", color: "#b3ffbb", opacity: 0.8, condition: both(IS_PRIORITY_LAND_USE, trashCaptureIs("Partial")) },
    { label: "PLU: Untreated", color: "#e487ff", opacity: 0.7, condition: IS_PRIORITY_LAND_USE },
    { label: "ALU: Full Trash Capture", color: "#2171b5", opacity: 0.7, condition: trashCaptureIs("Full") },
    { label: "ALU: Partial Capture", color: "#d2b48c", opacity: 0.7, condition: trashCaptureIs("Partial") },
    { label: "ALU: Untreated", color: "#d2d2d2", opacity: 0.7, condition: null },
];

/** `case` over the rules in order; the rule with no condition is the fallback. */
function byTrashAreaRule<T extends string | number>(valueFor: (rule: TrashAreaRule) => T): ExpressionSpecification {
    const conditional = TRASH_AREA_RULES.filter((rule) => rule.condition !== null);
    const fallback = TRASH_AREA_RULES.find((rule) => rule.condition === null)!;
    return ["case", ...conditional.flatMap((rule) => [rule.condition, valueFor(rule)]), valueFor(fallback)] as unknown as ExpressionSpecification;
}

const TRASH_AREA_COLOR = byTrashAreaRule((rule) => rule.color);
const TRASH_AREA_OPACITY = byTrashAreaRule((rule) => rule.opacity);

const TRASH_AREA_STYLE: MapLayerStyleDefinition = {
    title: "Area-Based Results",
    layers: [
        { id: "fill", type: "fill", filter: IS_NOT_POINT, paint: { "fill-color": TRASH_AREA_COLOR, "fill-opacity": TRASH_AREA_OPACITY } },
        // When zoomed out, a unit too small to see arrives as a single point; it is drawn as a dot.
        { id: "dot", type: "circle", filter: IS_POINT, paint: { "circle-color": TRASH_AREA_COLOR, "circle-radius": 2, "circle-opacity": TRASH_AREA_OPACITY } },
    ],
    legend: TRASH_AREA_RULES.map((rule) => ({ label: rule.label, fill: withOpacity(rule.color, rule.opacity) })),
};

// ---------------------------------------------------------------------------------------------------------
// current_load and delta_load (from the SLDs of those names): the trash generating units filled by a
// loading rate in gallons per acre per year, in classes. A unit with no rate is not drawn.
//
// Both SLDs left a gap just above zero: a rate between 0 and 0.1 matched no rule, and delta_load's
// "0.1 to 2.5" rule was written so that nothing could match it. Here every rate has a class.
// ---------------------------------------------------------------------------------------------------------

interface LoadClass {
    label: string;
    color: string;
    /** The class holds rates up to and including this; null is "everything above the class before". */
    upTo: number | null;
}

/** Classes in rising order, as a `step` on the attribute: each `upTo` is the last rate of its class. */
function byLoadClass(attribute: string, classes: readonly LoadClass[]): ExpressionSpecification {
    // `step` moves to the next output at "input >= stop", and a class ends at "rate <= upTo", so each stop
    // sits a hair above the class's last rate. Rates come in steps far coarser than that.
    const justAbove = (value: number) => value + 1e-9;
    const stops = classes.slice(0, -1).flatMap((loadClass, index) => [justAbove(loadClass.upTo!), classes[index + 1].color]);
    return ["step", ["to-number", ["get", attribute], 0], classes[0].color, ...stops] as unknown as ExpressionSpecification;
}

function loadStyle(title: string, attribute: string, classes: readonly LoadClass[]): MapLayerStyleDefinition {
    const color = byLoadClass(attribute, classes);
    const hasRate = ["has", attribute] as unknown as FilterSpecification;
    return {
        title,
        layers: [
            { id: "fill", type: "fill", filter: ["all", IS_NOT_POINT, hasRate] as unknown as FilterSpecification, paint: { "fill-color": color, "fill-opacity": 1 } },
            // When zoomed out, a unit too small to see arrives as a single point; it is drawn as a dot.
            { id: "dot", type: "circle", filter: ["all", IS_POINT, hasRate] as unknown as FilterSpecification, paint: { "circle-color": color, "circle-radius": 2 } },
        ],
        legend: classes.map((loadClass) => ({ label: loadClass.label, fill: loadClass.color })),
    };
}

export const CURRENT_LOAD_CLASSES: readonly LoadClass[] = [
    { label: "0", color: "#fee5d9", upTo: 0 },
    { label: "0.1 to 2.5", color: "#fcbba1", upTo: 2.5 },
    { label: "2.6 to 7.5", color: "#ef3b2c", upTo: 7.5 },
    { label: "7.6 to 30", color: "#cb181d", upTo: 30 },
    { label: "Greater than 30", color: "#99000d", upTo: null },
];

/** Reductions are below zero. The SLD put -30, -7.5 and -2.5 themselves in the class above each. */
export const LOAD_DELTA_CLASSES: readonly LoadClass[] = [
    { label: "More than 30 reduction", color: "#084594", upTo: -30 - 1e-6 },
    { label: "7.6 to 30 reduction", color: "#2171b5", upTo: -7.5 - 1e-6 },
    { label: "2.6 to 7.5 reduction", color: "#6baed6", upTo: -2.5 - 1e-6 },
    { label: "0.1 to 2.5 reduction", color: "#c6dbef", upTo: -1e-6 },
    { label: "0 (no change)", color: "#fee5d9", upTo: 0 },
    { label: "0.1 to 2.5 addition", color: "#fcbba1", upTo: 2.5 },
    { label: "2.6 to 7.5 addition", color: "#ef3b2c", upTo: 7.5 },
    { label: "7.6 to 30 addition", color: "#cb181d", upTo: 30 },
    { label: "Greater than 30 addition", color: "#99000d", upTo: null },
];

const CURRENT_LOAD_STYLE = loadStyle("Current Net Loading Rate (gal/ac/yr)", "CurrentLoadingRate", CURRENT_LOAD_CLASSES);
const LOAD_DELTA_STYLE = loadStyle("Net Change in Trash Loading Rate (gal/ac/yr)", "LoadingRateDelta", LOAD_DELTA_CLASSES);

// ---------------------------------------------------------------------------------------------------------
// OCTA prioritization (from the four GeoServer styles prioritization_metric_*.sld): the catchments coloured
// by one of four scores, each in eight classes on the same dark-purple-to-yellow ramp. A score exactly on a
// boundary takes the class above it, as it did where the SLD's "between" rules overlapped.
// ---------------------------------------------------------------------------------------------------------

export const PRIORITIZATION_COLORS: readonly string[] = ["#440154", "#453781", "#33638D", "#238A8D", "#29AF7F", "#73D055", "#DCE319", "#FDE725"];
const PRIORITIZATION_FILL_OPACITY = 0.75;
const PRIORITIZATION_OUTLINE_COLOR = "#E9E9E9";

/** `bounds` are the nine edges of the eight classes, lowest first. */
function prioritizationStyle(title: string, attribute: string, bounds: readonly number[]): MapLayerStyleDefinition {
    const stops = PRIORITIZATION_COLORS.slice(1).flatMap((color, index) => [bounds[index + 1], color]);
    const color = ["step", ["to-number", ["get", attribute], 0], PRIORITIZATION_COLORS[0], ...stops] as unknown as ExpressionSpecification;
    return {
        title,
        layers: [
            { id: "fill", type: "fill", paint: { "fill-color": color, "fill-opacity": PRIORITIZATION_FILL_OPACITY } },
            { id: "line", type: "line", paint: { "line-color": PRIORITIZATION_OUTLINE_COLOR, "line-width": 1 } },
        ],
        legend: PRIORITIZATION_COLORS.map((fill, index) => ({ label: `${bounds[index]} - ${bounds[index + 1]}`, fill: withOpacity(fill, PRIORITIZATION_FILL_OPACITY) })),
    };
}

const TRANSPORTATION_NEXUS_SCORE_STYLE = prioritizationStyle("Transportation Nexus Score", "TransportationNexusScore", [0, 1, 2, 3, 3.5, 4, 4.5, 4.75, 5]);
const LAND_USE_BASED_WATER_QUALITY_NEED_SCORE_STYLE = prioritizationStyle(
    "Land Use Based Water Quality Need Score",
    "LandUseBasedWaterQualityNeedScore",
    [0, 5, 10, 15, 19, 22, 25, 28, 30]
);
const RECEIVING_WATER_SCORE_STYLE = prioritizationStyle("Receiving Water Score", "ReceivingWaterScore", [0, 2, 4, 6, 7, 8, 9, 9.5, 10]);
const STRATEGICALLY_EFFECTIVE_AREA_SCORE_STYLE = prioritizationStyle("Strategically Effective Area Score", "StrategicallyEffectiveAreaScore", [0, 10, 20, 25, 30, 35, 38, 42, 45]);

// ---------------------------------------------------------------------------------------------------------
// parcels with a Water Quality Management Plan (from the first rule of the GeoServer style parcel_alt.sld):
// pink over a grey outline. Its second rule, a parcel with no plan, is the Parcels layer's own style, so a
// page that wants both draws both layers.
// ---------------------------------------------------------------------------------------------------------

const PARCEL_WITH_WQMP_FILL_COLOR = "#ff6ba9";
const PARCEL_WITH_WQMP_FILL_OPACITY = 0.7;
const PARCEL_WITH_WQMP_OUTLINE_COLOR = "#999999";

const PARCEL_WITH_WQMP_STYLE: MapLayerStyleDefinition = {
    title: "Parcels with a WQMP",
    layers: [
        { id: "fill", type: "fill", paint: { "fill-color": PARCEL_WITH_WQMP_FILL_COLOR, "fill-opacity": PARCEL_WITH_WQMP_FILL_OPACITY } },
        { id: "line", type: "line", paint: { "line-color": PARCEL_WITH_WQMP_OUTLINE_COLOR, "line-width": 1, "line-opacity": 0.85 } },
    ],
    legend: [{ label: "Parcel with a WQMP", fill: withOpacity(PARCEL_WITH_WQMP_FILL_COLOR, PARCEL_WITH_WQMP_FILL_OPACITY), stroke: PARCEL_WITH_WQMP_OUTLINE_COLOR }],
};

// ---------------------------------------------------------------------------------------------------------

/** Every style variant each layer can be drawn with. */
export const MAP_LAYER_STYLES = {
    [MapLayerKey.Parcels]: { parcel: PARCEL_STYLE },
    [MapLayerKey.Delineations]: { delineation: DELINEATION_STYLE, delineationVerified: DELINEATION_VERIFIED_STYLE, delineationProvisional: DELINEATION_PROVISIONAL_STYLE },
    [MapLayerKey.RegionalSubbasins]: { regionalSubbasin: REGIONAL_SUBBASIN_STYLE },
    [MapLayerKey.Jurisdictions]: { jurisdictionOrange: JURISDICTION_ORANGE_STYLE },
    [MapLayerKey.WaterQualityManagementPlans]: { wqmp: WQMP_STYLE, wqmpTrashCaptureStatus: WQMP_TRASH_CAPTURE_STATUS_STYLE },
    [MapLayerKey.LoadGeneratingUnits]: { loadGeneratingUnit: LOAD_GENERATING_UNIT_STYLE },
    [MapLayerKey.LandUseBlocks]: { landUseBlock: LAND_USE_BLOCK_STYLE, permitType: PERMIT_TYPE_STYLE },
    [MapLayerKey.OnlandVisualTrashAssessmentAreas]: {
        ovtaScore: OVTA_SCORE_STYLE,
        ovtaBaselineScore: OVTA_BASELINE_SCORE_STYLE,
        ovtaProgressScore: OVTA_PROGRESS_SCORE_STYLE,
        ovtaAreaPlain: OVTA_AREA_PLAIN_STYLE,
    },
    [MapLayerKey.TrashGeneratingUnits]: { areaBased: TRASH_AREA_STYLE, currentLoad: CURRENT_LOAD_STYLE, loadDelta: LOAD_DELTA_STYLE },
    [MapLayerKey.OCTAPrioritizations]: {
        transportationNexusScore: TRANSPORTATION_NEXUS_SCORE_STYLE,
        landUseBasedWaterQualityNeedScore: LAND_USE_BASED_WATER_QUALITY_NEED_SCORE_STYLE,
        receivingWaterScore: RECEIVING_WATER_SCORE_STYLE,
        strategicallyEffectiveAreaScore: STRATEGICALLY_EFFECTIVE_AREA_SCORE_STYLE,
    },
    [MapLayerKey.ParcelsWithWaterQualityManagementPlans]: { parcelWithWqmp: PARCEL_WITH_WQMP_STYLE },
} satisfies Record<MapLayerKey, Record<string, MapLayerStyleDefinition>>;

export function getMapLayerStyle(layerKey: MapLayerKey, styleVariant: string): MapLayerStyleDefinition | null {
    const variants: Record<string, MapLayerStyleDefinition> = MAP_LAYER_STYLES[layerKey] ?? {};
    return variants[styleVariant] ?? null;
}

export function listMapLayerStyles(): { layerKey: MapLayerKey; styleVariant: string; definition: MapLayerStyleDefinition }[] {
    return Object.entries(MAP_LAYER_STYLES).flatMap(([layerKey, variants]) =>
        Object.entries(variants as Record<string, MapLayerStyleDefinition>).map(([styleVariant, definition]) => ({ layerKey: layerKey as MapLayerKey, styleVariant, definition }))
    );
}

/** The style's own filter and the caller's, both applied. */
export function combineFilters(styleFilter: FilterSpecification | undefined, callerFilter: FilterSpecification | null | undefined): FilterSpecification | null {
    if (styleFilter && callerFilter) {
        return ["all", styleFilter, callerFilter] as unknown as FilterSpecification;
    }
    return styleFilter ?? callerFilter ?? null;
}

/**
 * Keeps the shapes whose `property` is one of `ids`: a layer's own records for some jurisdictions, say.
 * `undefined` keeps everything (the caller sees it all); an empty list keeps nothing.
 */
export function keepIDsFilter(property: string, ids: readonly number[] | undefined): FilterSpecification | null {
    return ids === undefined ? null : (["in", ["get", property], ["literal", [...ids]]] as unknown as FilterSpecification);
}

/** The id suffix of the unseen fill `withClickTarget` adds. */
export const CLICK_TARGET_LAYER_ID = "click-target";

/**
 * The style with an unseen fill under it, where it has no fill of its own, so that a click anywhere inside
 * a shape lands on the shape. A style that only outlines (a jurisdiction, a regional subbasin) otherwise
 * takes clicks on its lines alone. The fill keeps to the zooms the style draws at: what can't be seen
 * can't be clicked.
 */
export function withClickTarget(definition: MapLayerStyleDefinition): MapLayerStyleDefinition {
    if (definition.layers.some((layer) => layer.type === "fill")) {
        return definition;
    }
    const lowestZoom = Math.min(...definition.layers.map((layer) => layer.minzoom ?? 0));
    const clickTarget: MapLayerStyleLayer = {
        id: CLICK_TARGET_LAYER_ID,
        type: "fill",
        filter: ["==", ["geometry-type"], "Polygon"] as unknown as FilterSpecification,
        paint: { "fill-color": "#000000", "fill-opacity": 0 },
        ...(lowestZoom > 0 ? { minzoom: lowestZoom } : {}),
    };
    // Underneath the style's own layers.
    return { ...definition, layers: [clickTarget, ...definition.layers] };
}

/** The id suffix of the fill `withHover` adds, and how strongly it fills the shape under the pointer. */
export const HOVER_LAYER_ID = "hover";
export const HOVER_FILL_OPACITY = 0.3;

/**
 * The style with one more fill that shows only on the shape the pointer is over, so a shape that takes
 * clicks answers the pointer before it is clicked. It is filled in the style's own colour (its fill's, or
 * for a style that only outlines, its line's), which reads as the shape's colour deepening. A style too
 * pale for that to show names a colour of its own (`hoverColor`).
 *
 * Which shape is under the pointer is feature state under `stateKey`, which the layer component sets. A
 * change of state repaints the shape and nothing else; a filter would rebuild every tile on screen at each
 * move of the pointer. Feature state needs the source to give its features ids (`promoteId`).
 */
export function withHover(definition: MapLayerStyleDefinition, stateKey: string): MapLayerStyleDefinition {
    const paintOf = (layer: MapLayerStyleLayer): Record<string, unknown> => (layer.paint ?? {}) as Record<string, unknown>;
    const fill = definition.layers.find(
        (layer) => layer.type === "fill" && layer.id !== CLICK_TARGET_LAYER_ID && paintOf(layer)["fill-color"] != null && paintOf(layer)["fill-pattern"] == null
    );
    const line = definition.layers.find((layer) => layer.type === "line" && paintOf(layer)["line-color"] != null);
    const ownColor = (fill ? paintOf(fill)["fill-color"] : line ? paintOf(line)["line-color"] : "#000000") as NonNullable<FillLayerSpecification["paint"]>["fill-color"];
    const color = definition.hoverColor ?? ownColor;
    const lowestZoom = Math.min(...definition.layers.map((layer) => layer.minzoom ?? 0));
    const hover: MapLayerStyleLayer = {
        id: HOVER_LAYER_ID,
        type: "fill",
        filter: ["==", ["geometry-type"], "Polygon"] as unknown as FilterSpecification,
        paint: {
            "fill-color": color,
            "fill-opacity": ["case", ["boolean", ["feature-state", stateKey], false], HOVER_FILL_OPACITY, 0] as unknown as ExpressionSpecification,
        },
        ...(lowestZoom > 0 ? { minzoom: lowestZoom } : {}),
    };
    // Over the shapes and their outlines, under any labels and arrowheads.
    const firstSymbol = definition.layers.findIndex((layer) => layer.type === "symbol");
    const at = firstSymbol < 0 ? definition.layers.length : firstSymbol;
    return { ...definition, layers: [...definition.layers.slice(0, at), hover, ...definition.layers.slice(at)] };
}

/** Complete MapLibre layers for a style: ids prefixed, and the source and source layer filled in. */
export function toLayerSpecifications(
    definition: MapLayerStyleDefinition,
    idPrefix: string,
    sourceID: string,
    sourceLayer: string,
    callerFilter: FilterSpecification | null = null
): LayerSpecification[] {
    return definition.layers.map((layer) => {
        const specification = { ...layer, "id": `${idPrefix}-${layer.id}`, "source": sourceID, "source-layer": sourceLayer } as
            | FillLayerSpecification
            | LineLayerSpecification
            | CircleLayerSpecification
            | SymbolLayerSpecification;
        const filter = combineFilters(layer.filter, callerFilter);
        if (filter) {
            specification.filter = filter;
        } else {
            delete specification.filter;
        }
        return specification;
    });
}

/**
 * Keeps the delineations whose BMP type is analyzed in the modeling module: pass it as a Delineations
 * layer's `filter` on the maps that are about modeling.
 */
export const MODELED_DELINEATIONS_FILTER = ["any", ["==", ["get", "IsAnalyzedInModelingModule"], true], ["==", ["get", "IsAnalyzedInModelingModule"], 1]] as unknown as FilterSpecification;
