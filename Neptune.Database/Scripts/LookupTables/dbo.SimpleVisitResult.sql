MERGE INTO dbo.SimpleVisitResult AS Target
USING (VALUES
(1, 'Pass', 'Pass'),
(2, 'Fail', 'Fail'),
(3, 'NotAssessable', 'Not Assessable')
)
AS Source (SimpleVisitResultID, SimpleVisitResultName, SimpleVisitResultDisplayName)
ON Target.SimpleVisitResultID = Source.SimpleVisitResultID
WHEN MATCHED THEN
UPDATE SET
	SimpleVisitResultName = Source.SimpleVisitResultName,
	SimpleVisitResultDisplayName = Source.SimpleVisitResultDisplayName
WHEN NOT MATCHED BY TARGET THEN
	INSERT (SimpleVisitResultID, SimpleVisitResultName, SimpleVisitResultDisplayName)
	VALUES (SimpleVisitResultID, SimpleVisitResultName, SimpleVisitResultDisplayName)
WHEN NOT MATCHED BY SOURCE THEN
	DELETE;
