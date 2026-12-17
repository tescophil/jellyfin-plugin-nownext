using MediaBrowser.Model.Plugins;

namespace Jellyfin.Plugin.NowNext.Configuration;

public class PluginConfiguration : BasePluginConfiguration
{
    /// <summary>Seconds of inactivity before the banner hides (0 = never).</summary>
    public int AutoHideSeconds { get; set; } = 8;

    /// <summary>Show the banner briefly whenever the channel changes.</summary>
    public bool ShowOnChannelChange { get; set; } = true;

    /// <summary>Let the Up and Down arrow keys open the banner while Live TV is playing.</summary>
    public bool ArrowKeysOpenBanner { get; set; } = true;

    /// <summary>Show the small on-screen "Now and Next" button for mouse and touch users.</summary>
    public bool ShowGuideButton { get; set; } = true;
}
