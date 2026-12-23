using Microsoft.AspNetCore.Mvc.ApplicationParts;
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
        // Made when first asked for, from the host's file store: a host that serves only the OGC endpoints
        // registers no file store and never asks for it, and a registration by type would fail its startup
        // check (Development validates every registration when the app is built).
        services.AddSingleton(provider => new MapLayerPmtilesReader(provider.GetRequiredService<IMapLayerFileStore>()));
        return services;
    }

    /// <summary>
    /// Keeps <see cref="MapLayersController"/> out of a host that references this library for something
    /// else, such as the OGC endpoints. A web project's controllers include those of every library it
    /// references, without being asked, so a host that must not serve the map's own endpoints (tiles,
    /// features with the columns the application's own maps read) has to say so.
    /// </summary>
    public static IMvcBuilder WithoutMapLayerControllers(this IMvcBuilder builder) =>
        builder.ConfigureApplicationPartManager(manager =>
        {
            var kit = typeof(MapLayersController).Assembly;
            foreach (var part in manager.ApplicationParts.OfType<AssemblyPart>().Where(x => x.Assembly == kit).ToList())
            {
                manager.ApplicationParts.Remove(part);
            }
        });
}
