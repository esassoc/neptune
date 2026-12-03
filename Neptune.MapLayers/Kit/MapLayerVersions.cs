using System.Data;
using System.Data.Common;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Options;
using Neptune.MapLayers.Layers;

namespace Neptune.MapLayers.Kit;

/// <summary>A layer's data version, and the version its PMTiles file (if any) was built for.</summary>
public readonly record struct MapLayerVersion(long Version, long? PmtilesVersion)
{
    /// <summary>True when a PMTiles file exists for the data as it is now.</summary>
    public bool HasCurrentPmtiles => PmtilesVersion.HasValue && PmtilesVersion.Value == Version;
}

/// <summary>
/// Reads and bumps <c>dbo.MapLayerVersion</c>. The version lives in the database, not in memory, so it
/// survives restarts and every process serving the layers agrees on it.
/// </summary>
public sealed class MapLayerVersions(IOptions<MapLayerOptions> options, TimeProvider timeProvider)
{
    private readonly SemaphoreSlim _refreshLock = new(1, 1);
    private Dictionary<MapLayerKey, MapLayerVersion> _cache = [];
    private DateTimeOffset _cacheExpires = DateTimeOffset.MinValue;

    public async Task<MapLayerVersion> GetAsync(MapLayerKey key, CancellationToken cancellationToken)
    {
        var all = await GetAllAsync(cancellationToken);
        return all.GetValueOrDefault(key);
    }

    /// <summary>All layers' versions, cached briefly. A layer with no row yet is at version 0.</summary>
    public async Task<IReadOnlyDictionary<MapLayerKey, MapLayerVersion>> GetAllAsync(CancellationToken cancellationToken)
    {
        if (timeProvider.GetUtcNow() < _cacheExpires)
        {
            return _cache;
        }

        await _refreshLock.WaitAsync(cancellationToken);
        try
        {
            if (timeProvider.GetUtcNow() < _cacheExpires)
            {
                return _cache;
            }

            var versions = new Dictionary<MapLayerKey, MapLayerVersion>();
            await using var connection = new SqlConnection(options.Value.ConnectionString);
            await connection.OpenAsync(cancellationToken);
            await using var command = connection.CreateCommand();
            command.CommandText = "select MapLayerKey, [Version], PmtilesVersion from dbo.MapLayerVersion";
            command.CommandTimeout = options.Value.CommandTimeoutSeconds;
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                if (Enum.TryParse<MapLayerKey>(reader.GetString(0), out var key))
                {
                    versions[key] = new MapLayerVersion(reader.GetInt64(1), reader.IsDBNull(2) ? null : reader.GetInt64(2));
                }
            }

            _cache = versions;
            _cacheExpires = timeProvider.GetUtcNow().AddSeconds(options.Value.VersionCacheSeconds);
            return _cache;
        }
        finally
        {
            _refreshLock.Release();
        }
    }

    /// <summary>Forgets the cached versions, so the next read sees a bump made in this process straight away.</summary>
    public void Invalidate() => _cacheExpires = DateTimeOffset.MinValue;

    /// <summary>
    /// Marks a layer's data as changed and returns its new version. Call it from whatever writes the data
    /// (a job, an upload, an edit endpoint), on that code's own connection: bumping is a write, and the
    /// kit's reader connection can't make it.
    /// </summary>
    public static async Task<long> BumpAsync(DbConnection connection, MapLayerKey key, DbTransaction? transaction = null,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            merge dbo.MapLayerVersion with (holdlock) as target
            using (select @key as MapLayerKey) as source on target.MapLayerKey = source.MapLayerKey
            when matched then update set [Version] = target.[Version] + 1, UpdatedAt = getutcdate()
            when not matched then insert (MapLayerKey, [Version], UpdatedAt) values (@key, 1, getutcdate())
            output inserted.[Version];
            """;
        return await ExecuteScalarAsync(connection, transaction, sql, cancellationToken, ("@key", key.ToString()));
    }

    /// <summary>Records that a PMTiles file now exists for <paramref name="version"/> of a layer.</summary>
    public static async Task RecordPmtilesBuiltAsync(DbConnection connection, MapLayerKey key, long version,
        DbTransaction? transaction = null, CancellationToken cancellationToken = default)
    {
        const string sql = """
            merge dbo.MapLayerVersion with (holdlock) as target
            using (select @key as MapLayerKey) as source on target.MapLayerKey = source.MapLayerKey
            when matched then update set PmtilesVersion = @version, UpdatedAt = getutcdate()
            when not matched then insert (MapLayerKey, [Version], PmtilesVersion, UpdatedAt) values (@key, @version, @version, getutcdate())
            output inserted.[Version];
            """;
        await ExecuteScalarAsync(connection, transaction, sql, cancellationToken, ("@key", key.ToString()), ("@version", version));
    }

    /// <summary>The layer's current version read straight from the database, bypassing the cache.</summary>
    public static async Task<long> ReadCurrentAsync(DbConnection connection, MapLayerKey key, DbTransaction? transaction = null,
        CancellationToken cancellationToken = default)
    {
        const string sql = "select isnull((select [Version] from dbo.MapLayerVersion where MapLayerKey = @key), 0)";
        return await ExecuteScalarAsync(connection, transaction, sql, cancellationToken, ("@key", key.ToString()));
    }

    private static async Task<long> ExecuteScalarAsync(DbConnection connection, DbTransaction? transaction, string sql,
        CancellationToken cancellationToken, params (string Name, object Value)[] parameters)
    {
        var openedHere = connection.State != ConnectionState.Open;
        if (openedHere)
        {
            await connection.OpenAsync(cancellationToken);
        }

        try
        {
            await using var command = connection.CreateCommand();
            command.CommandText = sql;
            command.Transaction = transaction;
            foreach (var (name, value) in parameters)
            {
                var parameter = command.CreateParameter();
                parameter.ParameterName = name;
                parameter.Value = value;
                command.Parameters.Add(parameter);
            }

            return Convert.ToInt64(await command.ExecuteScalarAsync(cancellationToken));
        }
        finally
        {
            if (openedHere)
            {
                await connection.CloseAsync();
            }
        }
    }
}
