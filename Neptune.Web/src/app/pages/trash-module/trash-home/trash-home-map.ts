import { MapLayerLegendRow } from "src/app/shared/components/map/map-layer-styles";
import { MapPinColor } from "src/app/shared/components/map/map-marker/map-marker.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

/** What the trash map is viewing: the choices of the "Viewing" dropdown, in its order. */
export const TRASH_RESULT_TYPES = [
    "Area-Based Results",
    "Current Net Loading Rate With Controls",
    "Net Change In Trash Loading Rate With Controls",
    "OVTA-Based Results",
    "No Metric, Map Overlay",
] as const;
export type TrashResultType = (typeof TRASH_RESULT_TYPES)[number];

/** Which score of an OVTA area the map colours it by. */
export type OvtaAreaScoreType = "MostRecent" | "Baseline" | "Progress";

const OVTA_STYLE_BY_SCORE_TYPE: Record<OvtaAreaScoreType, string> = {
    MostRecent: "ovtaScore",
    Baseline: "ovtaBaselineScore",
    Progress: "ovtaProgressScore",
};

/** The served layer and style that draws a result type. */
export interface TrashResultLayer {
    layerKey: MapLayerKey;
    styleVariant: string;
}

/**
 * The layer the map draws for what is being viewed: the trash generating units coloured one of three
 * ways, or the OVTA areas coloured by one of their scores. Null for "No Metric, Map Overlay", which shows
 * only the reference layers.
 */
export function trashResultLayer(resultType: string, ovtaScoreType: OvtaAreaScoreType): TrashResultLayer | null {
    switch (resultType as TrashResultType) {
        case "Area-Based Results":
            return { layerKey: MapLayerKey.TrashGeneratingUnits, styleVariant: "areaBased" };
        case "Current Net Loading Rate With Controls":
            return { layerKey: MapLayerKey.TrashGeneratingUnits, styleVariant: "currentLoad" };
        case "Net Change In Trash Loading Rate With Controls":
            return { layerKey: MapLayerKey.TrashGeneratingUnits, styleVariant: "loadDelta" };
        case "OVTA-Based Results":
            return { layerKey: MapLayerKey.OnlandVisualTrashAssessmentAreas, styleVariant: OVTA_STYLE_BY_SCORE_TYPE[ovtaScoreType] ?? OVTA_STYLE_BY_SCORE_TYPE.MostRecent };
        default:
            return null;
    }
}

function textOf(value: unknown): string {
    return value === null || value === undefined ? "" : String(value);
}

function numberOf(value: unknown, whenMissing: number): number {
    const number = Number(value);
    return value === null || value === undefined || value === "" || !Number.isFinite(number) ? whenMissing : number;
}

/**
 * Of the trash generating units under a click, the one whose details the page shows. Units can overlap;
 * the one chosen is the one with the most trash capture, then the best assessment score, then priority
 * land use ahead of alternative land use. Null when the click landed on none.
 */
export function pickTrashGeneratingUnit(features: readonly GeoJSON.Feature[] | null | undefined): GeoJSON.Feature | null {
    if (!features?.length) {
        return null;
    }
    return [...features].sort((first, second) => {
        const a = first.properties ?? {};
        const b = second.properties ?? {};
        // Sort order 1 is full capture; a unit with none sorts last.
        const byCapture = numberOf(a["TrashCaptureStatusSortOrder"], Number.MAX_SAFE_INTEGER) - numberOf(b["TrashCaptureStatusSortOrder"], Number.MAX_SAFE_INTEGER);
        if (byCapture !== 0) {
            return byCapture;
        }
        // "A" is the best score, and "NotProvided" sorts after every letter.
        const byScore = textOf(a["AssessmentScore"]).localeCompare(textOf(b["AssessmentScore"]));
        if (byScore !== 0) {
            return byScore;
        }
        return numberOf(b["IsPriorityLandUse"], 0) - numberOf(a["IsPriorityLandUse"], 0);
    })[0];
}

/**
 * The features of one jurisdiction, by their StormwaterJurisdictionID. None while no jurisdiction is
 * selected: what the page shows belongs to the selected one.
 */
export function inJurisdiction(features: readonly GeoJSON.Feature[] | null | undefined, stormwaterJurisdictionID: number | null): GeoJSON.Feature[] {
    if (!features?.length || stormwaterJurisdictionID === null) {
        return [];
    }
    return features.filter((feature) => Number(feature.properties?.["StormwaterJurisdictionID"]) === stormwaterJurisdictionID);
}

/** The legend for the BMP pins on the trash map, one row per pin colour that `treatmentBMPPinColor` gives. */
export const TREATMENT_BMP_TRASH_CAPTURE_LEGEND: MapLayerLegendRow[] = [
    { label: "Full Trash Capture", pin: "red" },
    { label: "Partial Trash Capture", pin: "blue" },
    { label: "No Trash Capture", pin: "black" },
    { label: "None Provided", pin: "gray" },
];

/** The colour of a BMP pin on the trash map, from its trash capture status (the ids of TrashCaptureStatusType). */
export function treatmentBMPPinColor(properties: Record<string, unknown>): MapPinColor {
    switch (Number(properties["TrashCaptureStatusTypeID"])) {
        case 1:
            return "red";
        case 2:
            return "blue";
        case 3:
            return "black";
        case 4:
            return "gray";
        default:
            return "orange";
    }
}
