using System.Collections.Concurrent;
using System.Net;
using System.Text.Json.Nodes;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.MediaEncoding;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.Extensions.DependencyInjection;

namespace Jellyfin.Plugin.NowNext;

/// <summary>
/// Finds out where in a live stream each player started, so subtitles can be shown at the right moment: players count
/// from zero, while the stream has a clock of its own. Looks at the start of what Jellyfin sends, and changes nothing.
/// </summary>
public class LiveStreamWatcher : IAsyncResultFilter, IAsyncActionFilter
{
    /// <summary>The TV plugins hang their running streams on the process under this name (LiveSubtitles in their shared code).</summary>
    private const string SharedName = "LiveTvSubtitles.v1";

    private const string FilesPath = "/LiveStreamFiles/";

    private static readonly ConcurrentDictionary<long, Opening> Openings = new();
    private static readonly ConcurrentDictionary<string, (string? Id, DateTime At)> Ids = new();
    private static readonly ConcurrentDictionary<string, Making> Makings = new();
    private static long _next;

    /// <summary>
    /// Notes when Jellyfin starts an ffmpeg to make HLS, and for which player: each player has its own, all reading the
    /// same stream, and nothing in what ffmpeg asks for tells them apart.
    /// </summary>
    /// <inheritdoc />
    public async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
    {
        var request = context.HttpContext.Request;
        var session = request.Query["PlaySessionId"].ToString();
        if (session.Length == 0
            || request.Query["LiveStreamId"].Count == 0
            || request.Path.Value?.Contains("/Videos/", StringComparison.OrdinalIgnoreCase) != true
            || context.HttpContext.RequestServices.GetService<ITranscodeManager>() is not { } transcodes)
        {
            await next().ConfigureAwait(false);
            return;
        }

        var before = transcodes.GetTranscodingJob(session);
        var from = Volatile.Read(ref _next);
        await next().ConfigureAwait(false);
        if (transcodes.GetTranscodingJob(session) is { } job && !ReferenceEquals(job, before))
        {
            foreach (var old in Makings.Where(m => m.Value.At < DateTime.UtcNow.AddDays(-2)))
            {
                Makings.TryRemove(old.Key, out _);
            }

            Makings[session] = new Making(from, Volatile.Read(ref _next), DateTime.UtcNow);
        }
    }

    /// <inheritdoc />
    public Task OnResultExecutionAsync(ResultExecutingContext context, ResultExecutionDelegate next)
    {
        // Players that get the stream as it is ask for /Videos/{id}/stream.ts?Static=true&LiveStreamId=... or, on TVs, for
        // /LiveTv/LiveStreamFiles/{unique id}/stream.ts, which says nothing about who asks. Jellyfin's own ffmpeg, which makes
        // HLS for the others, reads that last one too.
        var query = context.HttpContext.Request.Query;
        var path = context.HttpContext.Request.Path.Value ?? string.Empty;
        var stream = path.Contains("/Videos/", StringComparison.OrdinalIgnoreCase) ? query["LiveStreamId"].ToString()
            : path.IndexOf(FilesPath, StringComparison.OrdinalIgnoreCase) is >= 0 and var at ? path[(at + FilesPath.Length)..].Split('/')[0]
            : string.Empty;
        if (context.Result is FileStreamResult file && stream.Length > 0)
        {
            var key = Interlocked.Increment(ref _next);
            var opening = new Opening(key, stream, query["DeviceId"].ToString(), context.HttpContext);
            Openings[key] = opening;
            foreach (var old in Openings.Where(o => o.Value.Closed is { } closed && closed < DateTime.UtcNow.AddMinutes(-10)))
            {
                Openings.TryRemove(old.Key, out _);
            }

            file.FileStream = new WatchedStream(file.FileStream, opening);
        }

        return next();
    }

    /// <summary>Answers a player that shows subtitles.</summary>
    /// <param name="sources">To find Jellyfin's open live streams.</param>
    /// <param name="liveStreamId">Jellyfin's id for the stream the player has.</param>
    /// <param name="file">The stream's unique id, if the player's address has it. After a jump the live stream id may be out of date.</param>
    /// <param name="asker">The player's request.</param>
    /// <param name="deviceId">The player's device.</param>
    /// <param name="playSessionId">What the player calls this playback, if it gets HLS.</param>
    /// <param name="hls">Whether the player gets HLS.</param>
    /// <param name="since">The last revision it has.</param>
    /// <param name="ct">Stops it.</param>
    /// <returns>JSON: known (whether a plugin has this stream), id (the plugin's id for it), opening (which connection the player has), start (the stream's time where the player began, if seen), hlsStart (where Jellyfin's own ffmpeg began, for players on HLS), and what the plugin answers.</returns>
    public static async Task<string> AnswerAsync(IMediaSourceManager sources, string liveStreamId, string file, HttpContext asker, string deviceId, string playSessionId, bool hls, long since, CancellationToken ct)
    {
        // Jellyfin gives a channel the same live stream id every time it is opened, and a TV can hold on to an old connection
        // for as long as its app runs, so what was seen before only counts while its stream is still being sent.
        var shared = AppDomain.CurrentDomain.GetData(SharedName) as ConcurrentDictionary<string, Func<long, string>>;
        bool Ended(Opening o) => o.Scan.ServiceName is { } name && shared?.ContainsKey(name) != true;

        // The one still being read, the newest if there are more: some players open a stream twice.
        Opening? Last(Func<Opening, bool> of) => Openings.Values.OrderBy(o => o.Closed == null).ThenBy(o => o.Key)
            .LastOrDefault(o => of(o) && o.Scan.Start != null && !Ended(o));

        // A player on HLS may have had the stream as it is before: Jellyfin changes over when a player runs into trouble.
        var unique = file.Length > 0 ? file : sources.GetLiveStreamInfo(liveStreamId)?.UniqueId;
        var address = asker.Connection.RemoteIpAddress;
        var agent = asker.Request.Headers.UserAgent.ToString();
        var opening = hls ? null : Last(o => (o.LiveStreamId == liveStreamId && o.DeviceId == deviceId)
            || (o.LiveStreamId == unique && Equals(o.Address, address) && (!o.FromServer || o.Agent == agent)));
        var made = unique != null ? Made(unique, playSessionId) ?? Last(o => o.LiveStreamId == unique && o.FromServer) ?? Last(o => o.LiveStreamId == unique) : null;
        var id = opening?.Scan.ServiceName ?? made?.Scan.ServiceName ?? await IdAsync(sources, liveStreamId, unique, shared, ct).ConfigureAwait(false);
        var answer = id != null && shared != null && shared.TryGetValue(id, out var ask) ? JsonNode.Parse(ask(since))!.AsObject() : new JsonObject();
        answer["known"] = answer.Count > 0;
        answer["id"] = id;
        answer["opening"] = opening?.Key;
        answer["start"] = opening?.Scan.Start;
        answer["firstPicture"] = opening?.Scan.FirstPicture;
        answer["hlsStart"] = made?.Scan.Start;
        return answer.ToJsonString();
    }

    /// <summary>What the ffmpeg that works for this player opened: the first that nobody else has, from when it was started.</summary>
    private static Opening? Made(string stream, string session)
    {
        if (session.Length == 0 || !Makings.TryGetValue(session, out var making))
        {
            return null;
        }

        lock (Makings)
        {
            return making.Opening ??= Openings.Where(o => o.Key > making.From && o.Key <= making.To && o.Value.LiveStreamId == stream && o.Value.Scan.Start != null)
                .OrderByDescending(o => o.Value.FromServer).ThenBy(o => o.Key).Select(o => o.Value).FirstOrDefault(o => !Makings.Values.Any(m => ReferenceEquals(m.Opening, o)));
        }
    }

    /// <summary>The id a TV plugin gave a stream, read from the stream itself, for players that get it by way of HLS.</summary>
    private static async Task<string?> IdAsync(
        IMediaSourceManager sources, string liveStreamId, string? unique, ConcurrentDictionary<string, Func<long, string>>? shared, CancellationToken ct)
    {
        var key = unique ?? liveStreamId;
        if (Ids.TryGetValue(key, out var known) && ((known.Id != null && shared?.ContainsKey(known.Id) == true) || known.At > DateTime.UtcNow.AddSeconds(-15)))
        {
            return known.Id;
        }

        string? id = null;
        try
        {
            if (sources.GetLiveStreamInfo(liveStreamId) is IDirectStreamProvider live)
            {
                var stream = live.GetStream();
                await using (stream.ConfigureAwait(false))
                {
                    var scan = new TsStart();
                    var buffer = new byte[64 * 1024];
                    using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
                    limit.CancelAfter(TimeSpan.FromSeconds(4));
                    while (scan.ServiceName == null && scan.Bytes < 8 * 1024 * 1024)
                    {
                        var read = await stream.ReadAsync(buffer, limit.Token).ConfigureAwait(false);
                        if (read == 0)
                        {
                            await Task.Delay(200, limit.Token).ConfigureAwait(false);
                        }

                        scan.Feed(buffer.AsSpan(0, read));
                    }

                    id = scan.ServiceName;
                }
            }
        }
        catch (Exception ex) when (ex is IOException or OperationCanceledException or ObjectDisposedException)
        {
            ct.ThrowIfCancellationRequested();
        }

        if (Ids.Count > 200)
        {
            Ids.Clear();
        }

        Ids[key] = (id, DateTime.UtcNow);
        return id;
    }

    /// <summary>An ffmpeg started for a player, and which openings happened meanwhile.</summary>
    private sealed class Making(long from, long to, DateTime at)
    {
        public long From { get; } = from;

        public long To { get; } = to;

        public DateTime At { get; } = at;

        public Opening? Opening { get; set; }
    }

    private sealed class Opening(long key, string liveStreamId, string deviceId, HttpContext asker)
    {
        public long Key { get; } = key;

        public IPAddress? Address { get; } = asker.Connection.RemoteIpAddress;

        public string Agent { get; } = asker.Request.Headers.UserAgent.ToString();

        /// <summary>Gets a value indicating whether this server asked itself, as its ffmpeg does.</summary>
        public bool FromServer { get; } = asker.Connection.RemoteIpAddress is { } from && (IPAddress.IsLoopback(from) || from.Equals(asker.Connection.LocalIpAddress));

        public string LiveStreamId { get; } = liveStreamId;

        public string DeviceId { get; } = deviceId;

        public TsStart Scan { get; } = new();

        public DateTime? Closed { get; set; }

        public bool Failed { get; set; }
    }

    /// <summary>Passes a stream on as it is, looking at its first part.</summary>
    private sealed class WatchedStream(Stream inner, Opening opening) : Stream
    {
        public override bool CanRead => inner.CanRead;

        public override bool CanSeek => inner.CanSeek;

        public override bool CanWrite => false;

        public override long Length => inner.Length;

        public override long Position
        {
            get => inner.Position;
            set => inner.Position = value;
        }

        public override int Read(byte[] buffer, int offset, int count) => Seen(buffer.AsSpan(offset, count), inner.Read(buffer, offset, count));

        public override async Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) =>
            await ReadAsync(buffer.AsMemory(offset, count), cancellationToken).ConfigureAwait(false);

        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            var read = await inner.ReadAsync(buffer, cancellationToken).ConfigureAwait(false);
            return Seen(buffer.Span, read);
        }

        public override long Seek(long offset, SeekOrigin origin) => inner.Seek(offset, origin);

        public override void Flush() => inner.Flush();

        public override void SetLength(long value) => throw new NotSupportedException();

        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

        public override async ValueTask DisposeAsync()
        {
            opening.Closed ??= DateTime.UtcNow;
            await inner.DisposeAsync().ConfigureAwait(false);
            await base.DisposeAsync().ConfigureAwait(false);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                opening.Closed ??= DateTime.UtcNow;
                inner.Dispose();
            }

            base.Dispose(disposing);
        }

        private int Seen(ReadOnlySpan<byte> buffer, int read)
        {
            if (!opening.Scan.Done && !opening.Failed)
            {
                try
                {
                    opening.Scan.Feed(buffer[..read]);
                }
                catch (Exception ex) when (ex is ArgumentException or IndexOutOfRangeException)
                {
                    // Odd bytes must never stop the picture.
                    opening.Failed = true;
                }
            }

            return read;
        }
    }
}
