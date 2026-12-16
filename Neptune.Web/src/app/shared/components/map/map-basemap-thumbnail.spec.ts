import { describe, expect, it } from "vitest";

import { basemapThumbnailUrl } from "src/app/shared/components/map/map-basemap-thumbnail";

const TILES = "https://example.test/tile/{z}/{y}/{x}";

describe("basemapThumbnailUrl", () => {
    it("asks for the tile that holds the map's centre, two levels further out than the map", () => {
        // Aliso Viejo at zoom 14: the thumbnail is the zoom 12 tile around it.
        expect(basemapThumbnailUrl(TILES, { lng: -117.72, lat: 33.57, zoom: 14 }, 18)).toBe("https://example.test/tile/12/1642/708");
    });

    it("goes no closer than the server has real tiles", () => {
        expect(basemapThumbnailUrl(TILES, { lng: -117.72, lat: 33.57, zoom: 20 }, 15)).toBe("https://example.test/tile/15/13136/5668");
    });

    it("goes no further out than a few continents to a tile", () => {
        expect(basemapThumbnailUrl(TILES, { lng: -117.72, lat: 33.57, zoom: 2 }, 18)).toBe("https://example.test/tile/3/3/1");
    });

    it("draws a map panned onto a copy of the world for where it shows", () => {
        expect(basemapThumbnailUrl(TILES, { lng: 242.28, lat: 33.57, zoom: 14 }, 18)).toBe("https://example.test/tile/12/1642/708");
        expect(basemapThumbnailUrl(TILES, { lng: -477.72, lat: 33.57, zoom: 14 }, 18)).toBe("https://example.test/tile/12/1642/708");
    });

    it("stays on the map at its edges", () => {
        expect(basemapThumbnailUrl(TILES, { lng: 179.99, lat: -90, zoom: 6 }, 18)).toBe("https://example.test/tile/4/15/15");
    });
});
