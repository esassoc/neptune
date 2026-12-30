DECLARE @MigrationName VARCHAR(200);
SET @MigrationName = '047 - NPT-1147 Seed Manage Simple Visit Forms rich text'
IF NOT EXISTS(SELECT * FROM dbo.DatabaseMigration DM WHERE DM.ReleaseScriptFileName = @MigrationName)
BEGIN

    PRINT @MigrationName;

    -- NPT-1147: starter help text for the new Manage > Simple Visit Forms page. Only fills a
    -- missing or blank row, so it never overwrites an edit made in the in-page editor.
    DECLARE @Content NVARCHAR(MAX) = N'<p>Set up the forms inspectors fill in on a Simple field visit. Each jurisdiction has a Simple Assessment form and a Simple Maintenance form. Choose a jurisdiction, edit a form''s draft, preview it, then publish it. Simple visits use the published form; a jurisdiction with nothing published uses the default form.</p>';

    IF EXISTS (SELECT 1 FROM dbo.NeptunePage WHERE NeptunePageTypeID = 101)
        UPDATE dbo.NeptunePage
        SET NeptunePageContent = @Content
        WHERE NeptunePageTypeID = 101
          AND (NeptunePageContent IS NULL OR LTRIM(RTRIM(NeptunePageContent)) = '')
    ELSE
        INSERT INTO dbo.NeptunePage (NeptunePageTypeID, NeptunePageContent)
        VALUES (101, @Content)

    INSERT INTO dbo.DatabaseMigration(MigrationAuthorName, ReleaseScriptFileName, MigrationReason)
    SELECT 'Shannon Bulloch', @MigrationName, 'NPT-1147: seed help text for the new Manage Simple Visit Forms page (NeptunePageType 101)'
END
