-- NPT-1147: one choice in a picklist. CanonicalName is what an answer stores, so it can't change
-- once a published form uses the list; a choice that is no longer offered is made inactive.
CREATE TABLE [dbo].[SimpleVisitPicklistItem](
	[SimpleVisitPicklistItemID] [int] IDENTITY(1,1) NOT NULL CONSTRAINT [PK_SimpleVisitPicklistItem_SimpleVisitPicklistItemID] PRIMARY KEY,
	[SimpleVisitPicklistID] [int] NOT NULL CONSTRAINT [FK_SimpleVisitPicklistItem_SimpleVisitPicklist_SimpleVisitPicklistID] FOREIGN KEY REFERENCES [dbo].[SimpleVisitPicklist] ([SimpleVisitPicklistID]) ON DELETE CASCADE,
	[CanonicalName] [varchar](100) NOT NULL,
	[ItemName] [nvarchar](200) NOT NULL,
	[SortOrder] [int] NOT NULL,
	[IsActive] [bit] NOT NULL,
	CONSTRAINT [AK_SimpleVisitPicklistItem_SimpleVisitPicklistID_CanonicalName] UNIQUE ([SimpleVisitPicklistID], [CanonicalName])
)
