import type { Locator, Page } from "@playwright/test";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import type { TreatmentBMPGridDto } from "src/app/shared/generated/model/treatment-bmp-grid-dto";
import { expect, STUB_LAYER_VERSION, test } from "./support/stubbed-network";

/**
 * The Treatment BMP list (/treatment-bmps), signed out: a grid beside a MapLibre map that shows each BMP as a
 * pin, with reference layers to switch on. The page is real; everything it asks a server for is stubbed.
 */

function bmp(id: number, name: string, typeName: string, longitude: number | null, latitude: number | null): TreatmentBMPGridDto {
    return {
        TreatmentBMPID: id,
        TreatmentBMPName: name,
        TreatmentBMPTypeID: id,
        TreatmentBMPTypeName: typeName,
        StormwaterJurisdictionID: 1,
        StormwaterJurisdictionName: "Test Jurisdiction",
        Longitude: longitude,
        Latitude: latitude,
    };
}

// Two BMPs far apart, two a few feet from each other, and one with no position.
const ALPHA = bmp(101, "Alpha Basin", "Bioretention", -118.0, 33.8);
const BRAVO = bmp(102, "Bravo Swale", "Vegetated Swale", -117.6, 33.5);
const CHARLIE = bmp(103, "Charlie Vault", "Underground Infiltration", -117.8, 33.65);
const DELTA = bmp(104, "Delta Vault", "Dry Well", -117.8005, 33.6505);
const ECHO = bmp(105, "Echo Unplaced", "Wet Basin", null, null);

test.use({ api: { "/treatment-bmps": [ALPHA, BRAVO, CHARLIE, DELTA, ECHO] } });

const mapFrame = (page: Page): Locator => page.locator("neptune-maplibre-map .map-frame");
const pin = (page: Page, treatmentBMP: TreatmentBMPGridDto): Locator => page.getByRole("button", { name: `BMP ${treatmentBMP.TreatmentBMPName}`, exact: true });
const popup = (page: Page): Locator => page.locator(".maplibregl-popup");

/** Open the page and wait until the map has drawn its pins, which it can only do once its style has loaded. */
async function openTreatmentBMPList(page: Page): Promise<void> {
    await page.goto("/treatment-bmps");
    await expect(pin(page, ALPHA)).toBeVisible();
}

/**
 * How many pixels of a picture are the orange the jurisdiction outlines are drawn in, counting the paler
 * pixels along a line's edge as well. The picture is read in the page, which needs nothing installed.
 */
async function countOrangePixels(page: Page, png: Buffer): Promise<number> {
    return page.evaluate(
        async (dataUrl) => {
            const image = new Image();
            image.src = dataUrl;
            await image.decode();
            const canvas = document.createElement("canvas");
            canvas.width = image.width;
            canvas.height = image.height;
            const context = canvas.getContext("2d")!;
            context.drawImage(image, 0, 0);
            const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
            let count = 0;
            for (let offset = 0; offset < data.length; offset += 4) {
                const [red, green, blue] = [data[offset], data[offset + 1], data[offset + 2]];
                if (red > 200 && red - blue > 60 && green > blue && green < red) {
                    count++;
                }
            }
            return count;
        },
        `data:image/png;base64,${png.toString("base64")}`
    );
}

/** A picture of the map taken once it has stopped changing: two in a row that are the same. */
async function settledScreenshot(target: Locator): Promise<Buffer> {
    let previous = await target.screenshot();
    await expect(async () => {
        await target.page().waitForTimeout(300);
        const current = await target.screenshot();
        const isSame = current.equals(previous);
        previous = current;
        expect(isSame, "the map is still changing").toBe(true);
    }).toPass();
    return previous;
}

test("the map draws, with a pin for each BMP that has a position", async ({ page, network }) => {
    await openTreatmentBMPList(page);

    // WebGL is there, and the map has a canvas with a size.
    await expect(page.locator(".map-unavailable")).toHaveCount(0);
    const box = await page.locator("canvas.maplibregl-canvas").boundingBox();
    expect(box?.width).toBeGreaterThan(200);
    expect(box?.height).toBeGreaterThan(200);
    expect(network.basemapRequests().length).toBeGreaterThan(0);

    // The two BMPs on their own are pins; the two side by side are one cluster, which the map's worker builds.
    await expect(pin(page, BRAVO)).toBeVisible();
    await expect(page.getByRole("button", { name: "2 BMPs. Zoom in to see them." })).toBeVisible();
    await expect(pin(page, CHARLIE)).toHaveCount(0);

    // The BMP with no position is in the grid and not on the map.
    await expect(page.getByRole("link", { name: ECHO.TreatmentBMPName! })).toBeVisible();
    await expect(pin(page, ECHO)).toHaveCount(0);

    // The page read the layer list once, and with no layer switched on it asked for no layer's tiles.
    expect(network.apiRequests("/map-layers")).toHaveLength(1);
    expect(network.tileRequests(MapLayerKey.Jurisdictions)).toHaveLength(0);
});

test("a pin opens its popup and picks its row; a row moves the map to its pin", async ({ page }) => {
    await openTreatmentBMPList(page);

    await pin(page, ALPHA).click();
    await expect(popup(page).getByRole("link", { name: ALPHA.TreatmentBMPName! })).toHaveAttribute("href", `/treatment-bmps/${ALPHA.TreatmentBMPID}`);
    await expect(popup(page)).toContainText(ALPHA.TreatmentBMPTypeName!);
    await expect(page.locator(".ag-row-selected")).toContainText(ALPHA.TreatmentBMPName!);

    // Picking a row in the grid goes to that BMP on the map and opens its popup.
    await page.getByRole("gridcell", { name: BRAVO.TreatmentBMPTypeName!, exact: true }).click();
    await expect(page.locator(".ag-row-selected")).toContainText(BRAVO.TreatmentBMPName!);
    await expect(popup(page).getByRole("link", { name: BRAVO.TreatmentBMPName! })).toBeVisible();
    await expect(pin(page, BRAVO)).toHaveAttribute("aria-pressed", "true");
});

test("street labels are fetched only once they are switched on", async ({ page, network }) => {
    await openTreatmentBMPList(page);
    const labelRequests = () => network.requests.filter((url) => url.pathname.includes("/Reference/World_Transportation/"));
    // On a map with a layer panel, Street Labels is the panel's last row.
    const streetLabels = page.getByRole("checkbox", { name: "Street Labels" });

    await expect(streetLabels).not.toBeChecked();
    expect(labelRequests()).toHaveLength(0);

    await streetLabels.check();
    await expect(streetLabels).toBeChecked();
    await expect.poll(() => labelRequests().length).toBeGreaterThan(0);

    // They stay on over another basemap. The basemap picker, in the map's bottom left corner, shows the basemap
    // on the map and opens the four to choose from; choosing one puts them away.
    const picker = page.locator(".maplibregl-ctrl-bottom-left");
    const current = picker.getByRole("button", { name: "Basemap: Terrain" });
    await expect(current).toHaveAttribute("aria-expanded", "false");
    await current.click();
    await picker.getByRole("button", { name: "Aerial", exact: true }).click();
    // The choice that had focus goes with the choices; focus moves to the basemap on the map.
    await expect(picker.getByRole("button", { name: "Basemap: Aerial" })).toHaveAttribute("aria-expanded", "false");
    await expect(picker.getByRole("button", { name: "Basemap: Aerial" })).toBeFocused();
    await expect(picker.getByRole("button", { name: "Hillshade", exact: true })).toHaveCount(0);
    await expect(streetLabels).toBeChecked();
});

test("the layer panel keeps its width whichever layers are on, and closes from inside", async ({ page }) => {
    await openTreatmentBMPList(page);
    const layersButton = page.getByRole("button", { name: /^Layers/ });
    await expect(layersButton).toHaveAttribute("aria-expanded", "true");
    const panel = page.locator("map-layer-panel .panel-box");
    const before = await panel.boundingBox();

    // The stormwater network has a legend of several rows: the panel grows down, not sideways.
    await page.getByRole("checkbox", { name: "Stormwater Network" }).check();
    await expect(page.locator("map-layer-panel .legend")).toContainText("Channel");
    const after = await panel.boundingBox();
    expect(after!.width).toBe(before!.width);
    expect(after!.x).toBe(before!.x);

    await page.getByRole("button", { name: "Close Layers" }).click();
    await expect(layersButton).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toHaveCount(0);
    // The X went with the panel; focus moves to the Layers button.
    await expect(layersButton).toBeFocused();
});

test("switching a layer on fetches its tiles and draws them", async ({ page, network }) => {
    await openTreatmentBMPList(page);
    const before = await countOrangePixels(page, await settledScreenshot(mapFrame(page)));

    // The layer list starts open on a screen this wide.
    await expect(page.getByRole("button", { name: /^Layers/ })).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("checkbox", { name: "Jurisdictions" }).check();

    // The layer's tiles are asked for, at the version the layer list gave.
    await expect.poll(() => network.tileRequests(MapLayerKey.Jurisdictions).length).toBeGreaterThan(0);
    for (const url of network.tileRequests(MapLayerKey.Jurisdictions)) {
        expect(url.searchParams.get("v")).toBe(String(STUB_LAYER_VERSION));
    }

    // And drawn: every stubbed tile holds one square, outlined in the jurisdictions' orange.
    await expect(async () => {
        const after = await countOrangePixels(page, await mapFrame(page).screenshot());
        expect(after - before).toBeGreaterThan(500);
    }).toPass();

    // A layer that only draws closer in says so, and asks for nothing until then.
    await page.getByRole("checkbox", { name: "Regional Subbasins" }).check();
    await expect(page.getByText("Zoom in to see this layer.")).toBeVisible();
    expect(network.tileRequests(MapLayerKey.RegionalSubbasins)).toHaveLength(0);
});

test("the room beside the controls at the map's top right leaves the map to the pointer", async ({ page }) => {
    await openTreatmentBMPList(page);
    await expect(page.getByRole("button", { name: /^Layers/ })).toHaveAttribute("aria-expanded", "true");
    const stack = page.locator("neptune-maplibre-map .map-top-right");
    await stack.scrollIntoViewIfNeeded();

    // The stack is as wide as the layer list, and the Layers button over it is narrower. Every few pixels across
    // the stack, what the pointer would meet is one of the controls or the map, never the stack itself.
    const under = await stack.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const met = { control: 0, map: 0, other: [] as string[] };
        for (let y = box.top + 2; y < box.bottom; y += 6) {
            for (let x = box.left + 2; x < box.right; x += 6) {
                const hit = document.elementFromPoint(x, y);
                if (hit?.closest("button, .panel-box")) {
                    met.control++;
                } else if (hit?.closest(".maplibregl-canvas-container")) {
                    met.map++;
                } else {
                    met.other.push(`${hit?.tagName.toLowerCase()}.${hit?.className} at ${Math.round(x)},${Math.round(y)}`);
                }
            }
        }
        return met;
    });

    expect(under.other).toEqual([]);
    expect(under.control).toBeGreaterThan(0);
    expect(under.map).toBeGreaterThan(0);
});
