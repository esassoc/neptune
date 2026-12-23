namespace Neptune.MapLayers.Layers;

/// <summary>
/// One value per map layer the API serves. The name is the layer's key in URLs
/// (<c>map-layers/{layerKey}/…</c>), in <c>dbo.MapLayerVersion</c> and, through swagger, in the SPA.
/// </summary>
public enum MapLayerKey
{
    Parcels,
    Delineations,
    RegionalSubbasins,
    Jurisdictions,
    WaterQualityManagementPlans,
    LoadGeneratingUnits,
    LandUseBlocks,
    OnlandVisualTrashAssessmentAreas,
    TrashGeneratingUnits,
    OCTAPrioritizations,
    ParcelsWithWaterQualityManagementPlans,
}
