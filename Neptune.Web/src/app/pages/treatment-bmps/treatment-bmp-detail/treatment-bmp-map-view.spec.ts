import { describe, expect, it } from "vitest";

import { BMP_VIEW_MARGIN_DEGREES, buildTreatmentBmpMapView } from "src/app/pages/treatment-bmps/treatment-bmp-detail/treatment-bmp-map-view";
import { TreatmentBMPDto } from "src/app/shared/generated/model/treatment-bmp-dto";

const SQUARE = JSON.stringify({
    type: "Polygon",
    coordinates: [
        [
            [-117.8, 33.6],
            [-117.7, 33.6],
            [-117.7, 33.7],
            [-117.8, 33.7],
            [-117.8, 33.6],
        ],
    ],
});

function bmp(values: Partial<TreatmentBMPDto>): TreatmentBMPDto {
    return values as TreatmentBMPDto;
}

function expectBounds(actual: number[] | null, expected: number[]): void {
    expect(actual === null).toBe(false);
    actual!.forEach((value, index) => expect(Math.abs(value - expected[index]) < 1e-9, `bounds[${index}] = ${value}`).toBe(true));
}

describe("treatment BMP map view", () => {
    it("opens closely on a BMP that has no delineation", () => {
        const view = buildTreatmentBmpMapView(bmp({ Longitude: -117.75, Latitude: 33.65 }));

        expect(view.delineationArea).toBe(null);
        expectBounds(view.bounds, [-117.75 - BMP_VIEW_MARGIN_DEGREES, 33.65 - BMP_VIEW_MARGIN_DEGREES, -117.75 + BMP_VIEW_MARGIN_DEGREES, 33.65 + BMP_VIEW_MARGIN_DEGREES]);
    });

    it("opens on the delineation, stretched to take in a BMP that sits outside it", () => {
        const view = buildTreatmentBmpMapView(bmp({ Longitude: -117.65, Latitude: 33.75, Delineation: { Geometry: SQUARE } }));

        expect(view.delineationArea).toEqual(JSON.parse(SQUARE));
        expectBounds(view.bounds, [-117.8, 33.6, -117.65, 33.75]);
    });

    it("shows the upstream BMP's delineation when there is one", () => {
        const own = SQUARE.replace(/33\.7/g, "33.9");
        const view = buildTreatmentBmpMapView(bmp({ Longitude: -117.75, Latitude: 33.65, Delineation: { Geometry: own }, UpstreamBMP: bmp({ Delineation: { Geometry: SQUARE } }) }));

        expect(view.delineationArea).toEqual(JSON.parse(SQUARE));
        expectBounds(view.bounds, [-117.8, 33.6, -117.7, 33.7]);
    });

    it("still opens on the BMP when its delineation can't be read", () => {
        const view = buildTreatmentBmpMapView(bmp({ Longitude: -117.75, Latitude: 33.65, Delineation: { Geometry: "not json" } }));

        expect(view.delineationArea).toBe(null);
        expectBounds(view.bounds, [-117.75 - BMP_VIEW_MARGIN_DEGREES, 33.65 - BMP_VIEW_MARGIN_DEGREES, -117.75 + BMP_VIEW_MARGIN_DEGREES, 33.65 + BMP_VIEW_MARGIN_DEGREES]);
    });

    it("has no bounds for a BMP with neither a location nor a delineation", () => {
        const view = buildTreatmentBmpMapView(bmp({}));

        expect(view.bounds).toBe(null);
        expect(view.delineationArea).toBe(null);
    });
});
