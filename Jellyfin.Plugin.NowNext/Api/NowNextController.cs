using System.Net.Mime;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller.Library;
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
