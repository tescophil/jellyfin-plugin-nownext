# Now and Next for Jellyfin

<p align="center"><img src="images/thumb-v3.png" alt="Now and Next" width="480"></p>

<p align="center"><a href="https://jellywatch.app/hub/now-next"><img src="https://jellywatch.app/hub/now-next/badge.svg" alt="Listed on JellyWatch Hub"></a></p>

A channel-surfing mini guide for Live TV in the Jellyfin web client. While a channel is playing, a banner (or a full-screen TV guide) shows what's on now and next. Browse other channels and look ahead without leaving what you're watching, then press OK to switch.

## What it does

- **Now and next banner** across the bottom of the screen (90% of the width) with the channel logo, number and name, what's on now with its start time and a progress bar, and the next two programmes, all in one row. The selected programme takes half the row.
- **Full-screen TV guide:** press the blue button (G on a keyboard) to switch between the banner and a full-screen guide: a two-hour time grid of channels with the selected programme's details at the top and a line marking the time now. Up and Down change channel at the same time, Left and Right move from programme to programme, and the grid scrolls in half-hour steps. It only loads the channels and hours on screen, with the pages either side fetched quietly in the background, so it opens quickly even with hundreds of channels. The selected programme's name, time, channel and description are always shown at the top. OK on a channel just changes to it and leaves the guide open. The layout you choose is remembered.
- **Compact header** with side-by-side arrows, so the banner covers as little of the picture as possible.
- **Browse without switching:** Up and Down move through channels, Left and Right look ahead in time, while the current channel keeps playing. The highlight moves right with you, then the list scrolls under it so the next programme stays in view, and the five channels either side are loaded ahead so surfing is smooth. Arrows at the ends of the programme row do the same with a mouse or touch (each arrow only shows when there is more to see that way).
- **Simplified programme names** (can be turned off in the settings): the channel name is left off the start of programme names, and a repeated episode title is shown once. On JAG, "JAG: The Mission: The Mission" shows as "The Mission". Spaces, punctuation, a leading "The" ("The Six Million Dollar Man" on "Six Million Dollar Man") and extra words in the channel name don't stop the match ("Mission: Impossible" episodes on "Mission Impossible VIDDA"), and season and episode numbers are kept ("Most Haunted S16-23: ..." shows as "S16-23: ..."). Titles in all capitals are shown with a capital at the start of each word ("MANS BEST FRIEND" shows as "Mans Best Friend"), while short names like "JAG" stay as they are.
- **Channel Up / Down** (Page Up / Down on a keyboard) change channel straight away, whether the banner is open or closed.
- **Number keys** tune straight to a channel number.
- **One button does it all:** OK watches a channel, shows or hides programme details, and records, so it works on remotes without an Info button. The bottom row always says what OK will do next.
- **Favourite channels:** a heart next to the clock shows whether a channel is a favourite (red) or not (outline). The red button marks or unmarks a favourite, and the green button lists only your favourites, in the banner and the full-screen guide, or every channel again. The channel you're watching is always listed too. The choice is remembered on each device. Favourites are Jellyfin's own, so they also show in Jellyfin's TV guide.
- **Subtitles on live channels:** the yellow button turns them on and off, and each device remembers it. Jellyfin can't show subtitles on live channels itself, so this works on channels that have them from the [Pluto TV](https://github.com/tescophil/jellyfin-plugin-plutotv) (1.2.19 or later), [Plex TV](https://github.com/tescophil/jellyfin-plugin-plextv) (1.4.20 or later) and [BBC Live TV](https://github.com/tescophil/jellyfin-plugin-bbc-livetv) (1.48 or later) plugins. BBC subtitles keep the speakers' colours. If they run early or late on a TV, use Left (−) to delay them or Right (+) to bring them forward while the timing bar shows, which it does for a few seconds after you turn subtitles on: press yellow twice to bring it back. The − and + next to "Subs" in the banner's bottom row do the same. Each device keeps its own setting.
- **CC badge:** shows which channels have subtitles, next to the heart in the banner and after the channel's name in the full-screen guide. It is solid once words were seen in the subtitles, by the TV plugin's channel refresh or while someone watched with subtitles on, and dashed when the channel only lists subtitles so far (Pluto TV 1.2.21, Plex TV 1.4.21 and BBC TV 1.49 or later).
- **Record from the banner:** record a single programme or the whole series, and cancel either. Red dots show what's scheduled. A series recording skips any episode that's already on air.
- **Clean channel changes:** the new channel's logo shows on a black screen while its stream loads, instead of the old channel's logo flashing up.
- **Details stay open:** once programme details are showing, they stay open while you browse or change channel, and when you switch back to the banner from the full-screen guide. The full-screen guide always shows them at the top.
- **Pops up on channel change** so you can see what you've just tuned to, then hides itself after a few seconds.
- **Up-to-date On Now row:** the On Now row on Jellyfin's home page loads again when you go back to the page, and when a programme in it ends. Jellyfin itself only loads it once, so on TVs it shows old programmes until the app is restarted.
- **A row for every category** on Live TV's Programs page: below Jellyfin's own rows (On Now, Shows, Movies, Sports, For Kids and News) there is one for each other category in the TV guide, such as Comedy or Documentary, in alphabetical order. Categories that mean the same, such as Animated and Animation, share a row. Each row has one programme from each channel, and a category that only one channel has gets no row. The categories come from the guide itself, so it works with any tuner or TV plugin. Rows load as you scroll to them. Can be turned off in the settings.
- **Faster TV guide:** Jellyfin's own Guide page asks for a whole day of programmes on every channel before it shows anything, which can take half a minute with hundreds of channels. With this plugin it loads the channels on screen first and the rest as you scroll. It looks and works the same. Can be turned off in the settings.
- **The TV guide follows the remote:** on LG and other TVs, Up and Down moved the highlight off the bottom of Jellyfin's Guide page without the page scrolling. Now the page follows, and stays at the same time of day. Channel Up and Down move a screen at a time.
- **On Now pages that work:** the page behind Live TV's On Now title lists 100 programmes at a time, but Jellyfin showed the same 100 on every page, and counted no more than 400. Now Next and Previous go through everything that's on.
- **The TV guide moves on with the time:** come back to Jellyfin's Guide page after watching something, and it shows what's on now, on the same channel. Jellyfin left it at the time it was when you went, for up to 15 minutes. If you had gone ahead to a later time or another day, it stays there.
- **The TV guide keeps your place in a browser:** go back to Jellyfin's Guide page and it is at the same channels, page and day as you left it. Jellyfin started again at the first channel. It also no longer jumps to the top when the window changes size.
- **Guide button** (TV icon) in the player controls for mouse, touch and phones.
- **TV remote friendly,** including the LG Magic Remote pointer, and works on older webOS TVs.
- **Settings page** in the dashboard: text size (Small, Medium or Large, shared by the banner and the full-screen guide), channel order (alphabetical or by channel number), auto-hide time, show on channel change, open with the arrow keys, the guide button, simplify programme names, the category rows, and the faster TV guide.
- **Easy install and updates** through Jellyfin's plugin repository, for Jellyfin 12 and 10.11.

## Screenshots

**What's on now and next.** Press Up or Down while watching Live TV. The programme on now takes half the row, and the bottom row shows what OK and the coloured buttons will do.

![Now and next banner](images/tv-now-next-v6.jpg)

**Programme details.** Press OK on the programme you're watching (or i) to show its details. They stay open as you move between channels.

![Programme details](images/tv-info-v6.jpg)

**Record from the banner.** On a programme that hasn't started, each OK steps through details, record (red dot), record series, cancel series and cancel.

![Recording scheduled](images/tv-record-v6.jpg)

**Subtitles.** Press the yellow button to turn subtitles on for a live channel. BBC channels keep the colour of each speaker. The timing bar shows for a few seconds: Left delays the subtitles and Right brings them forward, for a TV that shows them out of step.

![Subtitles in the speakers' colours, with the timing bar](images/tv-subtitles-v1.jpg)

**Changing channel.** The new channel's logo shows straight away while its stream loads, instead of a black screen or the old channel's logo. The red heart shows this channel is a favourite.

![Channel logo while the stream loads](images/tv-loading-v6.jpg)

**Full-screen TV guide.** Press the blue button (or G) to switch to the guide. Up and Down change channel, Left and Right move through the programmes, and the details of the selected programme show at the top.

![Full-screen TV guide](images/tv-full-guide-v8.jpg)

The yellow CC after a channel's name shows that it has subtitles: solid once words were seen in them, dashed when the channel only lists them so far.

**Favourites only.** Press the green button to list just your favourites, in the guide or the banner, and again for every channel.

![Full-screen TV guide with only the favourites listed](images/tv-favourites-v1.jpg)

## Controls (while Live TV is playing)

| Key | Closed | Banner or guide open |
|---|---|---|
| Up / Down | Open the banner or guide | Browse channels up / down |
| Channel Up / Down, Page Up / Down | Change channel straight away | Change channel straight away |
| Left / Right | (normal player behaviour) | Look back / ahead in time |
| OK / Enter | (normal player behaviour) | Watch, show details, or record, depending on the programme (see below) |
| i / Info | Open with programme details | Show / hide programme details |
| Number keys | Tune to that channel number | Tune to that channel number |
| Red / F | Open and mark or unmark the current channel as a favourite | Mark or unmark the channel shown as a favourite |
| Green / N | Open with only the favourites listed, or all channels again | List only the favourites, or all channels again |
| Yellow / S | Subtitles on or off. While the timing bar shows, Left delays them and Right brings them forward | The same |
| Blue / G | Open the full-screen guide | Switch between the banner and the full-screen guide |
| Back / Escape | (normal player behaviour) | Close |

LG Magic Remote: if the pointer is showing, OK arrives as a click. While the banner is open, clicking anywhere outside it watches the channel you're browsing.

Phones, tablets and mouse: tap the screen (or move the mouse) to show the player controls, then press the **TV icon** next to Settings to open the guide. In the banner, tap a programme to select it, tap it again to watch, and use the arrows to change channel. Tap outside the banner to close it.

The F, N and S keyboard shortcuts only work while the banner or guide is open, so F still switches the player to full screen. G and the coloured remote buttons work either way. With a mouse or touch, everything in the bottom row is clickable (the arrows, OK, i, Back and the coloured keys), as are the arrows at the ends of the programme row in the banner and of the selected row in the full-screen guide. In the guide, click a channel or a programme to select it, then click the programme again to watch or record it.

The banner hides itself after a few seconds. The full-screen guide stays open until you press Back, including when you change channel from it. If the full-screen guide is your chosen layout, a channel change still pops up the banner, so the picture isn't covered.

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

**Want the other plugins too?** Use this address instead, in the same place. It lists Now and Next together with BBC TV, Pluto TV, Plex TV, Stream Monitor and WhisperSubs, so one repository covers them all ([jellyfin-plugins](https://github.com/tescophil/jellyfin-plugins)):

```
https://raw.githubusercontent.com/tescophil/jellyfin-plugins/main/manifest.json
```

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

**On a Fire TV or Android TV, install [GummyFin](https://github.com/tescophil/gummyfin) instead of the official Jellyfin app, and Now and Next will work.** GummyFin is a free app that shows the Jellyfin web client full screen, controlled with the remote. Its page has [step-by-step install instructions](https://github.com/tescophil/gummyfin#install-on-a-fire-tv), and you don't need a computer. Most Fire TV remotes have no coloured buttons, so press **Menu** for the full guide, or hold it for subtitles and favourites.

## Build from source

```
dotnet build Jellyfin.Plugin.NowNext -c Release
```

Targets Jellyfin 12 (.NET 10) by default. For 10.11 add `-p:JellyfinVersion=10.11.0` (builds for .NET 9).
