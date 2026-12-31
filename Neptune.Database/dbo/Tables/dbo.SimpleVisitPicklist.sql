-- NPT-1147: a jurisdiction's list of choices for picklist fields on its Simple Visit Forms.
-- A form's schema refers to the list by CanonicalName.
CREATE TABLE [dbo].[SimpleVisitPicklist](
	[SimpleVisitPicklistID] [int] IDENTITY(1,1) NOT NULL CONSTRAINT [PK_SimpleVisitPicklist_SimpleVisitPicklistID] PRIMARY KEY,
	[StormwaterJurisdictionID] [int] NOT NULL CONSTRAINT [FK_SimpleVisitPicklist_StormwaterJurisdiction_StormwaterJurisdictionID] FOREIGN KEY REFERENCES [dbo].[StormwaterJurisdiction] ([StormwaterJurisdictionID]),
	[CanonicalName] [varchar](100) NOT NULL,
	[PicklistName] [nvarchar](200) NOT NULL,
	[CreatePersonID] [int] NOT NULL CONSTRAINT [FK_SimpleVisitPicklist_Person_CreatePersonID_PersonID] FOREIGN KEY REFERENCES [dbo].[Person] ([PersonID]),
	[CreateDate] [datetime] NOT NULL,
	[UpdatePersonID] [int] NULL CONSTRAINT [FK_SimpleVisitPicklist_Person_UpdatePersonID_PersonID] FOREIGN KEY REFERENCES [dbo].[Person] ([PersonID]),
	[UpdateDate] [datetime] NULL,
	CONSTRAINT [AK_SimpleVisitPicklist_StormwaterJurisdictionID_CanonicalName] UNIQUE ([StormwaterJurisdictionID], [CanonicalName]),
	CONSTRAINT [AK_SimpleVisitPicklist_StormwaterJurisdictionID_PicklistName] UNIQUE ([StormwaterJurisdictionID], [PicklistName])
)
