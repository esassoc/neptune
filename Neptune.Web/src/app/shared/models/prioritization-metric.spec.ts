import { describe, expect, it } from "vitest";
import { getMapLayerStyle, PRIORITIZATION_COLORS } from "src/app/shared/components/map/map-layer-styles";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { PrioritizationMetric } from "src/app/shared/models/prioritization-metric";

/** A legend swatch's colour without its opacity, as "#rrggbb" in lower case. */
function swatchHex(fill: string | undefined): string {
    const [red, green, blue] = (fill ?? "").match(/\d+/g)!.slice(0, 3).map(Number);
    return "#" + [red, green, blue].map((part) => part.toString(16).padStart(2, "0")).join("");
}

describe("PrioritizationMetric", () => {
    const metrics = [PrioritizationMetric.TPI, PrioritizationMetric.WQNLU, PrioritizationMetric.WQNMON, PrioritizationMetric.SEA];

    it("names a style of the OCTA prioritization layer for every metric that draws", () => {
        for (const metric of metrics) {
            expect(getMapLayerStyle(MapLayerKey.OCTAPrioritizations, metric.styleVariant), metric.toString()).not.toBeNull();
        }
    });

    it("draws nothing for 'No Metric, Map Only'", () => {
        expect(PrioritizationMetric.NoMetric.styleVariant).toBeNull();
    });

    it("lists in the page's legend the classes and colours the map draws", () => {
        for (const metric of metrics) {
            const style = getMapLayerStyle(MapLayerKey.OCTAPrioritizations, metric.styleVariant)!;

            expect(style.title).toBe(metric.toString());
            expect(style.legend.map((row) => row.label)).toEqual(metric.legendValues);
            expect(style.legend.map((row) => swatchHex(row.fill))).toEqual(metric.legendColors.map((color) => color.toLowerCase()));
            expect(metric.legendColors).toEqual([...PRIORITIZATION_COLORS]);
        }
    });
});
