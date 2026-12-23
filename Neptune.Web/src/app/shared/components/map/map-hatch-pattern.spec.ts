import { describe, expect, it } from "vitest";

import { hatchPatternID, hatchPatternPixels, parseHatchPatternID } from "src/app/shared/components/map/map-hatch-pattern";

describe("map hatch pattern", () => {
    it("names a hatch so the name gives the hatch back", () => {
        const id = hatchPatternID("#C500FF", 16, 3);

        expect(id).toBe("hatch:c500ff:16:3");
        expect(parseHatchPatternID(id)).toEqual({ color: "#c500ff", size: 16, lineWidth: 3 });
    });

    it("leaves any other missing image alone", () => {
        expect(parseHatchPatternID("map-pin-orange")).toBe(null);
        expect(parseHatchPatternID("hatch:nothex:16:3")).toBe(null);
        expect(parseHatchPatternID("hatch:c500ff:16:16"), "a line as thick as the pattern is a solid fill").toBe(null);
        expect(parseHatchPatternID("hatch:c500ff:5000:3"), "no enormous images").toBe(null);
    });

    it("draws lines in the hatch's colour on a clear background", () => {
        const image = hatchPatternPixels({ color: "#818181", size: 8, lineWidth: 1 }, 2);

        expect(image.width).toBe(16);
        expect(image.height).toBe(16);
        expect(image.data.length).toBe(16 * 16 * 4);
        const pixel = (x: number, y: number) => Array.from(image.data.slice((y * 16 + x) * 4, (y * 16 + x) * 4 + 4));
        expect(pixel(0, 0), "on the line").toEqual([0x81, 0x81, 0x81, 255]);
        expect(pixel(8, 0), "between lines").toEqual([0, 0, 0, 0]);
    });

    it("tiles without a seam: the line leaves one edge where it enters the opposite one", () => {
        const image = hatchPatternPixels({ color: "#000000", size: 8, lineWidth: 1 }, 2);
        const isOn = (x: number, y: number) => image.data[(y * 16 + x) * 4 + 3] === 255;

        for (let i = 0; i < 16; i++) {
            // The pixel past the right edge of a row is the first pixel of the next tile's same row, which
            // must carry on the line of the row above it ("/" rises to the right).
            expect(isOn(15, i), `right edge, row ${i}`).toBe(isOn(0, (i + 15) % 16));
        }
    });

    it("keeps most of a hatched shape clear, so what is underneath shows through", () => {
        const image = hatchPatternPixels({ color: "#00ff00", size: 16, lineWidth: 3 }, 2);
        let covered = 0;
        for (let i = 3; i < image.data.length; i += 4) {
            covered += image.data[i] === 255 ? 1 : 0;
        }

        expect(covered / (image.width * image.height)).toBeLessThan(0.35);
    });
});
