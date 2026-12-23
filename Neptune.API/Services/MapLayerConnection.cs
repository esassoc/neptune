using System;

namespace Neptune.API.Services;

/// <summary>
/// NPT-1165: which connection the map-layer endpoints read the database with.
/// </summary>
public static class MapLayerConnection
{
    /// <summary>
    /// Locally the map layers share the application's connection. Anywhere else they must have their own,
    /// naming a principal that can read the map-layer views and nothing more: the endpoints are anonymous,
    /// so they are not allowed to fall back to the connection that can write. It is asked for when the map
    /// layers are first used, so a missing setting fails the map endpoints and leaves the rest of the API up.
    /// </summary>
    public static string Resolve(string mapLayerConnectionString, string databaseConnectionString, bool isDevelopment, string environmentName)
    {
        if (!string.IsNullOrWhiteSpace(mapLayerConnectionString))
        {
            return mapLayerConnectionString;
        }

        if (isDevelopment)
        {
            return databaseConnectionString;
        }

        throw new InvalidOperationException(
            $"MapLayerConnectionString is not set. Outside local development (this is '{environmentName}') the map layers need their own read-only connection; " +
            "the deploy pipeline writes it to this environment's Key Vault.");
    }
}
