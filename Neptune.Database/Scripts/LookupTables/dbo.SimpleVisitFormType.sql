MERGE INTO dbo.SimpleVisitFormType AS Target
USING (VALUES
(1, 'SimpleAssessment', 'Simple Assessment'),
(2, 'SimpleMaintenance', 'Simple Maintenance')
)
AS Source (SimpleVisitFormTypeID, SimpleVisitFormTypeName, SimpleVisitFormTypeDisplayName)
ON Target.SimpleVisitFormTypeID = Source.SimpleVisitFormTypeID
WHEN MATCHED THEN
UPDATE SET
	SimpleVisitFormTypeName = Source.SimpleVisitFormTypeName,
	SimpleVisitFormTypeDisplayName = Source.SimpleVisitFormTypeDisplayName
WHEN NOT MATCHED BY TARGET THEN
	INSERT (SimpleVisitFormTypeID, SimpleVisitFormTypeName, SimpleVisitFormTypeDisplayName)
	VALUES (SimpleVisitFormTypeID, SimpleVisitFormTypeName, SimpleVisitFormTypeDisplayName)
WHEN NOT MATCHED BY SOURCE THEN
	DELETE;
