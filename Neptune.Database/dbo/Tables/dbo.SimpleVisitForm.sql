-- NPT-1147: one version of a jurisdiction's Simple Assessment or Simple Maintenance form.
-- PublishedDate IS NULL marks the editable draft (at most one per jurisdiction and form type);
-- a published row is never changed again, so a visit can keep the version it was completed with.
CREATE TABLE [dbo].[SimpleVisitForm](
	[SimpleVisitFormID] [int] IDENTITY(1,1) NOT NULL CONSTRAINT [PK_SimpleVisitForm_SimpleVisitFormID] PRIMARY KEY,
	[StormwaterJurisdictionID] [int] NOT NULL CONSTRAINT [FK_SimpleVisitForm_StormwaterJurisdiction_StormwaterJurisdictionID] FOREIGN KEY REFERENCES [dbo].[StormwaterJurisdiction] ([StormwaterJurisdictionID]),
	[SimpleVisitFormTypeID] [int] NOT NULL CONSTRAINT [FK_SimpleVisitForm_SimpleVisitFormType_SimpleVisitFormTypeID] FOREIGN KEY REFERENCES [dbo].[SimpleVisitFormType] ([SimpleVisitFormTypeID]),
	[VersionNumber] [int] NOT NULL,
	-- The jurisdiction's name for the Result question (Simple Assessment only); NULL means "Result".
	[ResultQuestionLabel] [nvarchar](100) NULL,
	-- The jurisdiction's own fields, as a Schemoto schema (JSON).
	[CustomFieldSchema] [nvarchar](max) NOT NULL,
	[PublishedDate] [datetime] NULL,
	[PublishedPersonID] [int] NULL CONSTRAINT [FK_SimpleVisitForm_Person_PublishedPersonID_PersonID] FOREIGN KEY REFERENCES [dbo].[Person] ([PersonID]),
	[CreatePersonID] [int] NOT NULL CONSTRAINT [FK_SimpleVisitForm_Person_CreatePersonID_PersonID] FOREIGN KEY REFERENCES [dbo].[Person] ([PersonID]),
	[CreateDate] [datetime] NOT NULL,
	[UpdatePersonID] [int] NULL CONSTRAINT [FK_SimpleVisitForm_Person_UpdatePersonID_PersonID] FOREIGN KEY REFERENCES [dbo].[Person] ([PersonID]),
	[UpdateDate] [datetime] NULL,
	CONSTRAINT [AK_SimpleVisitForm_StormwaterJurisdictionID_SimpleVisitFormTypeID_VersionNumber] UNIQUE ([StormwaterJurisdictionID], [SimpleVisitFormTypeID], [VersionNumber]),
	CONSTRAINT [CK_SimpleVisitForm_VersionNumber_Positive] CHECK ([VersionNumber] > 0),
	CONSTRAINT [CK_SimpleVisitForm_PublishedDate_PublishedPersonID] CHECK (([PublishedDate] IS NULL AND [PublishedPersonID] IS NULL) OR ([PublishedDate] IS NOT NULL AND [PublishedPersonID] IS NOT NULL))
)
GO

CREATE UNIQUE INDEX [AK_SimpleVisitForm_OneDraftPerJurisdictionAndFormType] ON [dbo].[SimpleVisitForm] ([StormwaterJurisdictionID], [SimpleVisitFormTypeID]) WHERE [PublishedDate] IS NULL
