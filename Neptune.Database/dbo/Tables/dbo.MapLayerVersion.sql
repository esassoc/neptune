-- One row per map layer (the key is the MapLayerKey enum name). Version goes up whenever the layer's
-- data changes; map tile URLs carry it, so every browser moves to the new tiles together. A new version is
-- never below the seconds since 2026-12-01, so a database restored from an older backup doesn't reuse versions
-- it already served.
-- PmtilesVersion is the version the layer's built PMTiles file is for; the file is used only while it
-- equals Version. A layer with no row is at version 0.
CREATE TABLE [dbo].[MapLayerVersion](
	[MapLayerVersionID] [int] IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MapLayerVersion_MapLayerVersionID] PRIMARY KEY,
	[MapLayerKey] [varchar](100) NOT NULL CONSTRAINT [AK_MapLayerVersion_MapLayerKey] UNIQUE,
	[Version] [bigint] NOT NULL,
	[PmtilesVersion] [bigint] NULL,
	[UpdatedAt] [datetime] NOT NULL
)
