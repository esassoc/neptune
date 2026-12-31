-- NPT-1147: an answer inspectors can pick for a form version's Result question, in the
-- jurisdiction's own words, and the countywide result it stands for. AnswerKey stays the same
-- from one version of the form to the next; it is what a visit will store (NPT-1150).
CREATE TABLE [dbo].[SimpleVisitFormResultAnswer](
	[SimpleVisitFormResultAnswerID] [int] IDENTITY(1,1) NOT NULL CONSTRAINT [PK_SimpleVisitFormResultAnswer_SimpleVisitFormResultAnswerID] PRIMARY KEY,
	[SimpleVisitFormID] [int] NOT NULL CONSTRAINT [FK_SimpleVisitFormResultAnswer_SimpleVisitForm_SimpleVisitFormID] FOREIGN KEY REFERENCES [dbo].[SimpleVisitForm] ([SimpleVisitFormID]) ON DELETE CASCADE,
	[AnswerKey] [varchar](100) NOT NULL,
	[AnswerLabel] [nvarchar](200) NOT NULL,
	-- NULL only while the form is a draft; publishing requires every answer, active or not, to be mapped.
	[SimpleVisitResultID] [int] NULL CONSTRAINT [FK_SimpleVisitFormResultAnswer_SimpleVisitResult_SimpleVisitResultID] FOREIGN KEY REFERENCES [dbo].[SimpleVisitResult] ([SimpleVisitResultID]),
	[SortOrder] [int] NOT NULL,
	[IsActive] [bit] NOT NULL,
	CONSTRAINT [AK_SimpleVisitFormResultAnswer_SimpleVisitFormID_AnswerKey] UNIQUE ([SimpleVisitFormID], [AnswerKey])
)
