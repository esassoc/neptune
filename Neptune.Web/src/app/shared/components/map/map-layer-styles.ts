import type {
    CircleLayerSpecification,
    ExpressionSpecification,
    FillLayerSpecification,
    FilterSpecification,
    LayerSpecification,
    LineLayerSpecification,
    SymbolLayerSpecification,
} from "maplibre-gl";
import { hatchPatternID } from "src/app/shared/components/map/map-hatch-pattern";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

/**
 * How each served map layer is drawn, and the legend that goes with it.
 *
 * A style is a list of MapLibre style layers with no `source` or `source-layer`: the layer component adds
 * those when it knows which source the manifest gave it. The legend rows come from the same rule tables the
 * paint expressions are built from, so the legend can't drift from what is drawn.
 *
 * The map draws no text yet: its style sets no `glyphs`, so no layer defined here may have a text label.
 */

/**
 * A fill, line, circle or symbol layer without its source. `id` is a suffix; the caller prefixes it to make
 * it unique on the map. A symbol layer may place an image (an arrowhead along a line, say) but not text.
 */
export type MapLayerStyleLayer =
    | Omit<FillLayerSpecification, "source" | "source-layer">
    | Omit<LineLayerSpecification, "source" | "source-layer">
    | Omit<CircleLayerSpecification, "source" | "source-layer">
    | Omit<SymbolLayerSpecification, "source" | "source-layer">;

/**
 * One legend row. `fill` and `stroke` are CSS colors, with the layer's opacity already applied. `hatch` is
 * the color of a diagonal hatch, for a layer filled with one.
 */
export interface MapLayerLegendRow {
    label: string;
    fill?: string;
    stroke?: string;
    hatch?: string;
}

export interface MapLayerStyleDefinition {
    /** Shown above the legend rows and beside the layer's on/off toggle. */
    title: string;
    layers: MapLayerStyleLayer[];
    legend: MapLayerLegendRow[];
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
// The SLD's parcel-number labels are left out until glyphs are served.
// ---------------------------------------------------------------------------------------------------------

const PARCEL_FILL_COLOR = "#dddddd";
const PARCEL_FILL_OPACITY = 0.1;
const PARCEL_OUTLINE_COLOR = "#bbbbbb";
const PARCEL_OUTLINE_WIDTH = 1;

const PARCEL_STYLE: MapLayerStyleDefinition = {
    title: "Parcels",
    layers: [
        { id: "fill", type: "fill", paint: { "fill-color": PARCEL_FILL_COLOR, "fill-opacity": PARCEL_FILL_OPACITY } },
        { id: "line", type: "line", paint: { "line-color": PARCEL_OUTLINE_COLOR, "line-width": PARCEL_OUTLINE_WIDTH } },
    ],
    legend: [{ label: "Parcel", fill: withOpacity(PARCEL_FILL_COLOR, PARCEL_FILL_OPACITY), stroke: PARCEL_OUTLINE_COLOR }],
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
    { label: "WQMP Boundary (Verified)", delineationType: "WQMP", delineationStatus: "Verified", color: "#de54b2" },
    { label: "Centralized (Provisional)", delineationType: "Centralized", delineationStatus: "Provisional", color: "#af25cb" },
    { label: "Distributed (Provisional)", delineationType: "Distributed", delineationStatus: "Provisional", color: "#8ac0ff" },
    { label: "WQMP Boundary (Provisional)", delineationType: "WQMP", delineationStatus: "Provisional", color: "#eda1d5" },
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

/** `match` on the area's score, giving `valueFor(rule)`; anything else, and no score at all, is "Not Assessed". */
function byOvtaScore(valueFor: (rule: OvtaScoreRule) => string): ExpressionSpecification {
    return [
        "match",
        ["coalesce", ["get", "Score"], ""],
        ...OVTA_SCORED_RULES.flatMap((rule) => [rule.score, valueFor(rule)]),
        valueFor(OVTA_NOT_ASSESSED),
    ] as unknown as ExpressionSpecification;
}

const OVTA_SCORE_COLOR = byOvtaScore((rule) => rule.color);

const OVTA_SCORE_STYLE: MapLayerStyleDefinition = {
    title: "OVTA Areas",
    layers: [
        { id: "fill", type: "fill", filter: IS_NOT_POINT, paint: { "fill-pattern": byOvtaScore((rule) => hatchPatternID(rule.color, 16, 3)) } },
        { id: "line", type: "line", filter: IS_NOT_POINT, paint: { "line-color": OVTA_SCORE_COLOR, "line-width": 1 } },
        // When zoomed out, an area too small to see arrives as a single point; it is drawn as a dot.
        { id: "dot", type: "circle", filter: IS_POINT, paint: { "circle-color": OVTA_SCORE_COLOR, "circle-radius": 2, "circle-opacity": 0.8 } },
    ],
    legend: OVTA_SCORE_RULES.map((rule) => ({ label: rule.label, hatch: rule.color, stroke: rule.color })),
};

// ---------------------------------------------------------------------------------------------------------

/** Every style variant each layer can be drawn with. */
export const MAP_LAYER_STYLES = {
    [MapLayerKey.Parcels]: { parcel: PARCEL_STYLE },
    [MapLayerKey.Delineations]: { delineation: DELINEATION_STYLE, delineationVerified: DELINEATION_VERIFIED_STYLE },
    [MapLayerKey.RegionalSubbasins]: { regionalSubbasin: REGIONAL_SUBBASIN_STYLE },
    [MapLayerKey.Jurisdictions]: { jurisdictionOrange: JURISDICTION_ORANGE_STYLE },
    [MapLayerKey.WaterQualityManagementPlans]: { wqmp: WQMP_STYLE },
    [MapLayerKey.LoadGeneratingUnits]: { loadGeneratingUnit: LOAD_GENERATING_UNIT_STYLE },
    [MapLayerKey.LandUseBlocks]: { landUseBlock: LAND_USE_BLOCK_STYLE },
    [MapLayerKey.OnlandVisualTrashAssessmentAreas]: { ovtaScore: OVTA_SCORE_STYLE },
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
            | CircleLayerSpecification;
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
