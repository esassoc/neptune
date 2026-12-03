using System.Collections.Concurrent;
using Microsoft.Data.SqlClient;

namespace Neptune.MapLayers.Kit;

/// <summary>
/// Opens the kit's database connections. When <see cref="MapLayerOptions.RequireReadOnlyConnection"/> is
/// set, a connection that signs in as a principal able to change data is refused: the map endpoints are
/// anonymous, and a misconfigured connection should fail them, not quietly serve them with write access.
/// </summary>
public static class MapLayerConnections
{
    // Connection strings already found to be read-only. The check is one small query, made once each.
    private static readonly ConcurrentDictionary<string, bool> CheckedConnectionStrings = new();

    /// <summary>Returns 1 when the signed-in principal holds a role that can change data or grant access, then its name.</summary>
    public const string CanWriteSql = """
        select case when is_rolemember('db_owner') = 1 or is_rolemember('db_datawriter') = 1 or is_rolemember('db_ddladmin') = 1
                         or is_rolemember('db_securityadmin') = 1 or is_rolemember('db_accessadmin') = 1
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
                $"The map-layer connection signs in to the database as '{reader.GetString(1)}', which can change data. " +
                "It must sign in as a principal that can only read the map-layer views (the MapLayerReader role).");
        }
    }
}
