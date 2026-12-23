import { describe, expect, it } from "vitest";
import { FEATURE_IDS_PER_REQUEST, inBatches } from "src/app/shared/components/map/map-id-batches";

describe("inBatches", () => {
    it("splits the ids into runs of the size given, keeping their order", () => {
        expect(inBatches([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    });

    it("gives one run when they all fit", () => {
        expect(inBatches([1, 2, 3], 5)).toEqual([[1, 2, 3]]);
    });

    it("gives no runs for no ids", () => {
        expect(inBatches([], 5)).toEqual([]);
    });

    it("uses the per-request limit unless told otherwise", () => {
        const ids = Array.from({ length: FEATURE_IDS_PER_REQUEST + 1 }, (_, index) => index);

        expect(inBatches(ids).map((batch) => batch.length)).toEqual([FEATURE_IDS_PER_REQUEST, 1]);
    });

    it("never loops forever on a size below one", () => {
        expect(inBatches([1, 2], 0)).toEqual([[1], [2]]);
    });
});
