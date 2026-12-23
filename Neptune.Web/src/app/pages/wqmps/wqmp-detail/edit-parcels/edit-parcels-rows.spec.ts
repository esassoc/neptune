import { describe, expect, it } from "vitest";
import { withParcelAddress, withParcelToggled } from "src/app/pages/wqmps/wqmp-detail/edit-parcels/edit-parcels-rows";

const rows = [
    { ParcelID: 1, ParcelNumber: "111-111-11", ParcelAddress: "1 First St" },
    { ParcelID: 2, ParcelNumber: "222-222-22", ParcelAddress: null },
];

describe("withParcelToggled", () => {
    it("adds a clicked parcel to the end of the list with its number and no address yet", () => {
        const next = withParcelToggled(rows, { id: 3, selected: true, properties: { ParcelID: 3, ParcelNumber: "333-333-33" } });

        expect(next).toEqual([...rows, { ParcelID: 3, ParcelNumber: "333-333-33", ParcelAddress: null }]);
    });

    it("takes no address from the map, even if the map sends one", () => {
        const next = withParcelToggled(rows, { id: 3, selected: true, properties: { ParcelNumber: "333-333-33", ParcelAddress: "3 Third St" } });

        expect(next[2]).toEqual({ ParcelID: 3, ParcelNumber: "333-333-33", ParcelAddress: null });
    });

    it("takes a parcel out when a click removes it", () => {
        const next = withParcelToggled(rows, { id: 1, selected: false, properties: {} });

        expect(next).toEqual([rows[1]]);
    });

    it("doesn't list a parcel twice", () => {
        const next = withParcelToggled(rows, { id: 2, selected: true, properties: { ParcelNumber: "222-222-22" } });

        expect(next).toEqual(rows);
    });

    it("leaves the list it was given untouched", () => {
        withParcelToggled(rows, { id: 1, selected: false, properties: {} });

        expect(rows).toHaveLength(2);
    });
});

describe("withParcelAddress", () => {
    it("fills in the address of the parcel it was read for", () => {
        const next = withParcelAddress(rows, 2, "2 Second St");

        expect(next).toEqual([rows[0], { ParcelID: 2, ParcelNumber: "222-222-22", ParcelAddress: "2 Second St" }]);
    });

    it("lists a parcel with no address without one", () => {
        expect(withParcelAddress(rows, 2, "")[1].ParcelAddress).toBeNull();
        expect(withParcelAddress(rows, 2, undefined)[1].ParcelAddress).toBeNull();
    });

    it("doesn't bring back a parcel that was taken out while its address was being read", () => {
        expect(withParcelAddress(rows, 3, "3 Third St")).toEqual(rows);
    });

    it("leaves the list it was given untouched", () => {
        withParcelAddress(rows, 2, "2 Second St");

        expect(rows[1].ParcelAddress).toBeNull();
    });
});
