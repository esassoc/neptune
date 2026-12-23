-- NPT-1165: one shape, a box around the county with the jurisdictions cut out of it, as the GeoServer layer
-- MaskLayers served it. Not drawn on any map: published only, through the external API's OGC endpoints
-- (Neptune.MapLayers/Layers/NeptuneOgcCollections.cs). MaskLayerID is there because every published
-- collection needs a whole-number id; the GeoServer layer had none.
create view dbo.vMapLayerMaskLayer as
select
	1 as MaskLayerID,
	geometry::UnionAggregate(Geometry4326).STEnvelope().STBuffer(1).STDifference(geometry::UnionAggregate(Geometry4326)) as MaskLayerGeometry
from dbo.StormwaterJurisdictionGeometry
GO
