/**
 * The most ids asked for in one `features?ids=` request. The ids travel in the URL, which a server only
 * reads up to a few thousand characters, and the API itself refuses a list much longer than this.
 */
export const FEATURE_IDS_PER_REQUEST = 400;

/** The ids in runs of at most `size`, in the order given. */
export function inBatches<T>(ids: readonly T[], size = FEATURE_IDS_PER_REQUEST): T[][] {
    const batchSize = Math.max(1, Math.floor(size));
    const batches: T[][] = [];
    for (let start = 0; start < ids.length; start += batchSize) {
        batches.push(ids.slice(start, start + batchSize));
    }
    return batches;
}
