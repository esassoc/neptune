import { describe, expect, it } from "vitest";

import { arrowImageID, arrowImagePixels, parseArrowImageID } from "src/app/shared/components/map/map-arrow-image";

describe("map arrow image", () => {
    it("names an arrowhead so the name gives the arrowhead back", () => {
        const id = arrowImageID("#0099AB", "#FFFFFF", 10);

        expect(id).toBe("arrow:0099ab:ffffff:10");
        expect(parseArrowImageID(id)).toEqual({ lineColor: "#0099ab", fillColor: "#ffffff", size: 10 });
    });

    it("leaves any other missing image alone", () => {
        expect(parseArrowImageID("hatch:818181:8:1")).toBe(null);
        expect(parseArrowImageID("arrow:0099ab:ffffff")).toBe(null);
        expect(parseArrowImageID("arrow:nothex:ffffff:10")).toBe(null);
        expect(parseArrowImageID("arrow:0099ab:ffffff:5000"), "no enormous images").toBe(null);
    });

    describe("the picture", () => {
        const image = arrowImagePixels({ lineColor: "#0099ab", fillColor: "#ffffff", size: 10 }, 2);
        const pixel = (x: number, y: number) => Array.from(image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 4));
        const middleRow = Math.floor(image.height / 2);

        it("is as tall as the arrowhead's side and a little shorter than that from base to tip, plus a margin", () => {
            expect(image.height).toBe(20 + 4);
            expect(image.width).toBe(17 + 4);
            expect(image.data.length).toBe(image.width * image.height * 4);
        });

        it("is clear around the edge and in the corners beside the tip", () => {
            for (let x = 0; x < image.width; x++) {
                expect(pixel(x, 0)[3], `top row, column ${x}`).toBe(0);
                expect(pixel(x, image.height - 1)[3], `bottom row, column ${x}`).toBe(0);
            }
            expect(pixel(image.width - 3, 3)[3], "above the tip").toBe(0);
            expect(pixel(image.width - 3, image.height - 4)[3], "below the tip").toBe(0);
        });

        it("is outlined in the line colour and filled with the fill colour", () => {
            expect(pixel(2, middleRow), "on the base").toEqual([0x00, 0x99, 0xab, 255]);
            expect(pixel(8, middleRow), "inside").toEqual([255, 255, 255, 255]);
        });

        it("points right: wide at the left, narrowing to nothing at the right", () => {
            const filledInColumn = (x: number) => {
                let count = 0;
                for (let y = 0; y < image.height; y++) {
                    count += pixel(x, y)[3] === 255 ? 1 : 0;
                }
                return count;
            };

            expect(filledInColumn(2)).toBeGreaterThan(filledInColumn(10));
            expect(filledInColumn(10)).toBeGreaterThan(filledInColumn(image.width - 4));
            expect(filledInColumn(image.width - 1)).toBe(0);
        });

        it("is the same above and below its middle, so it sits square on a line", () => {
            for (let y = 0; y < image.height / 2; y++) {
                for (let x = 0; x < image.width; x++) {
                    expect(pixel(x, y), `${x},${y}`).toEqual(pixel(x, image.height - 1 - y));
                }
            }
        });
    });
});
