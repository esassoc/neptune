-- NPT-1165: the watersheds, with the fields the GeoServer layer Watersheds served. Not drawn on any map:
-- published only, through the external API's OGC endpoints (Neptune.MapLayers/Layers/NeptuneOgcCollections.cs).
create view dbo.vMapLayerWatershed as
select
	WatershedID,
	WatershedName,
	WatershedGeometry4326 as WatershedGeometry
from dbo.Watershed
GO
