CREATE TABLE [dbo].[SimpleVisitResult](
	[SimpleVisitResultID] [int] NOT NULL CONSTRAINT [PK_SimpleVisitResult_SimpleVisitResultID] PRIMARY KEY,
	[SimpleVisitResultName] [varchar](100) CONSTRAINT [AK_SimpleVisitResult_SimpleVisitResultName] UNIQUE,
	[SimpleVisitResultDisplayName] [varchar](100) CONSTRAINT [AK_SimpleVisitResult_SimpleVisitResultDisplayName] UNIQUE
)
