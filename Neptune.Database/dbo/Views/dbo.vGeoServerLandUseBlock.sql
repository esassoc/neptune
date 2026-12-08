create view  dbo.vGeoServerLandUseBlock
as
select
	-- Synthetic, stable, unique surrogate key that cannot be mistaken for a raw LandUseBlockID.
	-- The map layer reads LandUseBlockID, not this.
	2 * LandUseBlockID - 1 as PrimaryKey,
	LandUseBlockID,
	PriorityLandUseTypeID,
	LandUseDescription,
	PermitTypeID,
	StormwaterJurisdictionID,
	LandUseBlockGeometry4326 as LandUseBlockGeometry
from dbo.LandUseBlock
GO
