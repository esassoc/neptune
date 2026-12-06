// The colour of an OVTA area by its score, for the tables and legends beside the maps. The same colours as
// the map's own OVTA score styles (shared/components/map/map-layer-styles.ts), which came from the
// GeoServer style ovta_score.sld. "null" covers a score that came back null.
export const OVTA_AREA_STYLE_BY_SCORE: { [score: string]: { color: string } } = {
    A: { color: "#00FF00" },
    B: { color: "#ebc400" },
    C: { color: "#FF7F7F" },
    D: { color: "#c500ff" },
    "Not Assessed": { color: "#808080" },
    null: { color: "#808080" },
};
