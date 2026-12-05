import { OnlandVisualTrashAssessmentObservationWithPhotoDto } from "src/app/shared/generated/model/onland-visual-trash-assessment-observation-with-photo-dto";

/** The property of a pin that holds its observation's id. */
export const OBSERVATION_ID_PROPERTY = "OnlandVisualTrashAssessmentObservationID";

/**
 * Whether the observation was recorded with a position. One recorded without is stored at latitude 0,
 * longitude 0, which is no place an assessment happens, so that pair counts as no position too.
 */
export function isLocatedObservation(observation: OnlandVisualTrashAssessmentObservationWithPhotoDto): boolean {
    return Number.isFinite(observation.Latitude) && Number.isFinite(observation.Longitude) && !(observation.Latitude === 0 && observation.Longitude === 0);
}

/** The observations that have a position, as points for the map, each carrying its id. */
export function observationPins(observations: readonly OnlandVisualTrashAssessmentObservationWithPhotoDto[] | null | undefined): GeoJSON.FeatureCollection<GeoJSON.Point> {
    return {
        type: "FeatureCollection",
        features: (observations ?? []).filter(isLocatedObservation).map((observation) => ({
            type: "Feature",
            geometry: { type: "Point", coordinates: [observation.Longitude!, observation.Latitude!] },
            properties: { [OBSERVATION_ID_PROPERTY]: observation.OnlandVisualTrashAssessmentObservationID },
        })),
    };
}

/** What a screen reader calls an observation's pin: its place in the list, and the start of its note. */
export function observationPinLabel(observations: readonly OnlandVisualTrashAssessmentObservationWithPhotoDto[], observationID: unknown): string {
    const index = observations.findIndex((observation) => observation.OnlandVisualTrashAssessmentObservationID == observationID);
    if (index < 0) {
        return "Observation";
    }
    const note = (observations[index].Note ?? "").trim();
    const shortNote = note.length > 60 ? `${note.slice(0, 57)}...` : note;
    return shortNote ? `Observation ${index + 1}: ${shortNote}` : `Observation ${index + 1}`;
}
