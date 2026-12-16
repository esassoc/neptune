/** Where the map is looking: its centre and zoom, as the basemap thumbnails are drawn for. */
export interface MapView {
    lng: number;
    lat: number;
    zoom: number;
}

/**
 * How many levels further out than the map a thumbnail is drawn. A tile is 256 pixels across and a map a
 * few times that, so two levels out puts about the map's own view into the one tile.
 */
const THUMBNAIL_ZOOM_OUT = 2;
const THUMBNAIL_MIN_ZOOM = 3;

/**
 * The address of the one tile of a basemap that holds the map's centre, for a picture of the basemap there:
 * the basemap picker's thumbnails. `tiles` is an XYZ template (`{z}`, `{x}`, `{y}`); `maxZoom` is the last
 * level the server has real tiles for.
 */
export function basemapThumbnailUrl(tiles: string, view: MapView, maxZoom: number): string {
    const zoom = Math.max(THUMBNAIL_MIN_ZOOM, Math.min(maxZoom, Math.round(view.zoom) - THUMBNAIL_ZOOM_OUT));
    const count = 2 ** zoom;
    const lat = Math.max(-85.0511, Math.min(85.0511, view.lat));
    const sinLat = Math.sin((lat * Math.PI) / 180);
    // A map panned across the date line reports a centre past 180 degrees; the world copy it shows is this one.
    const lng = ((((view.lng + 180) % 360) + 360) % 360) - 180;
    const x = Math.floor(((lng + 180) / 360) * count);
    const y = Math.floor((0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * count);
    const clamp = (value: number) => Math.max(0, Math.min(count - 1, value));
    return tiles
        .replace("{z}", String(zoom))
        .replace("{x}", String(clamp(x)))
        .replace("{y}", String(clamp(y)));
}
