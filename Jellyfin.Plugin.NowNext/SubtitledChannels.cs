using System.Collections.Concurrent;
using System.Globalization;
using Jellyfin.Data.Enums;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Extensions;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.LiveTv;

namespace Jellyfin.Plugin.NowNext;

/// <summary>
/// Finds the Live TV channels that have subtitles. The TV plugins know, but Jellyfin keeps nothing extra about a channel
/// from their playlists. It does make a channel's id from its stream address, so that is what they are matched by.
/// </summary>
public static class SubtitledChannels
{
    /// <summary>The TV plugins hang their lists on the process under this name (LiveSubtitles in their shared code).</summary>
    private const string SharedName = "LiveTvSubtitleChannels.v1";

    /// <summary>The same for channels that say they have subtitles, but had no words in them when they were checked.</summary>
    private const string SharedListedName = "LiveTvListedSubtitleChannels.v1";

    /// <summary>Gets the ids of the channels.</summary>
    /// <param name="config">For the list of tuners.</param>
    /// <param name="library">For the channels.</param>
    /// <param name="listed">Whether to get the channels that only say they have subtitles, instead of those where words were seen.</param>
    /// <returns>Their Jellyfin ids.</returns>
    public static IReadOnlyList<string> Get(IConfigurationManager config, ILibraryManager library, bool listed)
    {
        if (AppDomain.CurrentDomain.GetData(listed ? SharedListedName : SharedName) is not ConcurrentDictionary<string, Func<string, string[]>> shared
            || config.GetConfiguration("livetv") is not LiveTvOptions { TunerHosts: { } tuners })
        {
            return [];
        }

        var made = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (path, channels) in shared)
        {
            foreach (var url in tuners.Select(t => t.Url ?? string.Empty))
            {
                var at = url.IndexOf("/" + path + "/", StringComparison.OrdinalIgnoreCase);
                if (at > 0)
                {
                    made.UnionWith(channels(url[..at]).Select(address => address.GetMD5().ToString("N", CultureInfo.InvariantCulture)));
                }
            }
        }

        // The id is "m3u_", the tuner's part and the channel's part.
        return made.Count == 0 ? [] : library.GetItemList(new InternalItemsQuery { IncludeItemTypes = [BaseItemKind.LiveTvChannel] })
            .Where(c => c.ExternalId is { Length: > 32 } id && made.Contains(id[^32..]))
            .Select(c => c.Id.ToString("N", CultureInfo.InvariantCulture))
            .ToList();
    }
}
