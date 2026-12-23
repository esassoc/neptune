/**
 * The list of chosen parcels beside the map, kept in step with clicks on the map. Kept apart from the page
 * component so it can be tested without a map.
 */

/** A parcel as the list shows it. */
export interface ParcelRow {
    ParcelID?: number;
    ParcelNumber?: string | null;
    ParcelAddress?: string | null;
}

/** A click on the map that added a parcel to the selection or took it out, with the parcel's attributes. */
export interface ParcelToggle {
    id: number;
    selected: boolean;
    properties: Record<string, unknown>;
}

function textOrNull(value: unknown): string | null {
    return value == null || value === "" ? null : String(value);
}

/**
 * The rows after a click on the map: a parcel the click added goes on the end (once, even if it is somehow
 * listed already), and one it removed comes out.
 *
 * The map knows a parcel's number but not its address (the parcel layer is readable without signing in), so
 * an added row has no address until `withParcelAddress` fills it in.
 */
export function withParcelToggled<T extends ParcelRow>(rows: readonly T[], toggle: ParcelToggle): (T | ParcelRow)[] {
    const others = rows.filter((row) => row.ParcelID !== toggle.id);
    if (!toggle.selected) {
        return others;
    }
    const already = rows.find((row) => row.ParcelID === toggle.id);
    if (already) {
        return [...rows];
    }
    return [...others, { ParcelID: toggle.id, ParcelNumber: textOrNull(toggle.properties["ParcelNumber"]), ParcelAddress: null }];
}

/**
 * The rows once a parcel's address has been read. A parcel taken out again while the address was on its way
 * stays out.
 */
export function withParcelAddress<T extends ParcelRow>(rows: readonly T[], parcelID: number, address: string | null | undefined): T[] {
    return rows.map((row) => (row.ParcelID === parcelID ? { ...row, ParcelAddress: textOrNull(address) } : row));
}
