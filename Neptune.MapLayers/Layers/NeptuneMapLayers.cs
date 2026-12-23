using Neptune.MapLayers.Kit;

namespace Neptune.MapLayers.Layers;

/// <summary>
/// Neptune's map layers. Every layer here is readable without signing in, so its
/// <see cref="MapLayer.TileAttributes"/> are public: keep them to ids and the values a style needs, and
/// have the list reviewed in the pull request that adds or changes a layer.
///
/// <see cref="MapLayer.PublicAttributes"/> are what the external API's OGC endpoints publish for outside
/// GIS users. They are the fields the GeoServer layer of the same data served, which those users still
/// read; <see cref="NeptuneOgcCollections"/> holds the GeoServer layers that no map draws. A layer whose rows
/// belong to a jurisdiction names its jurisdiction column as <see cref="MapLayer.PublicScopeColumn"/>, so each
/// API key reads only its person's jurisdictions there; the rest are read whole.
/// </summary>
public static class NeptuneMapLayers
{
    public static MapLayerRegistry CreateRegistry() => new(
    [
        new MapLayer(
            Key: MapLayerKey.Parcels,
            View: "dbo.vMapLayerParcel",
            IDColumn: "ParcelID",
            GeometryColumn: "ParcelGeometry",
            Refresh: RefreshPattern.Static,
            Serving: ServingMode.Pmtiles,
            TileAttributes: ["ParcelID", "ParcelNumber"],
            // No address: this layer is readable without signing in. The pages that list a clicked parcel's
            // address read it from the signed-in parcel endpoint (GET parcels/{parcelID}).
            FeatureAttributes: ["ParcelID", "ParcelNumber", "ParcelArea"],
            // The GeoServer layer's fields, except the address and zip code (see above).
            PublicAttributes: ["ParcelID", "ParcelNumber", "ParcelArea", "WQMPCount"],
            // Measured 2026-12-02: a zoom-12 tile in the densest area holds over 20,000 parcels (1.4 MB,
            // 0.9 s from the database). From zoom 13 a tile is about 100 KB and 70 ms.
            MinZoom: 13,
            MaxZoom: 16,
            Filters: [Filter.IntList("ids", "ParcelID")],
            Access: LayerAccess.Anonymous),

        new MapLayer(
            Key: MapLayerKey.Delineations,
            View: "dbo.vMapLayerDelineation",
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
            PublicAttributes:
            [
                "PrimaryKey", "DelineationID", "WaterQualityManagementPlanID", "DelineationType", "TreatmentBMPID", "StormwaterJurisdictionID",
                "TreatmentBMPName", "OrganizationName", "DelineationStatus", "IsAnalyzedInModelingModule",
            ],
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
            Overview: new MapLayerOverview(MinFeatureSizePixels: 4, PointAttributes: ["DelineationType", "DelineationStatus", "IsAnalyzedInModelingModule"], UpToZoom: 12),
            // Outside consumers read only their own jurisdictions' rows (the external API's OGC endpoints).
            PublicScopeColumn: "StormwaterJurisdictionID"),

        new MapLayer(
            Key: MapLayerKey.RegionalSubbasins,
            View: "dbo.vMapLayerRegionalSubbasin",
            IDColumn: "RegionalSubbasinID",
            GeometryColumn: "CatchmentGeometry",
            Refresh: RefreshPattern.Static,
            Serving: ServingMode.Pmtiles,
            TileAttributes: ["RegionalSubbasinID"],
            FeatureAttributes: ["RegionalSubbasinID", "OCSurveyCatchmentID", "OCSurveyDownstreamCatchmentID", "DrainID", "Watershed"],
            PublicAttributes: ["RegionalSubbasinID", "OCSurveyCatchmentID", "OCSurveyDownstreamCatchmentID", "DrainID", "Watershed", "Area"],
            // The outlines are drawn from zoom 12 (the old style hid them above 1:75,000).
            MinZoom: 11,
            MaxZoom: 16,
            Filters: [Filter.IntList("ids", "RegionalSubbasinID")],
            Access: LayerAccess.Anonymous),

        new MapLayer(
            Key: MapLayerKey.Jurisdictions,
            View: "dbo.vMapLayerJurisdiction",
            IDColumn: "StormwaterJurisdictionID",
            GeometryColumn: "StormwaterJurisdictionGeometry",
            Refresh: RefreshPattern.Static,
            Serving: ServingMode.Pmtiles,
            TileAttributes: ["StormwaterJurisdictionID"],
            FeatureAttributes: ["StormwaterJurisdictionID", "OrganizationID"],
            PublicAttributes: ["StormwaterJurisdictionID", "OrganizationID", "StateProvinceID"],
            MinZoom: 6,
            MaxZoom: 14,
            Filters: [Filter.IntList("ids", "StormwaterJurisdictionID")],
            Access: LayerAccess.Anonymous),

        new MapLayer(
            Key: MapLayerKey.WaterQualityManagementPlans,
            View: "dbo.vMapLayerWaterQualityManagementPlan",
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
            PublicAttributes:
            [
                "PrimaryKey", "WaterQualityManagementPlanID", "StormwaterJurisdictionID", "OrganizationName", "TrashCaptureEffectiveness",
                "TrashCaptureStatusTypeDisplayName", "TrashCaptureStatusTypeID", "TrashCaptureStatusTypeColorCode",
            ],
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
            Overview: new MapLayerOverview(MinFeatureSizePixels: 4, PointAttributes: ["TrashCaptureStatusTypeID", "StormwaterJurisdictionID"], UpToZoom: 12),
            // Outside consumers read only their own jurisdictions' rows (the external API's OGC endpoints).
            PublicScopeColumn: "StormwaterJurisdictionID"),

        new MapLayer(
            Key: MapLayerKey.LoadGeneratingUnits,
            View: "dbo.vMapLayerLoadGeneratingUnit",
            IDColumn: "LoadGeneratingUnitID",
            GeometryColumn: "LoadGeneratingUnitGeometry4326",
            // Rebuilt by the load generating unit refresh job, which raises the layer's version when it ends.
            Refresh: RefreshPattern.Batch,
            Serving: ServingMode.Tiles,
            TileAttributes: ["LoadGeneratingUnitID", "RegionalSubbasinID"],
            FeatureAttributes: ["LoadGeneratingUnitID", "RegionalSubbasinID", "ModelBasinID", "DelineationID", "WaterQualityManagementPlanID"],
            PublicAttributes:
            [
                "LoadGeneratingUnitID", "ModelBasinID", "RegionalSubbasinID", "DelineationID", "WaterQualityManagementPlanID", "IsEmptyResponseFromHRUService",
                "DateHRURequested",
            ],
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
            View: "dbo.vMapLayerLandUseBlock",
            IDColumn: "LandUseBlockID",
            GeometryColumn: "LandUseBlockGeometry",
            // Blocks change rarely: a jurisdiction uploads a new set, or someone corrects one block's
            // attributes. Either raises the layer's version, which queues a new file; until it is built
            // (about three and a half minutes for 127,000 blocks) the layer is read from the database.
            Refresh: RefreshPattern.Static,
            Serving: ServingMode.Pmtiles,
            // PermitTypeID is for the trash map's Permit Types overlay, a second way of colouring the blocks.
            TileAttributes: ["LandUseBlockID", "PriorityLandUseTypeID", "StormwaterJurisdictionID", "PermitTypeID"],
            FeatureAttributes: ["LandUseBlockID", "PriorityLandUseTypeID", "StormwaterJurisdictionID", "PermitTypeID", "LandUseDescription"],
            PublicAttributes: ["PrimaryKey", "LandUseBlockID", "PriorityLandUseTypeID", "LandUseDescription", "PermitTypeID", "StormwaterJurisdictionID"],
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
            // The dots carry the jurisdiction as well as what colours them: the Land Use Block list keeps
            // only the caller's jurisdictions, filtering on it in the browser.
            Overview: new MapLayerOverview(MinFeatureSizePixels: 4, PointAttributes: ["PriorityLandUseTypeID", "StormwaterJurisdictionID", "PermitTypeID"], UpToZoom: 12,
                CompareBoxes: true),
            // Outside consumers read only their own jurisdictions' rows (the external API's OGC endpoints).
            PublicScopeColumn: "StormwaterJurisdictionID"),

        new MapLayer(
            Key: MapLayerKey.OnlandVisualTrashAssessmentAreas,
            View: "dbo.vMapLayerOnlandVisualTrashAssessmentArea",
            IDColumn: "OnlandVisualTrashAssessmentAreaID",
            GeometryColumn: "OnlandVisualTrashAssessmentAreaGeometry",
            Refresh: RefreshPattern.Live,
            Serving: ServingMode.Tiles,
            // Three scores, because the trash map can colour the areas by any of them: the most recently
            // completed assessment's, the area's baseline, or its progress score.
            TileAttributes: ["OnlandVisualTrashAssessmentAreaID", "StormwaterJurisdictionID", "Score", "BaselineScore", "ProgressScore"],
            FeatureAttributes:
            [
                "OnlandVisualTrashAssessmentAreaID", "OnlandVisualTrashAssessmentAreaName", "StormwaterJurisdictionID",
                "StormwaterJurisdictionName", "Score", "BaselineScore", "ProgressScore",
            ],
            PublicAttributes:
            [
                "OnlandVisualTrashAssessmentAreaID", "OnlandVisualTrashAssessmentAreaName", "StormwaterJurisdictionID", "StormwaterJurisdictionName",
                "Score", "BaselineScore", "ProgressScore", "OnlandVisualTrashAssessmentID", "CompletedDate", "IsProgressAssessment",
            ],
            MinZoom: 7,
            MaxZoom: 16,
            Filters:
            [
                Filter.IntList("ids", "OnlandVisualTrashAssessmentAreaID"),
                Filter.Int("jurisdictionID", "StormwaterJurisdictionID"),
                Filter.IntList("jurisdictionIDs", "StormwaterJurisdictionID"),
            ],
            Access: LayerAccess.Anonymous,
            // The dots carry the jurisdiction too: the trash map shows one jurisdiction's areas, filtering on
            // it in the browser.
            Overview: new MapLayerOverview(MinFeatureSizePixels: 4, PointAttributes: ["Score", "BaselineScore", "ProgressScore", "StormwaterJurisdictionID"], UpToZoom: 12,
                StoredShape: MapLayerStoredShape.MapShapeColumns),
            // Outside consumers read only their own jurisdictions' rows (the external API's OGC endpoints).
            PublicScopeColumn: "StormwaterJurisdictionID"),

        new MapLayer(
            Key: MapLayerKey.TrashGeneratingUnits,
            View: "dbo.vMapLayerTrashGeneratingUnit",
            IDColumn: "TrashGeneratingUnitID",
            GeometryColumn: "TrashGeneratingUnitGeometry",
            // The shapes are rebuilt nightly. What colours them is read through a view over tables people
            // edit all day, so those saves raise the layer's version as well (MapLayerVersionBumps).
            Refresh: RefreshPattern.Batch,
            Serving: ServingMode.Tiles,
            // What the trash map's three ways of colouring the units read: priority land use, trash capture
            // and assessment score for the area-based results; the two loading rates for the load-based ones.
            TileAttributes:
            [
                "TrashGeneratingUnitID", "StormwaterJurisdictionID", "IsPriorityLandUse", "TrashCaptureStatus", "AssessmentScore",
                "CurrentLoadingRate", "LoadingRateDelta",
            ],
            FeatureAttributes:
            [
                "TrashGeneratingUnitID", "StormwaterJurisdictionID", "LandUseBlockID", "IsPriorityLandUse", "TrashCaptureStatus",
                "TrashCaptureStatusSortOrder", "AssessmentScore", "CurrentLoadingRate", "LoadingRateDelta",
            ],
            PublicAttributes:
            [
                "TrashGeneratingUnitID", "TreatmentBMPID", "TreatmentBMPName", "StormwaterJurisdictionID", "OrganizationID", "OrganizationName",
                "PriorityLandUseTypeDisplayName", "PriorityLandUseTypeID", "CurrentLoadingRate", "ProgressLoadingRate", "LoadingRateDelta", "LandUseBlockID",
                "TrashCaptureStatus", "TrashCaptureStatusSortOrder", "AssessmentScore", "IsPriorityLandUse",
            ],
            MinZoom: 7,
            MaxZoom: 16,
            Filters:
            [
                Filter.IntList("ids", "TrashGeneratingUnitID"),
                Filter.Int("jurisdictionID", "StormwaterJurisdictionID"),
            ],
            Access: LayerAccess.Anonymous,
            // Measured 2026-12-05, 150,000 units read through a view of fifteen joined tables: asking which
            // units intersect a tile took 0.14 s at city level (zoom 12) and about 4 s at county level.
            // With the stored columns a zoomed-out tile compares numbers and measures nothing: a first read
            // then takes 0.8 to 1.3 s at zooms 8 to 12, most of it the view's joins, and a cached tile a
            // few milliseconds. GeoServer drew the same tiles in 25 s (zoom 8), 6.7 s (zoom 10) and 1.1 s
            // (zoom 12), from a different SQL Server instance, so the comparison is approximate.
            //
            // The dots carry everything the three styles colour by, and the jurisdiction the trash map
            // filters on. The county has about 200 distinct combinations of those, so dots on one spot
            // still merge.
            Overview: new MapLayerOverview(MinFeatureSizePixels: 4,
                PointAttributes: ["StormwaterJurisdictionID", "IsPriorityLandUse", "TrashCaptureStatus", "AssessmentScore", "CurrentLoadingRate", "LoadingRateDelta"],
                UpToZoom: 12, StoredShape: MapLayerStoredShape.MapShapeColumns),
            // Outside consumers read only their own jurisdictions' rows (the external API's OGC endpoints).
            PublicScopeColumn: "StormwaterJurisdictionID"),

        new MapLayer(
            Key: MapLayerKey.OCTAPrioritizations,
            View: "dbo.vMapLayerOCTAPrioritization",
            IDColumn: "OCTAPrioritizationID",
            GeometryColumn: "OCTAPrioritizationGeometry",
            // The catchments and their scores come from the County's GIS server and change only when an
            // administrator runs the refresh, which raises the layer's version and queues a new file.
            Refresh: RefreshPattern.Static,
            Serving: ServingMode.Pmtiles,
            // The four scores the planning maps can colour a catchment by.
            TileAttributes:
            [
                "OCTAPrioritizationID", "TransportationNexusScore", "LandUseBasedWaterQualityNeedScore", "ReceivingWaterScore",
                "StrategicallyEffectiveAreaScore",
            ],
            // What the popup on a clicked catchment shows.
            FeatureAttributes:
            [
                "OCTAPrioritizationID", "OCTAPrioritizationKey", "CatchIDN", "Watershed", "TransportationNexusScore",
                "LandUseBasedWaterQualityNeedScore", "ReceivingWaterScore", "StrategicallyEffectiveAreaScore",
                "PC_BAC_PCT", "PC_MET_PCT", "PC_NUT_PCT", "PC_TSS_PCT", "PC_VOL_PCT",
            ],
            // The same columns, which are the GeoServer layer's.
            PublicAttributes:
            [
                "OCTAPrioritizationID", "OCTAPrioritizationKey", "CatchIDN", "Watershed", "TransportationNexusScore",
                "LandUseBasedWaterQualityNeedScore", "ReceivingWaterScore", "StrategicallyEffectiveAreaScore",
                "PC_BAC_PCT", "PC_MET_PCT", "PC_NUT_PCT", "PC_TSS_PCT", "PC_VOL_PCT",
            ],
            MinZoom: 7,
            MaxZoom: 14,
            Filters: [Filter.IntList("ids", "OCTAPrioritizationID")],
            Access: LayerAccess.Anonymous),

        new MapLayer(
            Key: MapLayerKey.ParcelsWithWaterQualityManagementPlans,
            // The parcels a Water Quality Management Plan covers, which the trash assessment maps shade.
            // Which parcels those are changes whenever a plan's parcels are edited, so they can't come
            // from the Parcels file, which is rebuilt only when the County's parcels are synced.
            //
            // Measured 2026-12-05 with 25,000 such parcels among 980,000: read from vMapLayerParcel with
            // "count above zero", a first read of a tile took about a second at every zoom, because that view
            // counts every parcel's plans first. This view joins to the plans' parcels instead: about 0.2 s,
            // and up to 0.5 s for the densest zoom-13 tile (100 KB).
            View: "dbo.vMapLayerParcelWithWaterQualityManagementPlan",
            IDColumn: "ParcelID",
            GeometryColumn: "ParcelGeometry",
            Refresh: RefreshPattern.Live,
            Serving: ServingMode.Tiles,
            TileAttributes: ["ParcelID"],
            FeatureAttributes: ["ParcelID", "ParcelNumber", "WQMPCount"],
            PublicAttributes: null,
            // The same zooms as Parcels, which this layer is drawn over.
            MinZoom: 13,
            MaxZoom: 16,
            Filters: [Filter.IntList("ids", "ParcelID")],
            Access: LayerAccess.Anonymous),
    ]);
}
