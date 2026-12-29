CREATE TABLE [dbo].[FieldVisitStyle](
	[FieldVisitStyleID] [int] NOT NULL CONSTRAINT [PK_FieldVisitStyle_FieldVisitStyleID] PRIMARY KEY,
	[FieldVisitStyleName] [varchar](100) CONSTRAINT [AK_FieldVisitStyle_FieldVisitStyleName] UNIQUE,
	[FieldVisitStyleDisplayName] [varchar](100) CONSTRAINT [AK_FieldVisitStyle_FieldVisitStyleDisplayName] UNIQUE
)
