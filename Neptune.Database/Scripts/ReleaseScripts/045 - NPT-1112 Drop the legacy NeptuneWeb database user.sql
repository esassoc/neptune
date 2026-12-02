-- NPT-1112: the API, ExternalAPI and OverlayAPI connect as the neptune-<env>-identity
-- managed identity. NeptuneWeb is the password-based db_owner user they used before; nothing
-- connects with it any more, so drop it.
--
-- Deliberately has no DatabaseMigration guard: the script is idempotent, and it has to run
-- again after a database is restored from a backup taken before the user was dropped.
-- The server-level LOGIN [NeptuneWeb] lives in master, which a release script can't reach;
-- it is dropped by hand per environment once no database on the shared server uses it.
IF EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'NeptuneWeb' AND type = 'S')
BEGIN
    PRINT 'Dropping legacy database user NeptuneWeb';
    DROP USER [NeptuneWeb];
END
