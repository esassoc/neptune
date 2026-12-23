import { describe, expect, it } from "vitest";

import { asFeatureCollection } from "src/app/shared/components/map/map-feature-collection";

describe("map feature collection", () => {
    const feature: GeoJSON.Feature = { type: "Feature", properties: { ID: 1 }, geometry: { type: "Point", coordinates: [-117.7, 33.6] } };

    it("passes a collection through", () => {
        expect(asFeatureCollection({ type: "FeatureCollection", features: [feature] })).toEqual({ type: "FeatureCollection", features: [feature] });
    });

    it("wraps a bare list of features", () => {
        expect(asFeatureCollection([feature])).toEqual({ type: "FeatureCollection", features: [feature] });
    });

    it("reads either from text", () => {
        expect(asFeatureCollection(JSON.stringify({ type: "FeatureCollection", features: [feature] })).features).toEqual([feature]);
        expect(asFeatureCollection(JSON.stringify([feature])).features).toEqual([feature]);
    });

    it("gives an empty collection for an answer with no features, so a map layer can always take it", () => {
        expect(asFeatureCollection(null)).toEqual({ type: "FeatureCollection", features: [] });
        expect(asFeatureCollection({})).toEqual({ type: "FeatureCollection", features: [] });
        expect(asFeatureCollection({ type: "FeatureCollection", features: null })).toEqual({ type: "FeatureCollection", features: [] });
    });
});
