-- NPT-1165: the maps are drawn from layers the API serves, read as the map-layer identity
-- (MapLayerReader). NeptuneGeo is the password-based db_datareader user GeoServer
-- connected with; nothing connects with it any more, so drop it.
--
-- Deliberately has no DatabaseMigration guard: the script is idempotent, and it has to run
-- again after a database is restored from a backup taken before the user was dropped.
-- The server-level LOGIN [NeptuneGeo] lives in master, which a release script can't reach;
-- it is dropped by hand per environment once no database on the shared server uses it.
IF EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'NeptuneGeo' AND type = 'S')
BEGIN
    PRINT 'Dropping database user NeptuneGeo';
    DROP USER [NeptuneGeo];
END
