import { describe, expect, it } from "vitest";

import { readPickedPoint, roundCoordinate } from "src/app/shared/components/lat-lon-picker/lat-lon-picker-point";

describe("lat-lon picker point", () => {
    it("keeps five decimal places of a clicked coordinate", () => {
        expect(roundCoordinate(33.612345678)).toBe(33.61235);
        expect(roundCoordinate(-117.800004)).toBe(-117.8);
        expect(roundCoordinate(33.6)).toBe(33.6);
    });

    it("reads a point from two filled fields, typed as numbers or as text", () => {
        expect(readPickedPoint(33.6, -117.8)).toEqual({ latitude: 33.6, longitude: -117.8 });
        expect(readPickedPoint("33.6", "-117.8")).toEqual({ latitude: 33.6, longitude: -117.8 });
        expect(readPickedPoint(0, 0)).toEqual({ latitude: 0, longitude: 0 });
    });

    it("has no point while a field is empty, half typed or out of range", () => {
        expect(readPickedPoint(null, -117.8)).toBeNull();
        expect(readPickedPoint(33.6, undefined)).toBeNull();
        expect(readPickedPoint("", "")).toBeNull();
        expect(readPickedPoint("-", -117.8)).toBeNull();
        expect(readPickedPoint(91, -117.8)).toBeNull();
        expect(readPickedPoint(33.6, -181)).toBeNull();
    });
});
