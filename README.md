# Now and Next for Jellyfin

![Now and Next](images/thumb.png)

A channel-surfing mini guide for Live TV in the Jellyfin web client. While a channel is playing, a banner shows what's on now and next. Browse other channels and look ahead without leaving what you're watching, then press OK to switch.

## What it does

- **Now and next banner** across the bottom of the screen (90% of the width) with the channel logo, number and name, what's on now with its start time and a progress bar, and the next two programmes, all in one row. The programme on now takes half the row.
- **Compact header** with side-by-side arrows, so the banner covers as little of the picture as possible.
- **Browse without switching:** Up and Down move through channels, Left and Right look ahead in time, while the current channel keeps playing. Arrows at the ends of the programme row do the same with a mouse or touch (each arrow only shows when there is more to see that way).
- **Simplified programme names** (can be turned off in the settings): the channel name is left off the start of programme names, and a repeated episode title is shown once. On JAG, "JAG: The Mission: The Mission" shows as "The Mission". Spaces, punctuation, a leading "The" ("The Six Million Dollar Man" on "Six Million Dollar Man") and extra words in the channel name don't stop the match ("Mission: Impossible" episodes on "Mission Impossible VIDDA"), and season and episode numbers are kept ("Most Haunted S16-23: ..." shows as "S16-23: ..."). Titles in all capitals are shown with a capital at the start of each word ("MANS BEST FRIEND" shows as "Mans Best Friend"), while short names like "JAG" stay as they are.
- **Channel Up / Down** (Page Up / Down on a keyboard) change channel straight away, whether the banner is open or closed.
- **Number keys** tune straight to a channel number.
- **One button does it all:** OK watches a channel, shows or hides programme details, and records, so it works on remotes without an Info button. The bottom row always says what OK will do next.
- **Favourite channels:** a heart next to the clock shows whether a channel is a favourite (red) or not (outline). The red button marks or unmarks a favourite, and the yellow and blue buttons jump the guide to the next or previous favourite. Favourites are Jellyfin's own, so they also show in Jellyfin's TV guide.
- **Record from the banner:** record a single programme or the whole series, and cancel either. Red dots show what's scheduled. A series recording skips any episode that's already on air.
- **Clean channel changes:** the new channel's logo shows on a black screen while its stream loads, instead of the old channel's logo flashing up.
- **Pops up on channel change** so you can see what you've just tuned to, then hides itself after a few seconds.
- **Guide button** (TV icon) in the player controls for mouse, touch and phones.
- **TV remote friendly,** including the LG Magic Remote pointer, and works on older webOS TVs.
- **Settings page** in the dashboard: auto-hide time, show on channel change, open with the arrow keys, the guide button, and simplify programme names.
- **Easy install and updates** through Jellyfin's plugin repository, for Jellyfin 12 and 10.11.

## Screenshots

**What's on now and next.** Press Up or Down while watching Live TV. The programme on now takes half the row, and the bottom row shows what OK and the coloured buttons will do.

![Now and next banner](images/tv-now-next-v4.jpg)

**Programme details.** Press OK on the programme you're watching to show its details, and OK again to hide them. The red heart shows this channel is a favourite.

![Programme details](images/tv-info-v4.jpg)

**Record from the banner.** On a programme that hasn't started, each OK steps through details, record (red dot), record series, cancel series and cancel.

![Recording scheduled](images/tv-record-v4.jpg)

**Changing channel.** The new channel's logo shows straight away while its stream loads, instead of a black screen or the old channel's logo.

![Channel logo while the stream loads](images/tv-loading-v4.jpg)

**With a mouse or on a phone,** show the player controls and press the TV icon next to Settings.

![Guide button in the player controls](images/player-controls-v4.jpg)

## Controls (while Live TV is playing)

| Key | Banner closed | Banner open |
|---|---|---|
| Up / Down | Open the banner | Browse channels up / down |
| Channel Up / Down, Page Up / Down | Change channel straight away | Change channel straight away |
| Left / Right | (normal player behaviour) | Look back / ahead in time |
| OK / Enter | (normal player behaviour) | Watch, show details, or record, depending on the programme (see below) |
| i / Info | Open with programme details | Show / hide programme details |
| Number keys | Tune to that channel number | Tune to that channel number |
| Red / F | Open the banner and mark or unmark the current channel as a favourite | Mark or unmark the channel shown as a favourite |
| Yellow / N | Open the banner at the next favourite channel | Jump to the next favourite channel |
| Blue / P | Open the banner at the previous favourite channel | Jump to the previous favourite channel |
| Back / Escape | (normal player behaviour) | Close the banner |

LG Magic Remote: if the pointer is showing, OK arrives as a click. While the banner is open, clicking anywhere outside it watches the channel you're browsing.

Phones, tablets and mouse: tap the screen (or move the mouse) to show the player controls, then press the **TV icon** next to Settings to open the guide. In the banner, tap a programme to select it, tap it again to watch, and use the arrows to change channel. Tap outside the banner to close it.

The F, N and P keyboard shortcuts only work while the banner is open, so F still switches the player to full screen. The coloured remote buttons work either way. With a mouse or touch, click the heart or the red, yellow and blue keys in the bottom row, and the arrows at the ends of the programme row to look back and ahead.

If the player's own on-screen controls are showing, Up and Down go to them instead of opening the banner.

### OK button

The bottom row of the banner always says what OK will do next.

- **Programme you're watching:** OK shows its details, OK again hides them.
- **Programme on now on another channel:** OK switches to that channel.
- **Programme that hasn't started yet:** each press moves one step, so you don't need an i button:
  1. Show the programme details
  2. Record it (one red dot)
  3. Record the whole series (two red dots)
  4. Cancel the series recording, keeping this programme's recording (one red dot)
  5. Cancel the recording
  6. Hide the details

Programmes that aren't part of a series skip steps 3 and 4. A series recording only records future episodes. If an episode of the series is already on air, it isn't recorded (Jellyfin would normally record the rest of it). Your Jellyfin user needs permission to manage Live TV recordings.

## Install

1. In Jellyfin go to **Dashboard > Plugins > Repositories** (on 10.11: Dashboard > Plugins > Manage Repositories) and add a repository:
   - Name: `Now and Next`
   - URL: `https://raw.githubusercontent.com/tescophil/jellyfin-plugin-nownext/main/manifest.json`
2. Open **Catalog**, find **Now and Next** under Live TV and install it.
3. Restart Jellyfin, then reload the web page (Ctrl+F5, or clear the cache in TV apps).

Jellyfin picks the right build for your server: versions ending `.12` are for Jellyfin 12.x, and versions ending `.11` are for 10.11.x.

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
