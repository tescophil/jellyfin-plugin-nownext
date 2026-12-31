using MediaBrowser.Controller;
using MediaBrowser.Controller.Plugins;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;

namespace Jellyfin.Plugin.NowNext;

public class PluginServiceRegistrator : IPluginServiceRegistrator
{
    public void RegisterServices(IServiceCollection serviceCollection, IServerApplicationHost applicationHost)
    {
        serviceCollection.AddHostedService<ScriptInjector>();
        serviceCollection.AddSingleton<GuideCategories>();
        serviceCollection.Configure<MvcOptions>(options => options.Filters.Add(new LiveStreamWatcher()));
    }
}
