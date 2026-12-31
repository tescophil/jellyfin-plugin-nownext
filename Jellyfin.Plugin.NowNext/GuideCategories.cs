using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.LiveTv;
using Microsoft.EntityFrameworkCore;

namespace Jellyfin.Plugin.NowNext;

/// <summary>One row: a category in the TV guide, or several that mean the same.</summary>
/// <param name="Id">The ids of Jellyfin's genres of those names, with commas between, which programmes can be looked up by.</param>
/// <param name="Name">Its name.</param>
/// <param name="NotMovies">Whether to leave out programmes that are in Jellyfin's own Movies row.</param>
public sealed record GuideCategory(string Id, string Name, bool NotMovies);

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

    /// <summary>The row for film categories. Jellyfin has its own row for films, so this only holds those it doesn't count as one.</summary>
    private const string Film = "Film";

    /// <summary>What goes in a row together, by name as <see cref="Plain"/> gives it. The sources each have their own names.</summary>
    private static readonly Dictionary<string, string> Together = new (string Row, string[] Names)[]
    {
        ("Adventure", ["adventure", "adventures"]),
        ("Animation", ["animation", "animated"]),
        ("Comedy", ["comedy", "comedy drama"]),
        ("Family Drama", ["family drama", "family dramas"]),
        (Film, ["film comedy", "film drama", "film family", "film fantasy", "film noir"]),
        ("Food", ["food", "food and cooking", "food and home"]),
        ("Horror", ["horror", "horror classics"]),
        ("Romance", ["romance", "indie romance", "romance classics", "romantic drama", "romantic dramas"]),
        ("Sci-Fi & Fantasy", ["sci fi and fantasy", "sci fi fantasy", "sci fi adventure", "sci fi", "science fiction", "science fiction and fantasy", "fantasy"]),
        ("Science", ["science", "science and nature"]),
        ("Suspense & Thrillers", ["suspense", "suspense and thrillers", "thriller", "thrillers"])
    }.SelectMany(g => g.Names.Select(n => (n, g.Row))).ToDictionary(p => p.n, p => p.Row);

    /// <summary>Not categories at all, but what a source says when it has none.</summary>
    private static readonly HashSet<string> Nothing = ["no info", "no info available", "no information", "no information available"];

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

    /// <summary>The row a category goes in, or null for none.</summary>
    internal static string? RowOf(string name)
    {
        var plain = Plain(name);
        return plain.Length == 0 || OwnRows.Contains(name.Trim()) || Nothing.Contains(plain) ? null : Together.GetValueOrDefault(plain, name.Trim());
    }

    /// <summary>A name in small letters with only single spaces between the words, and "and" for "&amp;".</summary>
    private static string Plain(string name) => string.Join(
        ' ',
        new string(name.Replace("&", " and ", StringComparison.Ordinal).Select(c => char.IsLetterOrDigit(c) ? char.ToLowerInvariant(c) : ' ').ToArray())
            .Split(' ', StringSplitOptions.RemoveEmptyEntries));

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
                .Select(g => g.Min(v => v.Value))
                .ToListAsync(ct)
                .ConfigureAwait(false);

            return found
                .Select(name => (Name: name ?? string.Empty, Row: RowOf(name ?? string.Empty)))
                .Where(c => c.Row is not null)
                .GroupBy(c => c.Row!, StringComparer.OrdinalIgnoreCase)
                .Select(g => new GuideCategory(string.Join(',', g.Select(c => _library.GetGenre(c.Name).Id.ToString("N"))), g.Key, g.Key == Film))
                .OrderBy(c => c.Name, StringComparer.OrdinalIgnoreCase)
                .ToList();
        }
    }
}
