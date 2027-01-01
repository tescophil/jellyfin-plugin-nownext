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
public sealed record GuideCategory(string Id, string Name, bool NotMovies)
{
    /// <summary>The database's ids of the names, as it has one for each way of writing them.</summary>
    internal IReadOnlyList<Guid> Values { get; init; } = [];
}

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
        ("Action", ["action", "action classics"]),
        ("Adventure", ["adventure", "adventures"]),
        ("Animation", ["animation", "animated", "cartoon", "cartoons", "family animation"]),
        ("Anime", ["anime", "anime comedy"]),
        ("Comedy", ["comedy", "comedy drama", "late night comedy", "late night comedies", "comedies", "dark humor and black comedies", "dark humour and black comedies", "best of british humor", "best of british humour"]),
        ("Crime Drama", ["crime drama", "crime dramas", "crime action"]),
        ("Family", ["family", "family adventure", "family adventures"]),
        ("Family Drama", ["family drama", "family dramas"]),
        (Film, ["film comedy", "film drama", "film family", "film fantasy", "film noir"]),
        ("Food", ["food", "cooking", "food and cooking", "food and home", "food home culture", "food home and culture"]),
        ("Home & Lifestyle", ["home and lifestyle", "home lifestyle", "lifestyle"]),
        ("Horror", ["horror", "horror classics", "asian horror"]),
        ("Kids & Family", ["kids and family", "kids family", "kids tv"]),
        ("Music", ["music", "pop and rock", "pop rock", "pop", "rock"]),
        ("Nature", ["nature", "nature and travel", "nature travel"]),
        ("News & Information", ["news and information", "news information", "newsmagazine", "news magazine"]),
        ("Reality", ["reality", "occupational reality", "competition reality", "dating show", "dating shows"]),
        ("Romance", ["romance", "indie romance", "romance classics", "romantic drama", "romantic dramas"]),
        ("Sci-Fi & Fantasy", ["sci fi and fantasy", "sci fi fantasy", "sci fi adventure", "sci fi", "science fiction", "science fiction and fantasy", "fantasy", "action sci fi and fantasy", "action sci fi fantasy", "sci fi drama", "sci fi dramas", "classic sci fi and fantasy", "classic sci fi fantasy"]),
        ("Science", ["science", "science and nature"]),
        ("Suspense & Thrillers", ["suspense", "suspense and thrillers", "thriller", "thrillers"])
    }.SelectMany(g => g.Names.Select(n => (n, g.Row))).ToDictionary(p => p.n, p => p.Row);

    /// <summary>Not worth a row: what a source says when it has no category, and how long a programme is.</summary>
    private static readonly HashSet<string> Nothing = ["no info", "no info available", "no information", "no information available", "short"];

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

    /// <summary>Every category with programmes on now or to come on more than one channel, in alphabetical order.</summary>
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

    /// <summary>
    /// The programmes for a row: for each channel, the first one of that category that is on now or still to come, so that
    /// a channel that shows nothing else doesn't fill the row. In order of their start.
    /// </summary>
    public async Task<IReadOnlyList<Guid>> GetProgrammesAsync(string name, int limit, CancellationToken ct)
    {
        var row = (await GetAsync(ct).ConfigureAwait(false)).FirstOrDefault(c => string.Equals(c.Name, name, StringComparison.OrdinalIgnoreCase));
        if (row is null)
        {
            return [];
        }

        var type = typeof(LiveTvProgram).FullName;
        var now = DateTime.UtcNow;
        var values = row.Values.ToArray();
        var notMovies = row.NotMovies;
        var context = await _database.CreateDbContextAsync(ct).ConfigureAwait(false);
        await using (context.ConfigureAwait(false))
        {
            var found = await context.ItemValuesMap
                .AsNoTracking()
                .Where(m => values.Contains(m.ItemValueId) && m.Item.Type == type && m.Item.EndDate > now && !(notMovies && m.Item.IsMovie))
                .Select(m => new { m.Item.Id, m.Item.ChannelId, m.Item.StartDate })
                .ToListAsync(ct)
                .ConfigureAwait(false);

            return found
                .GroupBy(p => p.ChannelId)
                .Select(c => c.MinBy(p => p.StartDate)!)
                .OrderBy(p => p.StartDate)
                .Take(limit)
                .Select(p => p.Id)
                .ToList();
        }
    }

    /// <summary>The row a category goes in, or null for none.</summary>
    internal static string? RowOf(string name)
    {
        var plain = Plain(name);
        return plain.Length == 0 || OwnRows.Contains(name.Trim()) || Nothing.Contains(plain) ? null : Together.GetValueOrDefault(plain, name.Trim());
    }

    /// <summary>A name in small letters with only single spaces between the words, no apostrophes, and "and" for "&amp;".</summary>
    private static string Plain(string name) => string.Join(
        ' ',
        new string(name.Replace("&", " and ", StringComparison.Ordinal).Where(c => c is not ('\'' or '\u2019')).Select(c => char.IsLetterOrDigit(c) ? char.ToLowerInvariant(c) : ' ').ToArray())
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
                .Select(m => new { m.ItemValueId, m.ItemValue.Value, m.Item.ChannelId, m.Item.IsMovie })
                .Distinct()
                .ToListAsync(ct)
                .ConfigureAwait(false);

            return found
                .Select(v => (v.ItemValueId, Name: v.Value ?? string.Empty, v.ChannelId, v.IsMovie, Row: RowOf(v.Value ?? string.Empty)))
                .Where(v => v.Row is not null && !(v.Row == Film && v.IsMovie))
                .GroupBy(v => v.Row!, StringComparer.OrdinalIgnoreCase)
                .Where(g => g.Select(v => v.ChannelId).Distinct().Skip(1).Any())
                .Select(g => new GuideCategory(
                    string.Join(',', g.Select(v => v.Name).Distinct(StringComparer.OrdinalIgnoreCase).Select(n => _library.GetGenre(n).Id.ToString("N")).Distinct()),
                    g.Key,
                    g.Key == Film)
                {
                    Values = g.Select(v => v.ItemValueId).Distinct().ToList()
                })
                .OrderBy(c => c.Name, StringComparer.OrdinalIgnoreCase)
                .ToList();
        }
    }
}
