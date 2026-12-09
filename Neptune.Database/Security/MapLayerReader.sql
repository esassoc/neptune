-- NPT-1165: read-only role for the map-layer endpoints. It may SELECT the views the map layers are
-- served from and the layer version table, and nothing else, so a mistake in a layer definition can't
-- reach other tables. Add a GRANT here whenever a view is registered as a map layer
-- (Neptune.MapLayers/Layers/NeptuneMapLayers.cs); MapLayerReaderRoleTests checks the two stay in step.
-- Membership is granted by the deploy pipeline, like db_executor.
CREATE ROLE [MapLayerReader];
GO

GRANT SELECT ON [dbo].[MapLayerVersion] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vMapLayerParcel] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vMapLayerDelineation] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vMapLayerRegionalSubbasin] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vMapLayerJurisdiction] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vMapLayerWaterQualityManagementPlan] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vMapLayerLoadGeneratingUnit] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vMapLayerLandUseBlock] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vMapLayerOnlandVisualTrashAssessmentArea] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vMapLayerTrashGeneratingUnit] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vMapLayerOCTAPrioritization] TO [MapLayerReader];
GO

GRANT SELECT ON [dbo].[vMapLayerParcelWithWaterQualityManagementPlan] TO [MapLayerReader];
