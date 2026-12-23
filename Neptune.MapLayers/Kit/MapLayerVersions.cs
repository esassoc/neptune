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
    private readonly Lock _stateLock = new();
    private volatile Dictionary<MapLayerKey, MapLayerVersion> _cache = [];

    // When the cached versions stop being used, in UTC ticks. Zero means "read again".
    private long _cacheExpiresTicks;

    // Counts calls to Invalidate, so a read that was already under way when one arrived isn't kept.
    private long _invalidations;

    public async Task<MapLayerVersion> GetAsync(MapLayerKey key, CancellationToken cancellationToken)
    {
        var all = await GetAllAsync(cancellationToken);
        return all.GetValueOrDefault(key);
    }

    /// <summary>All layers' versions, cached briefly. A layer with no row yet is at version 0.</summary>
    public async Task<IReadOnlyDictionary<MapLayerKey, MapLayerVersion>> GetAllAsync(CancellationToken cancellationToken)
    {
        if (IsFresh())
        {
            return _cache;
        }

        await _refreshLock.WaitAsync(cancellationToken);
        try
        {
            if (IsFresh())
            {
                return _cache;
            }

            var invalidationsBefore = Interlocked.Read(ref _invalidations);
            var versions = new Dictionary<MapLayerKey, MapLayerVersion>();
            await using var connection = await MapLayerConnections.OpenAsync(options.Value, cancellationToken);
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

            lock (_stateLock)
            {
                // An Invalidate that arrived while this read was under way may be for a change the read
                // was too early to see. Its result answers this caller and is not kept.
                _cache = versions;
                Interlocked.Exchange(ref _cacheExpiresTicks, Interlocked.Read(ref _invalidations) == invalidationsBefore
                    ? timeProvider.GetUtcNow().AddSeconds(options.Value.VersionCacheSeconds).UtcTicks
                    : 0);
            }

            return versions;
        }
        finally
        {
            _refreshLock.Release();
        }
    }

    /// <summary>Forgets the cached versions, so the next read sees a bump made in this process straight away.</summary>
    public void Invalidate()
    {
        lock (_stateLock)
        {
            Interlocked.Increment(ref _invalidations);
            Interlocked.Exchange(ref _cacheExpiresTicks, 0);
        }
    }

    private bool IsFresh() => timeProvider.GetUtcNow().UtcTicks < Interlocked.Read(ref _cacheExpiresTicks);

    /// <summary>
    /// Marks a layer's data as changed and returns its new version. Call it from whatever writes the data
    /// (a job, an upload, an edit endpoint), on that code's own connection: bumping is a write, and the
    /// kit's reader connection can't make it.
    /// </summary>
    public static async Task<long> BumpAsync(DbConnection connection, MapLayerKey key, DbTransaction? transaction = null,
        CancellationToken cancellationToken = default)
    {
        // Never below the seconds since 2026-12-01, around when layers started being versioned: a database restored
        // from an older backup would otherwise count back up through versions it had already served, and tile and
        // file URLs carry the version, so browsers would keep what they cached for those URLs (a PMTiles file for
        // a year). Any fixed date before the first version works; a recent one keeps the numbers small.
        const string sql = """
            declare @floor bigint = datediff_big(second, '2026-12-01', getutcdate());
            merge dbo.MapLayerVersion with (holdlock) as target
            using (select @key as MapLayerKey) as source on target.MapLayerKey = source.MapLayerKey
            when matched then update set [Version] = iif(target.[Version] + 1 > @floor, target.[Version] + 1, @floor), UpdatedAt = getutcdate()
            when not matched then insert (MapLayerKey, [Version], UpdatedAt) values (@key, @floor, getutcdate())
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

    /// <summary>The version the layer's PMTiles file was built for, read straight from the database, or null when none is recorded.</summary>
    public static async Task<long?> ReadPmtilesVersionAsync(DbConnection connection, MapLayerKey key, DbTransaction? transaction = null,
        CancellationToken cancellationToken = default)
    {
        const string sql = "select isnull((select PmtilesVersion from dbo.MapLayerVersion where MapLayerKey = @key), 0)";
        var version = await ExecuteScalarAsync(connection, transaction, sql, cancellationToken, ("@key", key.ToString()));
        return version > 0 ? version : null;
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
