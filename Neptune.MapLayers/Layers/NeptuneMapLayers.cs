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
            //
            // The dots carry the modeling flag as well as what colours them: the modeling maps keep only
            // the delineations the model analyzes, filtering on it in the browser. They do not carry the
            // BMP's id, which would make every dot its own and stop dots on one spot being sent once.
            Overview: new MapLayerOverview(MinFeatureSizePixels: 4, PointAttributes: ["DelineationType", "DelineationStatus", "IsAnalyzedInModelingModule"], UpToZoom: 12)),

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
            // The jurisdiction goes on the dots too: a page that keeps only some jurisdictions' plans filters
            // on it in the browser, and a dot without it would be dropped with the plans it doesn't want.
            Overview: new MapLayerOverview(MinFeatureSizePixels: 4, PointAttributes: ["TrashCaptureStatusTypeID", "StormwaterJurisdictionID"], UpToZoom: 12)),

        new MapLayer(
            Key: MapLayerKey.LoadGeneratingUnits,
            View: "dbo.vGeoServerLoadGeneratingUnit",
            IDColumn: "LoadGeneratingUnitID",
            GeometryColumn: "LoadGeneratingUnitGeometry4326",
            // Rebuilt by the load generating unit refresh job, which raises the layer's version when it ends.
            Refresh: RefreshPattern.Batch,
            Serving: ServingMode.Tiles,
            TileAttributes: ["LoadGeneratingUnitID", "RegionalSubbasinID"],
            FeatureAttributes: ["LoadGeneratingUnitID", "RegionalSubbasinID", "ModelBasinID", "DelineationID", "WaterQualityManagementPlanID"],
            PublicAttributes: null,
            MinZoom: 7,
            MaxZoom: 16,
            Filters:
            [
                Filter.IntList("ids", "LoadGeneratingUnitID"),
                Filter.Int("regionalSubbasinID", "RegionalSubbasinID"),
            ],
            Access: LayerAccess.Anonymous,
            // Measured 2026-12-04, 18,000 units with heavy outlines: asking which units intersect a
            // zoomed-out tile took 0.7 s at county level (zoom 7) and 0.4 s at zoom 10. With the stored
            // columns the same reads take under 0.1 s.
            //
            // The units' outlines are heavy, and at zoom 10 a tile holds about 4,600 of them: encoding them
            // was then most of the tile's cost (121 ms in all, read and encoded). Sending units under 8
            // pixels as dots and simplifying to half a pixel brings that tile to about 60 ms and halves it
            // in size. Units share their edges, so simplifying each on its own can open or overlap a seam
            // between two of them by up to that half pixel.
            //
            // The dots carry the unit's regional subbasin: the subbasin's own page keeps only its units,
            // filtering on it in the browser.
            Overview: new MapLayerOverview(MinFeatureSizePixels: 8, PointAttributes: ["RegionalSubbasinID"], UpToZoom: 12, StoredShape: MapLayerStoredShape.MapShapeColumns,
                SimplifyToleranceInTileUnits: 4)),

        new MapLayer(
            Key: MapLayerKey.LandUseBlocks,
            View: "dbo.vGeoServerLandUseBlock",
            IDColumn: "LandUseBlockID",
            GeometryColumn: "LandUseBlockGeometry",
            // Blocks change rarely: a jurisdiction uploads a new set, or someone corrects one block's
            // attributes. Either raises the layer's version, which queues a new file; until it is built
            // (about three and a half minutes for 127,000 blocks) the layer is read from the database.
            Refresh: RefreshPattern.Static,
            Serving: ServingMode.Pmtiles,
            TileAttributes: ["LandUseBlockID", "PriorityLandUseTypeID", "StormwaterJurisdictionID"],
            FeatureAttributes: ["LandUseBlockID", "PriorityLandUseTypeID", "StormwaterJurisdictionID", "PermitTypeID", "LandUseDescription"],
            PublicAttributes: null,
            MinZoom: 7,
            MaxZoom: 16,
            Filters:
            [
                Filter.IntList("ids", "LandUseBlockID"),
                Filter.Int("jurisdictionID", "StormwaterJurisdictionID"),
                Filter.IntList("jurisdictionIDs", "StormwaterJurisdictionID"),
            ],
            Access: LayerAccess.Anonymous,
            // A block with no priority land use type has never been drawn (the GeoServer layer left it out).
            Where: "[PriorityLandUseTypeID] is not null",
            // For the tiles read from the database while a file is being built. Measured 2026-12-04, 127,000
            // blocks: with the intersection test a county-level tile (zoom 7) took 3.2 s and a city-level
            // one (zoom 12) 0.76 s; comparing boxes, about 0.34 s at every zoom.
            // The dots carry the jurisdiction as well as the colour: the Land Use Block list keeps only the
            // caller's jurisdictions, filtering on it in the browser.
            Overview: new MapLayerOverview(MinFeatureSizePixels: 4, PointAttributes: ["PriorityLandUseTypeID", "StormwaterJurisdictionID"], UpToZoom: 12, CompareBoxes: true)),

        new MapLayer(
            Key: MapLayerKey.OnlandVisualTrashAssessmentAreas,
            View: "dbo.vGeoServerOnlandVisualTrashAssessmentArea",
            IDColumn: "OnlandVisualTrashAssessmentAreaID",
            GeometryColumn: "OnlandVisualTrashAssessmentAreaGeometry",
            Refresh: RefreshPattern.Live,
            Serving: ServingMode.Tiles,
            TileAttributes: ["OnlandVisualTrashAssessmentAreaID", "StormwaterJurisdictionID", "Score"],
            FeatureAttributes:
            [
                "OnlandVisualTrashAssessmentAreaID", "OnlandVisualTrashAssessmentAreaName", "StormwaterJurisdictionID",
                "StormwaterJurisdictionName", "Score", "BaselineScore", "ProgressScore",
            ],
            PublicAttributes: null,
            MinZoom: 7,
            MaxZoom: 16,
            Filters:
            [
                Filter.IntList("ids", "OnlandVisualTrashAssessmentAreaID"),
                Filter.Int("jurisdictionID", "StormwaterJurisdictionID"),
                Filter.IntList("jurisdictionIDs", "StormwaterJurisdictionID"),
            ],
            Access: LayerAccess.Anonymous,
            Overview: new MapLayerOverview(MinFeatureSizePixels: 4, PointAttributes: ["Score"], UpToZoom: 12, StoredShape: MapLayerStoredShape.MapShapeColumns)),
    ]);
}
