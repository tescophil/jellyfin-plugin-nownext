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

    /// <summary>Add a "Now and Next" button to the player controls.</summary>
    public bool ShowGuideButton { get; set; } = true;

    /// <summary>Shorten programme names in the guide (drop the channel name, repeats and all capitals).</summary>
    public bool SimplifyProgrammeNames { get; set; } = true;

    /// <summary>Text size for the banner and the full-screen guide: Small, Medium or Large.</summary>
    public string TextSize { get; set; } = "Medium";

    /// <summary>Channel order in the banner and the full-screen guide: Number or Name.</summary>
    public string ChannelOrder { get; set; } = "Name";

    /// <summary>Add a row for every guide category to Live TV's Programs page.</summary>
    public bool CategoryRows { get; set; } = true;

    /// <summary>Load Jellyfin's own TV guide a screen at a time, and have it follow the remote.</summary>
    public bool FasterGuide { get; set; } = true;
}
