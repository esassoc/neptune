-- NPT-1165: read-only role for the map-layer endpoints. It may SELECT the views the map layers are
-- served from and the layer version table, and nothing else, so a mistake in a layer definition can't
-- reach other tables. Add a GRANT here whenever a view is registered as a map layer
-- (Neptune.MapLayers/Layers/NeptuneMapLayers.cs); MapLayerReaderRoleTests checks the two stay in step.
-- Membership is granted by the deploy pipeline, like db_executor.
CREATE ROLE [MapLayerReader];
GO

GRANT SELECT ON [dbo].[MapLayerVersion] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vGeoServerParcel] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vGeoServerDelineation] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vGeoServerRegionalSubbasin] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vGeoServerJurisdiction] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vGeoServerWaterQualityManagementPlan] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vGeoServerLoadGeneratingUnit] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vGeoServerLandUseBlock] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vGeoServerOnlandVisualTrashAssessmentArea] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vGeoServerTrashGeneratingUnit] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vGeoServerOCTAPrioritization] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vMapLayerParcelWithWaterQualityManagementPlan] TO [MapLayerReader];
