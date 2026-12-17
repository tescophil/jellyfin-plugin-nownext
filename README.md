# Now and Next for Jellyfin

![Now and Next](images/thumb.png)

A channel-surfing mini guide for Live TV in the Jellyfin web client. While a channel is playing, a banner shows the channel, what's on now (with how long ago it started and a progress bar) and the next programmes. Browse other channels and look ahead without leaving what you're watching, then press OK to switch.

## Screenshots

**What's on now and next.** Press Up or Down while watching Live TV.

![Now and next banner](images/tv-now-next.jpg)

**Browse other channels and look ahead** without leaving what you're watching. Press OK to switch.

![Browsing another channel](images/tv-browse.jpg)

**Record from the banner.** Press OK on a future programme to record it, again to record the series.

![Series recording scheduled](images/tv-record.jpg)

**Programme details.** Press i or Info.

![Programme details](images/tv-info.jpg)

**On phones and tablets,** tap the screen and press the TV icon next to Settings.

![Guide button in the player controls](images/phone-controls.jpg)

![Banner on a phone](images/phone-banner.jpg)

## Controls (while Live TV is playing)

| Key | Banner closed | Banner open |
|---|---|---|
| Up / Down | Open the banner | Browse channels up / down |
| Channel Up / Down, Page Up / Down | Change channel straight away | Browse channels |
| Left / Right | (normal player behaviour) | Look back / ahead in time |
| OK / Enter | (normal player behaviour) | Watch the channel you're browsing, or set a recording on a future programme (see below) |
| i / Info | Open with programme details | Show / hide programme details |
| Number keys | Tune to that channel number | Tune to that channel number |
| Back / Escape | (normal player behaviour) | Close the banner |

LG Magic Remote: if the pointer is showing, OK arrives as a click. While the banner is open, clicking anywhere outside it watches the channel you're browsing.

Phones, tablets and mouse: tap the screen (or move the mouse) to show the player controls, then press the **TV icon** next to Settings to open the guide. In the banner, tap a programme to select it, tap it again to watch, and use the arrows to change channel. Tap outside the banner to close it.

If the player's own on-screen controls are showing, Up and Down go to them instead of opening the banner.

### Recording

Move right to a programme that hasn't started yet and press OK. Each press moves one step:

1. Record this programme (one red dot)
2. Record the whole series (two red dots)
3. Cancel the series recording, keeping this programme's recording (one red dot)
4. Cancel the recording

A series recording only records future episodes. If an episode of the series is already on air, it isn't recorded (Jellyfin would normally record the rest of it). Programmes that aren't part of a series go straight from step 1 to step 4. The bottom of the banner shows what OK will do next. Your Jellyfin user needs permission to manage Live TV recordings.

## Install

1. In Jellyfin go to **Dashboard > Plugins > Repositories** (on 10.11: Dashboard > Plugins > Manage Repositories) and add a repository:
   - Name: `Now and Next`
   - URL: `https://raw.githubusercontent.com/tescophil/jellyfin-plugin-nownext/main/manifest.json`
2. Open **Catalog**, find **Now and Next** under Live TV and install it.
3. Restart Jellyfin, then reload the web page (Ctrl+F5, or clear the cache in TV apps).

Jellyfin picks the right build for your server: `1.0.0.12` for Jellyfin 12.x, `1.0.0.11` for 10.11.x.

Settings are under Dashboard > Plugins > Now and Next.

### Manual install

Download the zip for your server from `dist/`, stop Jellyfin, unzip it into a new folder inside the server's `plugins` folder (Linux `/var/lib/jellyfin/plugins/`, Docker `/config/plugins/`, Windows `C:\ProgramData\Jellyfin\Server\plugins\`) and start Jellyfin.

### If the banner doesn't appear

The plugin adds one `<script>` tag to the web client's `index.html` at startup. If that folder is read-only (some Docker images), the server log shows "Now and Next: could not write". In that case install the **JavaScript Injector** plugin and add this script:

```js
const s = document.createElement('script');
s.src = '../NowNext/client.js';
document.body.appendChild(s);
```

## Which apps it works in

It works in any app that uses the Jellyfin web client: browsers, Jellyfin Media Player / Desktop, the Android phone app, and the LG webOS and Samsung Tizen TV apps. It does not work in apps with their own native interface, such as the Android TV / Fire TV app, Swiftfin (iOS / Apple TV), Kodi or Infuse.

## Build from source

```
dotnet build Jellyfin.Plugin.NowNext -c Release
```

Targets Jellyfin 12 (.NET 10) by default. For 10.11 add `-p:JellyfinVersion=10.11.0` (builds for .NET 9).
