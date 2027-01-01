using System.Net.Mime;
using MediaBrowser.Common.Api;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.LiveTv;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Querying;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.NowNext.Api;

[ApiController]
[Route("NowNext")]
public class NowNextController : ControllerBase
{
    [HttpGet("client.js")]
    [AllowAnonymous]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public ActionResult GetClientScript()
    {
        var stream = typeof(Plugin).Assembly.GetManifestResourceStream(typeof(Plugin).Namespace + ".Web.nownext.js");
        if (stream is null)
        {
            return NotFound();
        }

        Response.Headers.CacheControl = "no-cache";
        return File(stream, "application/javascript; charset=utf-8");
    }

    /// <summary>Subtitles for the live stream a player has, from the TV plugin it comes from.</summary>
    [HttpGet("Subtitles")]
    [Authorize]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult> GetSubtitles(
        [FromServices] IMediaSourceManager sources, [FromQuery] string liveStreamId, [FromQuery] string? file, [FromQuery] string? deviceId, [FromQuery] string? playSessionId, [FromQuery] bool hls, [FromQuery] long since, CancellationToken ct)
    {
        Response.Headers.CacheControl = "no-store";
        return Content(await LiveStreamWatcher.AnswerAsync(sources, liveStreamId, file ?? string.Empty, HttpContext, deviceId ?? string.Empty, playSessionId ?? string.Empty, hls, since, ct).ConfigureAwait(false), MediaTypeNames.Application.Json);
    }

    /// <summary>The channels that have subtitles, for the CC badge: those where words were seen, and those that only say so.</summary>
    [HttpGet("SubtitledChannels")]
    [Authorize]
    [Produces(MediaTypeNames.Application.Json)]
    public ActionResult GetSubtitledChannels([FromServices] IConfigurationManager config, [FromServices] ILibraryManager library)
    {
        Response.Headers.CacheControl = "no-store";
        return Ok(new { seen = SubtitledChannels.Get(config, library, false), listed = SubtitledChannels.Get(config, library, true) });
    }

    /// <summary>The guide's categories, for the extra rows on Live TV's Programs page.</summary>
    [HttpGet("Categories")]
    [Authorize]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult> GetCategories([FromServices] GuideCategories categories, CancellationToken ct)
    {
        Response.Headers.CacheControl = "no-store";
        return Ok(Plugin.Instance?.Configuration.CategoryRows == false ? [] : await categories.GetAsync(ct).ConfigureAwait(false));
    }

    /// <summary>The ids of the programmes for one of those rows, one for each channel.</summary>
    [HttpGet("CategoryProgrammes")]
    [Authorize]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult> GetCategoryProgrammes([FromServices] GuideCategories categories, [FromQuery] string name, [FromQuery] int limit, CancellationToken ct)
    {
        Response.Headers.CacheControl = "no-store";
        return Ok(await categories.GetProgrammesAsync(name, Math.Clamp(limit, 1, 100), ct).ConfigureAwait(false));
    }

    /// <summary>
    /// A page of what is on now, in Jellyfin's order. Jellyfin's own answer (LiveTv/Programs/Recommended) is always the first page,
    /// whichever is asked for, and counts at most four pages.
    /// </summary>
    [HttpGet("OnNow")]
    [Authorize(Policy = Policies.LiveTvAccess)]
    public ActionResult<QueryResult<BaseItemDto>> GetOnNow(
        [FromServices] ILiveTvManager liveTv, [FromServices] IDtoService dtos, [FromServices] IUserManager users,
        [FromQuery] int startIndex, [FromQuery] int limit, [FromQuery] bool? isMovie, [FromQuery] bool? isSeries, [FromQuery] bool? isNews,
        [FromQuery] bool? isKids, [FromQuery] bool? isSports, [FromQuery] int? imageTypeLimit, CancellationToken ct)
    {
        Response.Headers.CacheControl = "no-store";
        if (!Guid.TryParse(User.FindFirst("Jellyfin-UserId")?.Value, out var id) || users.GetUserById(id) is not { } user)
        {
            return NotFound();
        }

        var options = new DtoOptions(false) { Fields = [ItemFields.ChannelInfo, ItemFields.PrimaryImageAspectRatio], ImageTypeLimit = imageTypeLimit ?? 1 };

        // Without a limit it is everything that is on.
        var query = new InternalItemsQuery(user)
        {
            IsAiring = true, HasAired = false, IsMovie = isMovie, IsSeries = isSeries, IsNews = isNews, IsKids = isKids, IsSports = isSports, EnableTotalRecordCount = false
        };
        var all = liveTv.GetRecommendedProgramsInternal(query, options, ct).Items;
        var page = all.Skip(Math.Max(0, startIndex)).Take(Math.Clamp(limit, 1, 1000)).ToArray();
        return new QueryResult<BaseItemDto>(startIndex, all.Count, dtos.GetBaseItemDtos(page, options, user));
    }

    [HttpGet("config")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public ActionResult GetClientConfig()
    {
        var c = Plugin.Instance?.Configuration;
        return Ok(new
        {
            AutoHideSeconds = c?.AutoHideSeconds ?? 8,
            ShowOnChannelChange = c?.ShowOnChannelChange ?? true,
            ArrowKeysOpenBanner = c?.ArrowKeysOpenBanner ?? true,
            ShowGuideButton = c?.ShowGuideButton ?? true,
            SimplifyProgrammeNames = c?.SimplifyProgrammeNames ?? true,
            TextSize = c?.TextSize ?? "Medium",
            ChannelOrder = c?.ChannelOrder ?? "Name",
            CategoryRows = c?.CategoryRows ?? true,
            FasterGuide = c?.FasterGuide ?? true
        });
    }
}
