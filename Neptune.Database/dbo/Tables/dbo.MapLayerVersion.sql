-- One row per map layer (the key is the MapLayerKey enum name). Version goes up by one whenever the
-- layer's data changes; map tile URLs carry it, so every browser moves to the new tiles together.
-- PmtilesVersion is the version the layer's built PMTiles file is for; the file is used only while it
-- equals Version. A layer with no row is at version 0.
CREATE TABLE [dbo].[MapLayerVersion](
	[MapLayerVersionID] [int] IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MapLayerVersion_MapLayerVersionID] PRIMARY KEY,
	[MapLayerKey] [varchar](100) NOT NULL CONSTRAINT [AK_MapLayerVersion_MapLayerKey] UNIQUE,
	[Version] [bigint] NOT NULL,
	[PmtilesVersion] [bigint] NULL,
	[UpdatedAt] [datetime] NOT NULL
)
