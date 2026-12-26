using System.Text;

namespace Jellyfin.Plugin.NowNext;

/// <summary>Reads the start of an MPEG-TS stream for its first timestamp and its service name.</summary>
public sealed class TsStart
{
    private const int PacketSize = 188;
    private readonly byte[] _carry = new byte[PacketSize];
    private int _carried;
    private double? _video;
    private double? _audio;

    /// <summary>Gets how much was looked at.</summary>
    public long Bytes { get; private set; }

    /// <summary>Gets the name a TV plugin gave the stream, or null.</summary>
    public string? ServiceName { get; private set; }

    /// <summary>Gets the first timestamp in seconds: the picture's or the sound's, whichever comes first. Null until both are seen.</summary>
    public double? Start => _video is { } v && (_audio != null || Bytes > 1024 * 1024) ? (_audio is { } a && Math.Abs(a - v) < 5 ? Math.Min(a, v) : v) : null;

    /// <summary>Gets the timestamp of the first picture that can be shown by itself, in seconds: a player that joins shows nothing before it.</summary>
    public double? FirstPicture { get; private set; }

    /// <summary>Gets a value indicating whether there is nothing more to look for.</summary>
    public bool Done => (Start != null && ServiceName != null && FirstPicture != null) || Bytes > 8 * 1024 * 1024;

    /// <summary>Looks at the next part.</summary>
    /// <param name="data">The part, of any length.</param>
    public void Feed(ReadOnlySpan<byte> data)
    {
        Bytes += data.Length;
        while (data.Length > 0)
        {
            if (_carried == 0 && data[0] != 0x47)
            {
                // A player that joins a running stream starts anywhere in it.
                var sync = data.IndexOf((byte)0x47);
                if (sync < 0)
                {
                    return;
                }

                data = data[sync..];
            }

            var take = Math.Min(PacketSize - _carried, data.Length);
            data[..take].CopyTo(_carry.AsSpan(_carried));
            _carried += take;
            data = data[take..];
            if (_carried == PacketSize)
            {
                _carried = 0;
                if (data.Length == 0 || data[0] == 0x47)
                {
                    Packet(_carry);
                }
                else
                {
                    // That 0x47 was no start of a packet: try again from the next one in it.
                    var again = _carry.AsSpan(1).IndexOf((byte)0x47);
                    if (again >= 0)
                    {
                        _carried = PacketSize - 1 - again;
                        _carry.AsSpan(1 + again).CopyTo(_carry);
                    }
                }
            }
        }
    }

    private void Packet(ReadOnlySpan<byte> p)
    {
        var adaptation = (p[3] >> 4) & 0x3;
        var at = adaptation == 3 ? 5 + p[4] : 4;
        if ((p[1] & 0x40) == 0 || (adaptation & 1) == 0 || at + 14 > PacketSize)
        {
            return;
        }

        var pid = ((p[1] & 0x1F) << 8) | p[2];
        var body = p[at..];
        if (pid == 0x11 && 1 + body[0] < body.Length)
        {
            ReadName(body[(1 + body[0])..]);
        }
        else if (body[0] == 0 && body[1] == 0 && body[2] == 1 && (body[7] & 0x80) != 0)
        {
            var pts = (((long)(body[9] >> 1) & 0x07) << 30 | (long)body[10] << 22 | ((long)body[11] >> 1) << 15 | (long)body[12] << 7 | (long)body[13] >> 1) / 90000.0;
            if (body[3] is >= 0xE0 and <= 0xEF)
            {
                _video ??= pts;
                if (adaptation == 3 && p[4] > 0 && (p[5] & 0x40) != 0)
                {
                    FirstPicture ??= pts;
                }
            }
            else if (body[3] is >= 0xC0 and <= 0xDF or 0xBD)
            {
                _audio ??= pts;
            }
        }
    }

    /// <summary>The service descriptor (0x48) of the first service in the service description table (0x42).</summary>
    private void ReadName(ReadOnlySpan<byte> table)
    {
        if (table.Length < 20 || table[0] != 0x42)
        {
            return;
        }

        var descriptors = table[16..];
        if (descriptors[0] != 0x48 || descriptors.Length < 5)
        {
            return;
        }

        var provider = descriptors[3];
        if (4 + provider >= descriptors.Length)
        {
            return;
        }

        var length = descriptors[4 + provider];
        if (5 + provider + length > descriptors.Length)
        {
            return;
        }

        var name = Encoding.ASCII.GetString(descriptors.Slice(5 + provider, length));
        if (name.StartsWith("livetv-", StringComparison.Ordinal))
        {
            ServiceName = name;
        }
    }
}
