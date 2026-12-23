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
    /// may run every stored procedure, say), or a permission granted straight to it, on the database, on
    /// any one object, or on a single column.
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
                             -- Every permission the principal holds on each object it can see, down to
                             -- single columns: a grant to update one column is still a way to change data.
                             select 1
                             from sys.objects o
                             cross apply sys.fn_my_permissions(quotename(schema_name(o.schema_id)) + '.' + quotename(o.name), 'OBJECT') p
                             where o.is_ms_shipped = 0
                               and p.permission_name in ('INSERT', 'UPDATE', 'DELETE', 'EXECUTE', 'ALTER', 'CONTROL', 'TAKE OWNERSHIP'))
                    then 1 else 0 end,
               user_name()
        """;

    /// <summary>
    /// Which connection string a host gives the kit. In local development the kit shares the
    /// application's. Anywhere else it must have its own, naming a principal that can read the map-layer
    /// views and nothing more: endpoints open to anyone never fall back to a connection that can write.
    /// Call it from inside the options delegate, so a missing setting fails the endpoints that read
    /// layers and leaves the rest of the host up.
    /// </summary>
    public static string ResolveConnectionString(string? ownConnectionString, string? applicationConnectionString, bool isDevelopment, string environmentName)
    {
        if (!string.IsNullOrWhiteSpace(ownConnectionString))
        {
            return ownConnectionString;
        }

        if (isDevelopment && !string.IsNullOrWhiteSpace(applicationConnectionString))
        {
            return applicationConnectionString;
        }

        throw new InvalidOperationException(
            $"MapLayerConnectionString is not set. Outside local development (this is '{environmentName}') the map layers need their own read-only connection.");
    }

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
