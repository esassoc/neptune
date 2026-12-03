import { describe, expect, it } from "vitest";

import { UtilityFunctionsService } from "./utility-functions.service";

// NPT-1168: link columns whose display value is a number (the ID columns) threw "localeCompare is not a function".
describe("UtilityFunctionsService.linkRendererComparator", () => {
    // The comparator uses no injected pipes, so none are needed here.
    const service = new UtilityFunctionsService(null as never, null as never, null as never);
    const compare = (a: unknown, b: unknown) => service.linkRendererComparator({ LinkDisplay: a }, { LinkDisplay: b });

    it("sorts numbers numerically, not as text", () => {
        expect(compare(9, 10)).toBeLessThan(0);
        expect(compare(10, 9)).toBeGreaterThan(0);
        expect(compare(598, 598)).toBe(0);
        const sorted = [3319, 99, 598, 3304].sort(compare);
        expect(sorted).toEqual([99, 598, 3304, 3319]);
    });

    it("still sorts text case-insensitively", () => {
        expect(compare("apple", "Banana")).toBeLessThan(0);
        expect(compare("b", "A")).toBeGreaterThan(0);
        expect(compare("Same", "same")).toBe(0);
    });

    it("keeps blank values first", () => {
        expect(compare(null, "a")).toBeLessThan(0);
        expect(compare("a", null)).toBeGreaterThan(0);
        expect(compare(null, 5)).toBeLessThan(0);
        expect(compare(5, undefined)).toBeGreaterThan(0);
        expect(compare(null, null)).toBe(0);
    });

    it("does not throw when a number meets text", () => {
        expect(() => compare(5, "abc")).not.toThrow();
    });
});

describe("UtilityFunctionsService.createIDLinkColumnDef", () => {
    const service = new UtilityFunctionsService(null as never, null as never, null as never);

    it("filters with the number filter, so an ID matches only itself", () => {
        const colDef = service.createIDLinkColumnDef("OVTA Area ID", "OnlandVisualTrashAssessmentAreaID", { InRouterLink: "../areas/" });
        expect(colDef.filter).toBe("agNumberColumnFilter");
        expect(colDef.headerName).toBe("OVTA Area ID");
    });

    it("displays and links by the same ID field", () => {
        const colDef = service.createIDLinkColumnDef("RSB ID", "RegionalSubbasinID");
        const value = (colDef.valueGetter as (p: unknown) => { LinkValue: number; LinkDisplay: number })({ data: { RegionalSubbasinID: 42 } });
        expect(value).toEqual({ LinkValue: 42, LinkDisplay: 42 });
    });
});

// The year column hands decimalComparator plain numbers, the formatted decimal columns hand it strings.
describe("UtilityFunctionsService.decimalComparator", () => {
    const service = new UtilityFunctionsService(null as never, null as never, null as never);

    it("sorts plain numbers without throwing", () => {
        expect([2008, 1999, 2015].sort(service.decimalComparator)).toEqual([1999, 2008, 2015]);
    });

    it("still sorts formatted strings, with thousands separators", () => {
        expect(["1,234.50", "99.00", "10.25"].sort(service.decimalComparator)).toEqual(["10.25", "99.00", "1,234.50"]);
    });
});
