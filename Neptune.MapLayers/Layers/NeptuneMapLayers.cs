using Neptune.MapLayers.Kit;

namespace Neptune.MapLayers.Layers;

/// <summary>
/// Neptune's map layers. Every layer here is readable without signing in, so its
/// <see cref="MapLayer.TileAttributes"/> are public: keep them to ids and the values a style needs, and
/// have the list reviewed in the pull request that adds or changes a layer.
/// </summary>
public static class NeptuneMapLayers
{
    public static MapLayerRegistry CreateRegistry() => new(
    [
        new MapLayer(
            Key: MapLayerKey.Parcels,
            View: "dbo.vGeoServerParcel",
            IDColumn: "ParcelID",
            GeometryColumn: "ParcelGeometry",
            Refresh: RefreshPattern.Static,
            Serving: ServingMode.Pmtiles,
            TileAttributes: ["ParcelID", "ParcelNumber"],
            FeatureAttributes: ["ParcelID", "ParcelNumber", "ParcelArea"],
            PublicAttributes: null,
            // Measured 2026-12-02: a zoom-12 tile in the densest area holds over 20,000 parcels (1.4 MB,
            // 0.9 s from the database). From zoom 13 a tile is about 100 KB and 70 ms.
            MinZoom: 13,
            MaxZoom: 16,
            Filters: [Filter.IntList("ids", "ParcelID")],
            Access: LayerAccess.Anonymous),

        new MapLayer(
            Key: MapLayerKey.Delineations,
            View: "dbo.vGeoServerDelineation",
            IDColumn: "DelineationID",
            GeometryColumn: "DelineationGeometry",
            Refresh: RefreshPattern.Live,
            Serving: ServingMode.Tiles,
            TileAttributes:
            [
                "DelineationID", "DelineationType", "DelineationStatus", "IsAnalyzedInModelingModule",
                "TreatmentBMPID", "StormwaterJurisdictionID",
            ],
            FeatureAttributes:
            [
                "DelineationID", "DelineationType", "DelineationStatus", "IsAnalyzedInModelingModule",
                "TreatmentBMPID", "StormwaterJurisdictionID", "TreatmentBMPName", "OrganizationName",
            ],
            PublicAttributes: null,
            // Zoom 7 shows the whole county and its neighbours in one view.
            MinZoom: 7,
            MaxZoom: 16,
            Filters:
            [
                Filter.IntList("ids", "DelineationID"),
                Filter.Int("jurisdictionID", "StormwaterJurisdictionID"),
                Filter.Int("treatmentBMPID", "TreatmentBMPID"),
                Filter.OneOf("status", "DelineationStatus", "Verified", "Provisional"),
            ],
            Access: LayerAccess.Anonymous,
            // Measured 2026-12-03 in the densest area. Sending every outline, a county-level tile (zoom 9)
            // was 145 KB and 270 ms; with outlines under 4 pixels sent as dots it is 16 KB and about 100 ms.
            // From zoom 13 nearly every delineation is big enough to draw, and tiles are 20-30 ms without it.
            Overview: new MapLayerOverview(MinFeatureSizePixels: 4, PointAttributes: ["DelineationType", "DelineationStatus"], UpToZoom: 12)),

        new MapLayer(
            Key: MapLayerKey.RegionalSubbasins,
            View: "dbo.vGeoServerRegionalSubbasin",
            IDColumn: "RegionalSubbasinID",
            GeometryColumn: "CatchmentGeometry",
            Refresh: RefreshPattern.Static,
            Serving: ServingMode.Pmtiles,
            TileAttributes: ["RegionalSubbasinID"],
            FeatureAttributes: ["RegionalSubbasinID", "OCSurveyCatchmentID", "OCSurveyDownstreamCatchmentID", "DrainID", "Watershed"],
            PublicAttributes: null,
            // The outlines are drawn from zoom 12 (the old style hid them above 1:75,000).
            MinZoom: 11,
            MaxZoom: 16,
            Filters: [Filter.IntList("ids", "RegionalSubbasinID")],
            Access: LayerAccess.Anonymous),

        new MapLayer(
            Key: MapLayerKey.Jurisdictions,
            View: "dbo.vGeoServerJurisdiction",
            IDColumn: "StormwaterJurisdictionID",
            GeometryColumn: "StormwaterJurisdictionGeometry",
            Refresh: RefreshPattern.Static,
            Serving: ServingMode.Pmtiles,
            TileAttributes: ["StormwaterJurisdictionID"],
            FeatureAttributes: ["StormwaterJurisdictionID", "OrganizationID"],
            PublicAttributes: null,
            MinZoom: 6,
            MaxZoom: 14,
            Filters: [Filter.IntList("ids", "StormwaterJurisdictionID")],
            Access: LayerAccess.Anonymous),

        new MapLayer(
            Key: MapLayerKey.WaterQualityManagementPlans,
            View: "dbo.vGeoServerWaterQualityManagementPlan",
            IDColumn: "WaterQualityManagementPlanID",
            GeometryColumn: "WaterQualityManagementPlanGeometry",
            Refresh: RefreshPattern.Live,
            Serving: ServingMode.Tiles,
            TileAttributes: ["WaterQualityManagementPlanID", "StormwaterJurisdictionID", "TrashCaptureStatusTypeID"],
            FeatureAttributes:
            [
                "WaterQualityManagementPlanID", "StormwaterJurisdictionID", "OrganizationName",
                "TrashCaptureStatusTypeID", "TrashCaptureStatusTypeDisplayName",
            ],
            PublicAttributes: null,
            MinZoom: 7,
            MaxZoom: 16,
            Filters:
            [
                Filter.IntList("ids", "WaterQualityManagementPlanID"),
                Filter.Int("jurisdictionID", "StormwaterJurisdictionID"),
            ],
            Access: LayerAccess.Anonymous,
            Overview: new MapLayerOverview(MinFeatureSizePixels: 4, PointAttributes: ["TrashCaptureStatusTypeID"], UpToZoom: 12)),
    ]);
}
