/**
 * Small rules the OVTA workflow maps share, kept apart from the page components so they can be tested
 * without a map.
 */

/** An observation as far as a map is concerned: its id and where it is. */
export interface ObservationPosition {
    OnlandVisualTrashAssessmentObservationID?: number | null;
    Latitude?: number | null;
    Longitude?: number | null;
}

/**
 * Whether a land use block belongs to a jurisdiction, from the block's attributes as the map layer gives
 * them. An assessment area is built from its own jurisdiction's blocks only, so a click on a neighbour's
 * block is turned away.
 */
export function landUseBlockIsInJurisdiction(properties: Record<string, unknown> | null | undefined, stormwaterJurisdictionID: number | null | undefined): boolean {
    if (stormwaterJurisdictionID == null) {
        return false;
    }
    const raw = properties?.["StormwaterJurisdictionID"];
    return raw != null && raw !== "" && Number(raw) === stormwaterJurisdictionID;
}

/**
 * The observations without one of them: the pins a map draws while that one is being moved, when it has a
 * pin of its own that can be dragged.
 */
export function observationsExcept<T extends ObservationPosition>(observations: readonly T[], observationID: number | null | undefined): T[] {
    return observationID == null ? [...observations] : observations.filter((observation) => observation.OnlandVisualTrashAssessmentObservationID !== observationID);
}

/** The observation with this id, or null. */
export function findObservation<T extends ObservationPosition>(observations: readonly T[], observationID: number | null | undefined): T | null {
    return observationID == null ? null : (observations.find((observation) => observation.OnlandVisualTrashAssessmentObservationID === observationID) ?? null);
}

/**
 * A set of ids with one toggled: taken out if it was there, added at the end if not. A new array either
 * way, so a signal holding the old one sees a change.
 */
export function toggledID(ids: readonly number[], id: number): number[] {
    return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}
