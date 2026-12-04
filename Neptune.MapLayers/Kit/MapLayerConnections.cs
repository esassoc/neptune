using System.Collections.Concurrent;
using Microsoft.Data.SqlClient;

namespace Neptune.MapLayers.Kit;

/// <summary>
/// Opens the kit's database connections. When <see cref="MapLayerOptions.RequireReadOnlyConnection"/> is
/// set, a connection that signs in as a principal able to change data is refused: the map endpoints are
/// anonymous, and a misconfigured connection should fail them, not quietly serve them with write access.
///
/// The check is a tripwire for a wrong connection string, made once for each one while the process
/// lives. It is not what keeps the endpoints read-only: that is the principal's own permissions.
/// </summary>
public static class MapLayerConnections
{
    // Connection strings already found to be read-only. The check is one small query, made once each.
    private static readonly ConcurrentDictionary<string, bool> CheckedConnectionStrings = new();

    /// <summary>
    /// Returns 1 when the signed-in principal can change anything, then its name. It looks at what the
    /// principal can do, however it came by it: a fixed role, a role of the application's own (one that
    /// may run every stored procedure, say), or a permission granted straight to it, on the database or
    /// on any one object.
    /// </summary>
    public const string CanWriteSql = """
        select case when is_rolemember('db_owner') = 1 or is_rolemember('db_datawriter') = 1 or is_rolemember('db_ddladmin') = 1
                         or is_rolemember('db_securityadmin') = 1 or is_rolemember('db_accessadmin') = 1
                         or has_perms_by_name(db_name(), 'DATABASE', 'INSERT') = 1
                         or has_perms_by_name(db_name(), 'DATABASE', 'UPDATE') = 1
                         or has_perms_by_name(db_name(), 'DATABASE', 'DELETE') = 1
                         or has_perms_by_name(db_name(), 'DATABASE', 'EXECUTE') = 1
                         or has_perms_by_name(db_name(), 'DATABASE', 'ALTER') = 1
                         or exists (
                             select 1
                             from sys.objects o
                             cross apply (select quotename(schema_name(o.schema_id)) + '.' + quotename(o.name) as ObjectName) n
                             where o.is_ms_shipped = 0
                               and (has_perms_by_name(n.ObjectName, 'OBJECT', 'INSERT') = 1
                                    or has_perms_by_name(n.ObjectName, 'OBJECT', 'UPDATE') = 1
                                    or has_perms_by_name(n.ObjectName, 'OBJECT', 'DELETE') = 1
                                    or has_perms_by_name(n.ObjectName, 'OBJECT', 'EXECUTE') = 1
                                    or has_perms_by_name(n.ObjectName, 'OBJECT', 'ALTER') = 1))
                    then 1 else 0 end,
               user_name()
        """;

    public static async Task<SqlConnection> OpenAsync(MapLayerOptions options, CancellationToken cancellationToken)
    {
        var connection = new SqlConnection(options.ConnectionString);
        try
        {
            await connection.OpenAsync(cancellationToken);
            if (options.RequireReadOnlyConnection && !CheckedConnectionStrings.ContainsKey(options.ConnectionString))
            {
                await EnsureReadOnlyAsync(connection, cancellationToken);
                CheckedConnectionStrings.TryAdd(options.ConnectionString, true);
            }

            return connection;
        }
        catch
        {
            await connection.DisposeAsync();
            throw;
        }
    }

    private static async Task EnsureReadOnlyAsync(SqlConnection connection, CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = CanWriteSql;
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        await reader.ReadAsync(cancellationToken);
        if (reader.GetInt32(0) == 1)
        {
            throw new InvalidOperationException(
                $"The map-layer connection signs in to the database as '{reader.GetString(1)}', which can change data " +
                "or run stored procedures. It must sign in as a principal that can only read the map-layer views (the MapLayerReader role).");
        }
    }
}
