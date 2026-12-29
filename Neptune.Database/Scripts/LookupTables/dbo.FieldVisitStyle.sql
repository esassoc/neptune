MERGE INTO dbo.FieldVisitStyle AS Target
USING (VALUES
(1, 'Simple', 'Simple'),
(2, 'BMPTypeSpecific', 'BMP type-specific')
)
AS Source (FieldVisitStyleID, FieldVisitStyleName, FieldVisitStyleDisplayName)
ON Target.FieldVisitStyleID = Source.FieldVisitStyleID
WHEN MATCHED THEN
UPDATE SET
	FieldVisitStyleName = Source.FieldVisitStyleName,
	FieldVisitStyleDisplayName = Source.FieldVisitStyleDisplayName
WHEN NOT MATCHED BY TARGET THEN
	INSERT (FieldVisitStyleID, FieldVisitStyleName, FieldVisitStyleDisplayName)
	VALUES (FieldVisitStyleID, FieldVisitStyleName, FieldVisitStyleDisplayName)
WHEN NOT MATCHED BY SOURCE THEN
	DELETE;
