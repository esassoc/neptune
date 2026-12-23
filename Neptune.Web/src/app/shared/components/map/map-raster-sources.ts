import { MapLayerLegendRow } from "src/app/shared/components/map/map-layer-styles";

/**
 * Tile URL templates for pictures another server draws (`map-raster-layer`).
 */

/** The side of the image asked for per tile, in pixels. */
export const ESRI_EXPORT_TILE_SIZE = 512;

/**
 * A tile URL template that draws an ArcGIS map service through its `export` operation, one image per map
 * tile. The service draws the picture, so its own symbols and scale rules apply. Use it with a tile size of
 * `ESRI_EXPORT_TILE_SIZE`.
 *
 * @param mapServerUrl the service's URL, ending in `/MapServer`
 */
export function esriMapServerExportTiles(mapServerUrl: string): string {
    const size = `${ESRI_EXPORT_TILE_SIZE},${ESRI_EXPORT_TILE_SIZE}`;
    return `${mapServerUrl.replace(/\/+$/, "")}/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=${size}&dpi=96&format=png32&transparent=true&f=image`;
}

/** Orange County's stormwater network (inlets, pipes and channels), drawn by the County's GIS server. */
export const OC_STORMWATER_NETWORK_TILES = esriMapServerExportTiles("https://ocgis.com/arcpub/rest/services/Flood/Stormwater_Network/MapServer/");
export const OC_STORMWATER_NETWORK_TILE_SIZE = ESRI_EXPORT_TILE_SIZE;
/**
 * The stormwater network's legend, drawn like the legends of the layers the API serves. The colours are those
 * the County's server draws with: grey boxes outlined in black for inlets, orange lines for pipes, blue for channels.
 */
export const OC_STORMWATER_NETWORK_LEGEND: MapLayerLegendRow[] = [
    { label: "Inlet", fill: "#9f9f9f", stroke: "#333333" },
    { label: "Pipe", stroke: "#ffa900" },
    { label: "Channel", stroke: "#0793fd" },
];
