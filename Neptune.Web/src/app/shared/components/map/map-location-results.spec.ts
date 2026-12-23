import { describe, expect, it } from "vitest";

import { toLocationSearchResults } from "src/app/shared/components/map/map-location-results";

describe("map location results", () => {
    const cityHall = {
        type: "Feature",
        bbox: [-117.87, 33.74, -117.86, 33.75],
        properties: { place_id: 1234, display_name: "City Hall, Santa Ana, Orange County, California" },
        geometry: { type: "Point", coordinates: [-117.865, 33.745] },
    };

    it("reads each place's name and the box the map should go to", () => {
        expect(toLocationSearchResults({ type: "FeatureCollection", features: [cityHall] })).toEqual([
            { id: "1234", name: "City Hall, Santa Ana, Orange County, California", bounds: [-117.87, 33.74, -117.86, 33.75] },
        ]);
    });

    it("puts a place with no box on its point, with some room around it", () => {
        const [result] = toLocationSearchResults({ features: [{ ...cityHall, bbox: undefined }] });

        expect(result.bounds[0]).toBeLessThan(-117.865);
        expect(result.bounds[2]).toBeGreaterThan(-117.865);
        expect(result.bounds[1]).toBeLessThan(33.745);
        expect(result.bounds[3]).toBeGreaterThan(33.745);
    });

    it("gives a box that is a single point some area", () => {
        const [result] = toLocationSearchResults({ features: [{ ...cityHall, bbox: [-117.865, 33.745, -117.865, 33.745], geometry: null }] });

        expect(result.bounds[0]).toBeLessThan(result.bounds[2]);
        expect(result.bounds[1]).toBeLessThan(result.bounds[3]);
    });

    it("leaves out a place with nowhere to go or no name", () => {
        expect(toLocationSearchResults({ features: [{ ...cityHall, bbox: undefined, geometry: null }] })).toEqual([]);
        expect(toLocationSearchResults({ features: [{ ...cityHall, bbox: [-117.86, 33.74, -117.87, 33.75], geometry: null }] }), "west of east").toEqual([]);
        expect(toLocationSearchResults({ features: [{ ...cityHall, properties: { place_id: 1 } }] })).toEqual([]);
        expect(toLocationSearchResults({ features: [null] })).toEqual([]);
    });

    it("reads nothing from an answer that is not a list of places", () => {
        expect(toLocationSearchResults(null)).toEqual([]);
        expect(toLocationSearchResults({})).toEqual([]);
        expect(toLocationSearchResults({ features: "none" })).toEqual([]);
    });

    it("numbers a place that comes without an id, so each row can still be told apart", () => {
        const unnamed = { ...cityHall, properties: { display_name: "Somewhere" } };

        expect(toLocationSearchResults({ features: [unnamed, unnamed] }).map((result) => result.id)).toEqual(["0", "1"]);
    });
});
