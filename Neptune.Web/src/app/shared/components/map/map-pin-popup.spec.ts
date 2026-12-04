import { describe, expect, it } from "vitest";

import { popupForPins } from "src/app/shared/components/map/map-pin-popup";

function nameEntry(properties: Record<string, unknown>): HTMLElement {
    const entry = document.createElement("div");
    entry.textContent = String(properties["Name"]);
    return entry;
}

describe("map pin popup", () => {
    it("shows the one point under a click as it is", () => {
        const popup = popupForPins([{ properties: { Name: "BMP 1" } }], nameEntry);

        expect(popup.textContent).toBe("BMP 1");
        expect(popup.classList.contains("map-popup-list")).toBe(false);
    });

    it("lists every point at the same spot, so the ones underneath can be reached", () => {
        const popup = popupForPins([{ properties: { Name: "BMP 1" } }, { properties: { Name: "BMP 2" } }, { properties: { Name: "BMP 3" } }], nameEntry);

        expect(popup.classList.contains("map-popup-list")).toBe(true);
        expect(Array.from(popup.children).map((entry) => entry.textContent)).toEqual(["BMP 1", "BMP 2", "BMP 3"]);
    });

    it("lists a point once when the map hands it back for two tiles", () => {
        const popup = popupForPins([{ properties: { Name: "BMP 1" } }, { properties: { Name: "BMP 1" } }], nameEntry);

        expect(popup.textContent).toBe("BMP 1");
        expect(popup.children.length).toBe(0);
    });
});
