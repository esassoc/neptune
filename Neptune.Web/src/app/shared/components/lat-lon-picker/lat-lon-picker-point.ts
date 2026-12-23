/** A point on the map, in decimal degrees. */
export interface PickedPoint {
    latitude: number;
    longitude: number;
}

/** How many decimal places a picked coordinate keeps: about one metre. */
const COORDINATE_DECIMALS = 5;

/** A coordinate as the picker stores it. A click or a GPS fix gives many more digits than mean anything. */
export function roundCoordinate(value: number): number {
    const scale = 10 ** COORDINATE_DECIMALS;
    return Math.round(value * scale) / scale;
}

function asNumberInRange(value: unknown, limit: number): number | null {
    if (value === null || value === undefined || value === "") {
        return null;
    }
    const number = Number(value);
    return Number.isFinite(number) && number >= -limit && number <= limit ? number : null;
}

/**
 * The point two form fields hold, when both hold a usable number: a latitude within 90 degrees and a
 * longitude within 180. Null while either is empty, half typed or out of range, when there is no pin to show.
 */
export function readPickedPoint(latitude: unknown, longitude: unknown): PickedPoint | null {
    const validLatitude = asNumberInRange(latitude, 90);
    const validLongitude = asNumberInRange(longitude, 180);
    return validLatitude === null || validLongitude === null ? null : { latitude: validLatitude, longitude: validLongitude };
}
