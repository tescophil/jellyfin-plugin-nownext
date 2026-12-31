using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.LiveTv;
using Microsoft.EntityFrameworkCore;

namespace Jellyfin.Plugin.NowNext;

/// <summary>One category in the TV guide.</summary>
/// <param name="Id">The id of Jellyfin's genre of that name, which programmes can be looked up by.</param>
/// <param name="Name">Its name.</param>
/// <param name="Programmes">How many programmes that are on now or still to come have it.</param>
public sealed record GuideCategory(Guid Id, string Name, int Programmes);

/// <summary>
/// The categories of the programmes in Jellyfin's TV guide, whichever tuner or plugin they came from, for the extra rows
/// on Live TV's Programs page.
/// </summary>
public sealed class GuideCategories
{
    /// <summary>The guide changes a few times a day at most, and counting reads all of it.</summary>
    private static readonly TimeSpan Keep = TimeSpan.FromMinutes(10);

    /// <summary>Words that only say which of Jellyfin's own rows (Movies, Sports, For Kids, News) a programme goes in.</summary>
    private static readonly HashSet<string> OwnRows = new(StringComparer.OrdinalIgnoreCase)
    {
        "movie", "movies", "film", "films", "sport", "sports", "news", "kids", "children", "children's"
    };

    private readonly IDbContextFactory<JellyfinDbContext> _database;
    private readonly ILibraryManager _library;
    private readonly SemaphoreSlim _one = new(1, 1);
    private IReadOnlyList<GuideCategory> _list = [];
    private DateTime _readAt = DateTime.MinValue;

    public GuideCategories(IDbContextFactory<JellyfinDbContext> database, ILibraryManager library)
    {
        _database = database;
        _library = library;
    }

    /// <summary>Every category with a programme on now or to come, in alphabetical order.</summary>
    public async Task<IReadOnlyList<GuideCategory>> GetAsync(CancellationToken ct)
    {
        await _one.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            if (DateTime.UtcNow - _readAt > Keep)
            {
                _list = await ReadAsync(ct).ConfigureAwait(false);
                _readAt = DateTime.UtcNow;
            }

            return _list;
        }
        finally
        {
            _one.Release();
        }
    }

    internal static bool HasOwnRow(string name) => OwnRows.Contains(name.Trim());

    private async Task<IReadOnlyList<GuideCategory>> ReadAsync(CancellationToken ct)
    {
        var type = typeof(LiveTvProgram).FullName;
        var now = DateTime.UtcNow;
        var context = await _database.CreateDbContextAsync(ct).ConfigureAwait(false);
        await using (context.ConfigureAwait(false))
        {
            var found = await context.ItemValuesMap
                .AsNoTracking()
                .Where(m => m.ItemValue.Type == ItemValueType.Genre && m.Item.Type == type && m.Item.EndDate > now)
                .Select(m => new { m.ItemValue.CleanValue, m.ItemValue.Value })
                .GroupBy(v => v.CleanValue)
                .Select(g => new { Name = g.Min(v => v.Value), Programmes = g.Count() })
                .ToListAsync(ct)
                .ConfigureAwait(false);

            return found
                .Where(c => !string.IsNullOrWhiteSpace(c.Name) && !HasOwnRow(c.Name))
                .Select(c => new GuideCategory(_library.GetGenre(c.Name!).Id, c.Name!.Trim(), c.Programmes))
                .OrderBy(c => c.Name, StringComparer.OrdinalIgnoreCase)
                .ToList();
        }
    }
}
