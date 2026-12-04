using System;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Neptune.API.Services;

namespace Neptune.Tests;

/// <summary>
/// Which connection the anonymous map-layer endpoints read with: their own wherever one is configured, the
/// application's only in local development, and never the application's anywhere else.
/// </summary>
[TestClass]
public class MapLayerConnectionTests
{
    private const string Application = "Server=app;Database=Neptune;";
    private const string MapLayers = "Server=app;Database=Neptune;User Id=reader;";

    [TestMethod]
    public void UsesItsOwnConnectionWhenThereIsOne()
    {
        Assert.AreEqual(MapLayers, MapLayerConnection.Resolve(MapLayers, Application, isDevelopment: false, "Production"));
        Assert.AreEqual(MapLayers, MapLayerConnection.Resolve(MapLayers, Application, isDevelopment: true, "Development"));
    }

    [TestMethod]
    public void SharesTheApplicationsConnectionInDevelopment()
    {
        Assert.AreEqual(Application, MapLayerConnection.Resolve(null, Application, isDevelopment: true, "Development"));
        Assert.AreEqual(Application, MapLayerConnection.Resolve("  ", Application, isDevelopment: true, "Development"));
    }

    [TestMethod]
    [DataRow("Staging")]
    [DataRow("Production")]
    public void RefusesToFallBackOutsideDevelopment(string environmentName)
    {
        var exception = Assert.ThrowsExactly<InvalidOperationException>(() => MapLayerConnection.Resolve(null, Application, isDevelopment: false, environmentName));
        StringAssert.Contains(exception.Message, "MapLayerConnectionString");
        StringAssert.Contains(exception.Message, environmentName);
    }
}
