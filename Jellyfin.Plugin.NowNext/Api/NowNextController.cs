using System.Net.Mime;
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
            ChannelOrder = c?.ChannelOrder ?? "Name"
        });
    }
}
