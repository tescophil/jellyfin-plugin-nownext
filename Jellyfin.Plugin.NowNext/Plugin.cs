using Jellyfin.Plugin.NowNext.Configuration;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;

namespace Jellyfin.Plugin.NowNext;

/// <summary>
/// Now and Next: a channel-surfing mini guide for Live TV in the Jellyfin web client.
/// </summary>
public class Plugin : BasePlugin<PluginConfiguration>, IHasWebPages
{
    private readonly IApplicationPaths _applicationPaths;

    public Plugin(IApplicationPaths applicationPaths, IXmlSerializer xmlSerializer)
        : base(applicationPaths, xmlSerializer)
    {
        _applicationPaths = applicationPaths;
        Instance = this;
    }

    public static Plugin? Instance { get; private set; }

    public override string Name => "Now and Next";

    public override Guid Id => Guid.Parse("a475b6eb-6238-46b0-8858-fd59852fed09");

    public override string Description => "Adds a now and next mini guide for channel surfing while watching Live TV.";

    public IEnumerable<PluginPageInfo> GetPages()
    {
        return
        [
            new PluginPageInfo
            {
                Name = Name,
                EmbeddedResourcePath = GetType().Namespace + ".Configuration.configPage.html"
            }
        ];
    }

    public override void OnUninstalling()
    {
        ScriptInjector.Remove(_applicationPaths.WebPath, null);
        base.OnUninstalling();
    }
}
