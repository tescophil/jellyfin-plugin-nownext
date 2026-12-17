using System.Text.RegularExpressions;
using MediaBrowser.Common.Configuration;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.NowNext;

/// <summary>
/// Adds a script tag for the Now and Next client script to the web client's index.html at startup.
/// </summary>
public partial class ScriptInjector : IHostedService
{
    private const string Marker = "data-nownext";
    private readonly IApplicationPaths _paths;
    private readonly ILogger<ScriptInjector> _logger;

    public ScriptInjector(IApplicationPaths paths, ILogger<ScriptInjector> logger)
    {
        _paths = paths;
        _logger = logger;
    }

    public Task StartAsync(CancellationToken cancellationToken)
    {
        Inject();
        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;

    private void Inject()
    {
        var indexPath = Path.Combine(_paths.WebPath, "index.html");
        if (!File.Exists(indexPath))
        {
            _logger.LogWarning("Now and Next: web client index.html not found at {Path}; is the web client hosted by this server?", indexPath);
            return;
        }

        try
        {
            var version = typeof(Plugin).Assembly.GetName().Version?.ToString() ?? "1";
            var html = StripTag(File.ReadAllText(indexPath));
            var tag = $"<script {Marker} defer src=\"../NowNext/client.js?v={version}\"></script>";
            var bodyEnd = html.LastIndexOf("</body>", StringComparison.OrdinalIgnoreCase);
            html = bodyEnd >= 0 ? html.Insert(bodyEnd, tag) : html + tag;
            File.WriteAllText(indexPath, html);
            _logger.LogInformation("Now and Next: client script added to {Path}", indexPath);
        }
        catch (Exception ex) when (ex is UnauthorizedAccessException or IOException)
        {
            _logger.LogError(
                ex,
                "Now and Next: could not write {Path}. Make the web folder writable, or load ../NowNext/client.js with the JavaScript Injector plugin instead.",
                indexPath);
        }
    }

    internal static void Remove(string webPath, ILogger? logger)
    {
        var indexPath = Path.Combine(webPath, "index.html");
        try
        {
            if (File.Exists(indexPath))
            {
                var html = File.ReadAllText(indexPath);
                var stripped = StripTag(html);
                if (stripped != html)
                {
                    File.WriteAllText(indexPath, stripped);
                }
            }
        }
        catch (Exception ex) when (ex is UnauthorizedAccessException or IOException)
        {
            logger?.LogWarning(ex, "Now and Next: could not remove script tag from {Path}", indexPath);
        }
    }

    private static string StripTag(string html) => TagRegex().Replace(html, string.Empty);

    [GeneratedRegex("<script data-nownext[^>]*></script>")]
    private static partial Regex TagRegex();
}
