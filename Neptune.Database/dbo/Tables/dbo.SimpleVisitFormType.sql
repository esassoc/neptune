CREATE TABLE [dbo].[SimpleVisitFormType](
	[SimpleVisitFormTypeID] [int] NOT NULL CONSTRAINT [PK_SimpleVisitFormType_SimpleVisitFormTypeID] PRIMARY KEY,
	[SimpleVisitFormTypeName] [varchar](100) CONSTRAINT [AK_SimpleVisitFormType_SimpleVisitFormTypeName] UNIQUE,
	[SimpleVisitFormTypeDisplayName] [varchar](100) CONSTRAINT [AK_SimpleVisitFormType_SimpleVisitFormTypeDisplayName] UNIQUE
)
