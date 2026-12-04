using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Neptune.MapLayers.Layers;

namespace Neptune.MapLayers.Kit;

public static class MapLayerServiceCollectionExtensions
{
    /// <summary>
    /// Registers the map-layer services. The host still has to add this assembly as an MVC application
    /// part (so <see cref="MapLayersController"/> is found) and register an <see cref="IMapLayerFileStore"/>.
    /// </summary>
    public static IServiceCollection AddMapLayers(this IServiceCollection services, Action<MapLayerOptions> configure)
    {
        services.Configure(configure);
        services.TryAddSingleton(TimeProvider.System);
        services.AddSingleton(NeptuneMapLayers.CreateRegistry());
        services.AddSingleton<MapLayerVersions>();
        services.AddSingleton<MapLayerReader>();
        services.AddSingleton<MapLayerTileCache>();
        return services;
    }
}
