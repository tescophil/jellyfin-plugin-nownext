/* Now and Next: a channel-surfing mini guide for Jellyfin Live TV. */
(function () {
    'use strict';
    if (window.__nowNextLoaded) { return; }
    window.__nowNextLoaded = true;

    var cfg = { AutoHideSeconds: 8, ShowOnChannelChange: true, ArrowKeysOpenBanner: true, ShowGuideButton: true, SimplifyProgrammeNames: true, TextSize: 'Medium', ChannelOrder: 'Name', CategoryRows: false, FasterGuide: true };

    var state = {
        channels: [],    // the channels listed: all of them, or only the favourites
        allChannels: [],
        channelsLoadedAt: 0,
        session: null,
        currentChannelId: null,
        browseIndex: -1,
        selectedTime: null,
        col: 0,
        visible: false,
        info: false,
        numberBuffer: '',
        numberTimer: null,
        hideTimer: null,
        programs: {},
        seriesDeclined: {},
        cycleDone: {},
        recordBusy: false,
        guide: false,
        full: false,
        fullStart: 0,
        fullTime: 0,
        fullSnap: false
    };

    var KEY = {
        up: [38], down: [40], left: [37], right: [39],
        chUp: [33, 427], chDown: [34, 428],
        ok: [13],
        info: [73, 457],
        back: [27, 8, 461, 10009],
        fav: [403], favOnly: [404], subs: [405], guide: [406]
    };
    var KEY_NAMES = {
        ChannelUp: 'chUp', ChannelDown: 'chDown', PageUp: 'chUp', PageDown: 'chDown',
        ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
        Enter: 'ok', Info: 'info', i: 'info', I: 'info',
        Escape: 'back', GoBack: 'back', BrowserBack: 'back', Backspace: 'back',
        ColorF0Red: 'fav', ColorF1Green: 'favOnly', ColorF2Yellow: 'subs', ColorF3Blue: 'guide', g: 'guide', G: 'guide',
        f: 'fav', F: 'fav', n: 'favOnly', N: 'favOnly', s: 'subs', S: 'subs'
    };
    // Letter shortcuts only work while the banner is open, so F still means fullscreen in the player.
    var LETTER_KEYS = { f: 1, F: 1, n: 1, N: 1, s: 1, S: 1 };

    function keyAction(e) {
        if (e.key && KEY_NAMES[e.key]) { return KEY_NAMES[e.key]; }
        var code = e.keyCode || e.which;
        for (var k in KEY) {
            if (KEY[k].indexOf(code) !== -1) { return k; }
        }
        if ((code >= 48 && code <= 57) || (code >= 96 && code <= 105)) { return 'digit'; }
        return null;
    }

    /* ---------- API helpers ---------- */

    function serverBase() {
        var api = window.ApiClient;
        if (api && typeof api.serverAddress === 'function' && api.serverAddress()) {
            return api.serverAddress().replace(/\/$/, '');
        }
        return location.origin + location.pathname.replace(/\/web\/.*$/i, '').replace(/\/$/, '');
    }

    function creds() {
        var api = window.ApiClient;
        if (api && typeof api.accessToken === 'function' && api.accessToken()) {
            return {
                token: api.accessToken(),
                userId: api.getCurrentUserId(),
                deviceId: typeof api.deviceId === 'function' ? api.deviceId() : null
            };
        }
        try {
            var c = JSON.parse(localStorage.getItem('jellyfin_credentials') || '{}');
            var s = (c.Servers || [])[0] || {};
            return { token: s.AccessToken, userId: s.UserId, deviceId: localStorage.getItem('_deviceId2') };
        } catch (err) {
            return {};
        }
    }

    function request(method, path, query, body) {
        var c = creds();
        if (!c.token) { return Promise.reject(new Error('not signed in')); }
        var qs = query ? '?' + Object.keys(query).filter(function (k) { return query[k] !== undefined && query[k] !== null; })
            .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(query[k]); }).join('&') : '';
        return fetch(serverBase() + path + qs, {
            method: method,
            headers: body === undefined ?
                { 'Authorization': 'MediaBrowser Token="' + c.token + '"', 'Accept': 'application/json' } :
                { 'Authorization': 'MediaBrowser Token="' + c.token + '"', 'Accept': 'application/json', 'Content-Type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body)
        }).then(function (r) {
            if (!r.ok) { throw new Error('HTTP ' + r.status); }
            return r.status === 204 ? null : r.text().then(function (t) { return t ? JSON.parse(t) : null; });
        });
    }

    var configReady = Promise.resolve();

    function loadConfig() {
        configReady = fetch(serverBase() + '/NowNext/config').then(function (r) { return r.json(); })
            .then(function (c) {
                var order = cfg.ChannelOrder;
                Object.assign(cfg, c);
                if (cfg.ChannelOrder !== order && state.allChannels.length) { resortChannels(); }
            }).catch(function () { /* keep defaults */ });
    }

    function nameSort(a, b) {
        return (a.Name || '').localeCompare(b.Name || '', undefined, { sensitivity: 'base', numeric: true });
    }

    function channelSort(a, b) {
        // Alphabetical ignores channel numbers. Number order puts channels without a number at the end, by name.
        if (cfg.ChannelOrder === 'Number') { return numberSort(a, b); }
        return nameSort(a, b);
    }

    // Keeps the channel being browsed selected when the order changes.
    function resortChannels() {
        var browsed = state.channels[state.browseIndex];
        state.allChannels.sort(channelSort);
        listChannels();
        if (browsed) { state.browseIndex = Math.max(0, state.channels.indexOf(browsed)); }
        if (state.visible) { render(); }
    }

    function numberSort(a, b) {
        var na = parseFloat(a.ChannelNumber), nb = parseFloat(b.ChannelNumber);
        if (!isNaN(na) && !isNaN(nb) && na !== nb) { return na - nb; }
        if (isNaN(na) !== isNaN(nb)) { return isNaN(na) ? 1 : -1; }
        return nameSort(a, b);
    }

    // The channel list is kept between page loads (trimmed to what the guide uses), so the banner
    // can open straight away. Once we have a list, it is never waited for again: a stale one is
    // used as it is and refreshed in the background.
    var CHANNEL_CACHE_KEY = 'nownext.channels';
    var channelsRequest = null;

    function channelCacheOwner() {
        var c = creds();
        return serverBase() + '|' + (c.userId || '');
    }

    function slimChannel(c) {
        var out = { Id: c.Id, Name: c.Name, ChannelNumber: c.ChannelNumber };
        if (c.ImageTags && c.ImageTags.Primary) { out.ImageTags = { Primary: c.ImageTags.Primary }; }
        if (c.UserData && c.UserData.IsFavorite) { out.UserData = { IsFavorite: true }; }
        return out;
    }

    function restoreChannels() {
        if (state.allChannels.length) { return; }
        try {
            var saved = JSON.parse(localStorage.getItem(CHANNEL_CACHE_KEY) || 'null');
            if (saved && saved.owner === channelCacheOwner() && saved.list && saved.list.length) {
                state.allChannels = saved.list.sort(channelSort);
                listChannels();
                state.channelsLoadedAt = 0; // refresh as soon as it's used
            }
        } catch (e) { /* ignore */ }
    }

    function saveChannels() {
        try {
            localStorage.setItem(CHANNEL_CACHE_KEY, JSON.stringify({ owner: channelCacheOwner(), list: state.allChannels.map(slimChannel) }));
        } catch (e) { /* storage full or blocked: just don't keep it */ }
    }

    function fetchChannels() {
        if (channelsRequest) { return channelsRequest; }
        channelsRequest = request('GET', '/LiveTv/Channels', {
            // addCurrentProgram=false matters: otherwise the server looks up what's on for every
            // channel, which takes seconds with hundreds of channels. We load programmes ourselves.
            userId: creds().userId, enableImages: true, imageTypeLimit: 1, enableUserData: true,
            enableTotalRecordCount: false, addCurrentProgram: false
        }).then(function (res) {
            var browsed = state.channels[state.browseIndex];
            state.allChannels = (res.Items || []).slice().sort(channelSort);
            listChannels(browsed && browsed.Id);
            state.channelsLoadedAt = Date.now();
            if (browsed) {
                var i = indexOfChannel(browsed.Id, -1);
                if (i >= 0) { state.browseIndex = i; }
            }
            saveChannels();
            loadSubtitled();
            return state.channels;
        }).then(function (list) { channelsRequest = null; return list; },
            function (err) { channelsRequest = null; throw err; });
        return channelsRequest;
    }

    // The channels with subtitles, from the TV plugins by way of the server: 2 when words were seen, 1 when the channel
    // only says that it has them. Kept between page loads too, as "id" and "~id".
    var subtitled = null;

    function hasSubs(ch) {
        if (!subtitled) {
            subtitled = {};
            (stored('subtitled') || '').split(',').forEach(function (id) {
                if (id) { subtitled[id.replace('~', '')] = id.charAt(0) === '~' ? 1 : 2; }
            });
        }
        return ch && subtitled[ch.Id] || 0;
    }

    function setSubtitled(seen, listed) {
        subtitled = {};
        listed.forEach(function (id) { subtitled[id] = 1; });
        seen.forEach(function (id) { subtitled[id] = 2; });
        store('subtitled', Object.keys(subtitled).map(function (id) { return (subtitled[id] === 1 ? '~' : '') + id; }).join(','));
        if (state.visible) { render(); }
    }

    var subtitledAt = 0;

    // The TV plugins learn which channels have subtitles as they refresh, so look again when the guide opens.
    function freshSubtitled() {
        if (Date.now() - subtitledAt > 30000) { loadSubtitled(); }
    }

    function loadSubtitled() {
        subtitledAt = Date.now();
        request('GET', '/NowNext/SubtitledChannels').then(function (r) { setSubtitled(r && r.seen || [], r && r.listed || []); })
            .catch(function () { /* keep what we have */ });
    }

    function loadChannels(force) {
        restoreChannels();
        if (state.allChannels.length && !force) {
            if (Date.now() - state.channelsLoadedAt > 10 * 60 * 1000) {
                fetchChannels().then(function () { if (state.visible) { render(); } }).catch(function () { /* keep the old list */ });
            }
            return Promise.resolve(state.channels);
        }
        return fetchChannels();
    }

    function loadPrograms(channelId) {
        var cached = state.programs[channelId];
        if (cached && Date.now() - cached.at < 3 * 60 * 1000) { return Promise.resolve(cached.list); }
        return request('GET', '/LiveTv/Programs', {
            channelIds: channelId, userId: creds().userId, minEndDate: new Date().toISOString(),
            sortBy: 'StartDate', sortOrder: 'Ascending', limit: 12, enableImages: false, enableUserData: false,
            fields: 'Overview'
        }).then(function (res) {
            var now = Date.now();
            var list = (res.Items || []).filter(function (p) { return new Date(p.EndDate).getTime() > now; });
            state.programs[channelId] = { at: Date.now(), list: list };
            return list;
        }).catch(function () { return []; });
    }

    // Scrolling right in the banner: fetch the programmes after the last one we have.
    var moreLoading = {};
    function loadMorePrograms(ch) {
        var entry = state.programs[ch.Id];
        if (!entry || !entry.list.length || entry.noMore || moreLoading[ch.Id]) { return; }
        moreLoading[ch.Id] = true;
        var last = entry.list[entry.list.length - 1];
        request('GET', '/LiveTv/Programs', {
            channelIds: ch.Id, userId: creds().userId, minStartDate: last.EndDate,
            sortBy: 'StartDate', sortOrder: 'Ascending', limit: 12, enableImages: false, enableUserData: false,
            fields: 'Overview'
        }).then(function (res) {
            var have = {};
            entry.list.forEach(function (p) { have[p.Id] = true; });
            var more = (res.Items || []).filter(function (p) { return !have[p.Id]; });
            if (!more.length) { entry.noMore = true; return; }
            entry.list = entry.list.concat(more);
            if (state.visible && !state.full) { render(); }
        }).catch(function () { entry.noMore = true; }).then(function () { delete moreLoading[ch.Id]; });
    }

    // One request for many channels (the guide rows), grouped back per channel.
    function loadProgramsBulk(ids) {
        var fresh = Date.now() - 3 * 60 * 1000;
        ids = ids.filter(function (id) { var c = state.programs[id]; return !c || c.at < fresh; });
        if (!ids.length) { return Promise.resolve(); }
        var now = new Date();
        return request('GET', '/LiveTv/Programs', {
            channelIds: ids.join(','), userId: creds().userId, minEndDate: now.toISOString(),
            maxStartDate: new Date(now.getTime() + 12 * 3600 * 1000).toISOString(),
            sortBy: 'StartDate', sortOrder: 'Ascending', enableImages: false, enableUserData: false,
            fields: 'Overview'
        }).then(function (res) {
            var t = Date.now(), byId = {};
            ids.forEach(function (id) { byId[id] = []; });
            (res.Items || []).forEach(function (p) {
                var l = byId[p.ChannelId];
                if (l && l.length < 12 && new Date(p.EndDate).getTime() > t) { l.push(p); }
            });
            ids.forEach(function (id) { state.programs[id] = { at: t, list: byId[id] }; });
        }).catch(function () { /* rows fall back to loading one by one */ });
    }

    function refreshSession() {
        var c = creds();
        if (!c.token || !c.deviceId) { return Promise.resolve(null); }
        return request('GET', '/Sessions', { deviceId: c.deviceId }).then(function (list) {
            var s = (list || [])[0] || null;
            state.session = s;
            var item = s && s.NowPlayingItem;
            var id = item && item.Type === 'TvChannel' ? item.Id : null;
            var pending = state.pendingTune;
            if (pending && Date.now() < pending.until && id !== pending.id) {
                return s; // the new channel is still starting; don't snap back to the old one
            }
            state.pendingTune = null;
            var changed = id && id !== state.announcedChannelId;
            if (id) { state.announcedChannelId = id; }
            // While a channel is changing, the server (and the player) can briefly report nothing
            // playing. Keep the last channel until something else is reported, so the guide
            // button doesn't vanish.
            state.currentChannelId = id || localChannelId() || (item ? null : state.currentChannelId);
            if (changed && cfg.ShowOnChannelChange) {
                loadChannels().then(function () { open(id, false, true); });
            }
            return s;
        }).catch(function () { return null; });
    }

    var playbackManager = null;

    // Find jellyfin-web's own playback manager inside its webpack bundle, so we can start
    // the channel directly in this player instead of asking the server to tell us to.
    var pmLookupAt = 0;

    function findPlaybackManager() {
        if (playbackManager) { return playbackManager; }
        // The lookup scans the bundle, so don't repeat a failed one more than every 10 seconds.
        if (Date.now() - pmLookupAt < 10000) { return null; }
        pmLookupAt = Date.now();
        try {
            var chunks = window.webpackChunk;
            if (!chunks || typeof chunks.push !== 'function') { return null; }
            var req = null;
            chunks.push([['nownext-' + Date.now()], {}, function (r) { req = r; }]);
            if (!req || !req.m) { return null; }
            for (var id in req.m) {
                if (!Object.prototype.hasOwnProperty.call(req.m, id)) { continue; }
                var src = Function.prototype.toString.call(req.m[id]);
                if (src.indexOf('channelUp') === -1 || src.indexOf('queueNext') === -1) { continue; }
                var exp = req(id);
                for (var name in exp) {
                    var v = exp[name];
                    if (v && typeof v.play === 'function' && typeof v.channelUp === 'function' && typeof v.isPlaying === 'function') {
                        playbackManager = v;
                        return v;
                    }
                }
            }
        } catch (err) {
            console.warn('NowNext: playback manager lookup failed', err);
        }
        return null;
    }

    function serverId() {
        var api = window.ApiClient;
        if (!api) { return null; }
        if (typeof api.serverId === 'function') { return api.serverId(); }
        return api.serverInfo && api.serverInfo() ? api.serverInfo().Id : null;
    }

    function tune(channel) {
        if (!channel) { return; }
        state.pendingTune = { id: channel.Id, until: Date.now() + 15000 };
        state.currentChannelId = channel.Id;
        state.announcedChannelId = channel.Id;
        showTuningCover(channel);
        var pm = findPlaybackManager();
        if (pm && serverId()) {
            try {
                clearOldPoster();
                pm.play({ ids: [channel.Id], serverId: serverId() });
                open(channel.Id, false, true);
                return;
            } catch (err) {
                console.warn('NowNext: direct play failed, asking the server instead', err);
            }
        }
        remoteTune(channel);
    }

    // The web player shows the item's image as the video poster while a stream
    // loads, and the old channel's logo can flash up while it swaps streams.
    // Clear the poster and cover the video with the new channel's logo until
    // the new stream is actually playing.
    function clearOldPoster() {
        var videos = document.querySelectorAll('.videoPlayerContainer video, video.htmlvideoplayer');
        for (var i = 0; i < videos.length; i++) {
            videos[i].removeAttribute('poster');
        }
    }

    var cover = { el: null, timer: null, check: null, started: false, playing: false };

    function onMediaEvent(e) {
        if (!cover.el || !e.target || e.target.tagName !== 'VIDEO') { return; }
        if (e.type === 'emptied' || e.type === 'loadstart') {
            cover.started = true;
            e.target.removeAttribute('poster');
        } else if (e.type === 'playing' && cover.started) {
            cover.playing = true;
        } else if (e.type === 'timeupdate' && cover.playing) {
            // The picture is moving: the new stream is on screen.
            hideTuningCover();
        }
    }

    ['emptied', 'loadstart', 'playing', 'timeupdate'].forEach(function (type) {
        document.addEventListener(type, onMediaEvent, true);
    });

    function hideTuningCover() {
        if (cover.el && cover.el.parentNode) { cover.el.parentNode.removeChild(cover.el); }
        cover.el = null;
        cover.started = false;
        cover.playing = false;
        clearTimeout(cover.timer);
        clearInterval(cover.check);
    }

    function showTuningCover(channel) {
        hideTuningCover();
        var container = document.querySelector('.videoPlayerContainer');
        if (!container || !container.parentNode) { return; }
        var el = document.createElement('div');
        el.id = 'nn-cover';
        if (channel.ImageTags && channel.ImageTags.Primary) {
            var img = document.createElement('img');
            img.src = serverBase() + '/Items/' + channel.Id + '/Images/Primary?maxHeight=400&tag=' + channel.ImageTags.Primary;
            el.appendChild(img);
        } else {
            var name = document.createElement('div');
            name.className = 'nn-cover-name';
            name.textContent = channel.Name || '';
            el.appendChild(name);
        }
        // Straight after the video container: above the video, below the player controls.
        container.parentNode.insertBefore(el, container.nextSibling);
        cover.el = el;
        clearOldPoster();
        cover.timer = setTimeout(hideTuningCover, 30000);
        cover.check = setInterval(function () {
            if (!document.querySelector('.videoPlayerContainer')) { hideTuningCover(); }
        }, 1000);
    }

    function remoteTune(channel) {
        var go = state.session ? Promise.resolve(state.session) : refreshSession();
        go.then(function (s) {
            if (!s) { throw new Error('no session'); }
            state.currentChannelId = channel.Id;
            state.session = s;
            return request('POST', '/Sessions/' + s.Id + '/Playing', { playCommand: 'PlayNow', itemIds: channel.Id });
        }).then(function () {
            open(channel.Id, false, true);
        }).catch(function () {
            toast('Could not change channel');
        });
    }

    /* ---------- detection ---------- */

    function videoPlaying() {
        return !!document.querySelector('.videoPlayerContainer video, video.htmlvideoplayer') ||
            /[#/]video\b/.test(location.hash + location.pathname);
    }

    // The channel this player is showing, straight from jellyfin-web, so it's known
    // at once instead of waiting for the server's session to catch up.
    function localChannelId() {
        var pm = findPlaybackManager();
        try {
            // Jellyfin 12 only answers for the player it is given
            var player = subsPlayer();
            var item = pm && player && typeof pm.currentItem === 'function' ? pm.currentItem(player) : null;
            return item && item.Type === 'TvChannel' ? item.Id : null;
        } catch (err) {
            return null;
        }
    }

    function liveTvPlaying() {
        if (!videoPlaying()) { return false; }
        var local = localChannelId();
        if (local && local !== state.currentChannelId && !(state.pendingTune && Date.now() < state.pendingTune.until)) {
            state.currentChannelId = local;
        }
        return !!(local || state.currentChannelId);
    }

    function osdOpen() {
        var osd = document.querySelector('.videoOsdBottom');
        if (!osd) { return false; }
        return !osd.classList.contains('videoOsdBottom-hidden') && !osd.classList.contains('hide') && osd.offsetParent !== null;
    }

    function typingInField() {
        var el = document.activeElement;
        return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
    }

    /* ---------- UI ---------- */

    var css = '' +
        '#nn-banner{position:fixed;left:5vw;right:5vw;bottom:6vh;width:90vw;box-sizing:border-box;z-index:2147483000;' +
        'font-family:inherit;color:#fff;background:linear-gradient(180deg,rgba(18,32,64,.94),rgba(8,16,36,.96));border-radius:10px;' +
        'box-shadow:0 10px 40px rgba(0,0,0,.6);overflow:hidden;font-size:1.6vw;-webkit-user-select:none;user-select:none;}' +
        '#nn-banner *{box-sizing:border-box}' +
        '@media (max-width:900px) and (orientation:portrait){#nn-banner{font-size:3.3vw;bottom:18vh}}' +
        '@media (max-height:500px) and (orientation:landscape){#nn-banner{font-size:2.1vw;bottom:4vh}}' +
        '#nn-banner.nn-hidden{display:none}' +
        '#nn-banner.nn-morph{-webkit-transition:width .28s ease,height .28s ease;transition:width .28s ease,height .28s ease}' +
        '.nn-mwrap{position:absolute;left:0;bottom:0;display:-webkit-flex;display:flex;-webkit-flex-direction:column;flex-direction:column}' +
        '.nn-head{display:-webkit-flex;display:flex;-webkit-align-items:center;align-items:center;padding:.25em .9em;background:rgba(255,255,255,.06)}' +
        '.nn-head>*{margin-right:.8em}.nn-head>*:last-child{margin-right:0}' +
        '.nn-logo{height:1.5em;max-width:4em;object-fit:contain}' +
        '.nn-num{font-weight:700;opacity:.9}.nn-hnum{font-weight:400;opacity:.8;font-size:.9em;white-space:pre}' +
        '.nn-name{font-weight:700;-webkit-flex:1 1 0;flex:1 1 0;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
        '.nn-clock{opacity:.85;white-space:nowrap}' +
        '#nn-subs{position:fixed;left:5vw;right:5vw;bottom:8vh;text-align:center;z-index:2147482999;pointer-events:none;color:#fff;font-size:4.6vh;line-height:1.35;white-space:pre-wrap}' +
        '#nn-subs>span{background:rgba(0,0,0,.72);padding:.08em .4em;-webkit-box-decoration-break:clone;box-decoration-break:clone}' +
        '@media (orientation:portrait){#nn-subs{font-size:4.4vw}}' +
        '#nn-timing{position:fixed;left:50%;top:5vh;-webkit-transform:translateX(-50%);transform:translateX(-50%);z-index:2147483002;text-align:center;color:#fff;background:#1f3b73;border-radius:8px;padding:.5em 1.2em;font-size:20px;font-size:1.6vw;box-shadow:0 6px 24px rgba(0,0,0,.5);white-space:nowrap}' +
        '#nn-timing .nn-trow{margin-top:.25em}' +
        '#nn-timing .nn-tbtn{background:rgba(255,255,255,.14);border:0;border-radius:4px;color:#f5c518;font:inherit;font-weight:700;padding:.15em .7em;cursor:pointer}' +
        '#nn-timing .nn-tnow{display:inline-block;min-width:5em}' +
        '@media (orientation:portrait){#nn-timing{font-size:4vw}}' +
        '.nn-arrows{display:-webkit-flex;display:flex;line-height:1}' +
        '.nn-btn{background:none;border:0;color:#fff;cursor:pointer;font-size:.9em;padding:.15em .3em;opacity:.8}' +
        '.nn-btn:hover{opacity:1}' +
        '.nn-grid{display:-webkit-flex;display:flex;padding:.5em .4em;min-height:4.2em}' +
        '.nn-cell{cursor:pointer;min-width:0;-webkit-flex:0 0 33.333%;flex:0 0 33.333%;padding-right:.35em}' +
        '.nn-cell:last-child{padding-right:0}' +
        '.nn-cell{-webkit-flex:0 0 25%;flex:0 0 25%}.nn-cell:first-child{-webkit-flex:0 0 50%;flex:0 0 50%}' +
        '.nn-msg{-webkit-flex:1 1 auto;flex:1 1 auto;opacity:.8;padding-top:1.2em}' +
        '.nn-when{font-size:.8em;opacity:.8;margin-bottom:.2em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
        '.nn-title{padding:.35em .55em;border-radius:4px;background:rgba(255,255,255,.1);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
        '.nn-cell.nn-sel .nn-title{background:#f5c518;color:#111;font-weight:700}' +
        '.nn-bar{height:3px;background:rgba(255,255,255,.2);margin-top:.3em;border-radius:2px;overflow:hidden}' +
        '.nn-nobar{visibility:hidden}.nn-bar>i{display:block;height:100%;background:#f5c518}' +
        '.nn-info{padding:.2em .9em .6em;font-size:.85em;line-height:1.4;opacity:.92}' +
        '.nn-iline{display:-webkit-flex;display:flex;-webkit-align-items:baseline;align-items:baseline;margin-bottom:.2em}' +
        '.nn-info .nn-itime{-webkit-flex:0 0 auto;flex:0 0 auto;margin-left:1em;opacity:.85;white-space:nowrap}' +
        '.nn-info b{display:block;-webkit-flex:0 1 auto;flex:0 1 auto;min-width:0;font-size:1.05em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
        '.nn-info .nn-ov{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}' +
        '.nn-foot{padding:.4em .9em;font-size:.75em;opacity:.75;background:rgba(0,0,0,.25);white-space:nowrap;overflow:hidden}' +
        '.nn-foot{display:-webkit-flex;display:flex}.nn-foot span{margin-right:1.6em;-webkit-flex:0 0 auto;flex:0 0 auto}.nn-foot span:last-child{margin-right:0}.nn-foot span.nn-click:nth-last-child(4){margin-left:auto}' +
        '.nn-foot span b{color:#f5c518;margin-right:.3em}' +
        '#nn-cover{position:fixed;top:0;left:0;right:0;bottom:0;background:#000;display:-webkit-box;display:-webkit-flex;display:flex;-webkit-align-items:center;align-items:center;-webkit-justify-content:center;justify-content:center}' +
        '#nn-cover img{max-width:40vw;max-height:40vh}' +
        '#nn-cover .nn-cover-name{color:#fff;font-size:4vw;font-weight:700}' +
        '#nn-number{position:fixed;top:6vh;right:5vw;z-index:2147483001;font-size:4vw;font-weight:700;color:#fff;' +
        'background:rgba(8,16,36,.85);padding:.15em .5em;border-radius:8px;letter-spacing:.1em}' +
        '#nn-toast{position:fixed;left:30vw;right:30vw;text-align:center;top:5vh;font-size:20px;font-size:1.5vw;z-index:2147483002;background:#b00020;color:#fff;padding:.5em 1em;border-radius:6px}' +
        '#nn-toast.nn-ok{background:#1f3b73}' +
        '.nn-rec{display:inline-block;width:.62em;height:.62em;border-radius:50%;background:#e53935;margin-right:.4em;vertical-align:.06em;box-shadow:0 0 0 .1em rgba(255,255,255,.85)}' +
        '.nn-rec2{margin-left:-.25em}' +
        '.nn-heart{opacity:1;padding:0 .1em;line-height:0}.nn-heart svg{width:1.25em;height:1.25em;display:block}' +
        '.nn-h-red{fill:#e53935;stroke:#ff8a80;stroke-width:.6}' +
        '.nn-h-lip{fill:rgba(255,255,255,.28)}.nn-h-hole{fill:rgba(0,0,0,.55);stroke:rgba(0,0,0,.6);stroke-width:.6}' +
        '.nn-cc{height:1.35em;width:1.575em;-webkit-flex:0 0 auto;flex:0 0 auto;display:block}.nn-c-box{fill:#f5c518}' +
        '.nn-c-letters{fill:none;stroke:rgba(255,255,255,.2);stroke-width:2.1;stroke-linecap:round}.nn-cc-on .nn-c-letters{stroke:#111}' +
        '.nn-cc-listed .nn-c-box{fill:none;stroke:#f5c518;stroke-width:1.8;stroke-dasharray:3.6 2.4}.nn-cc-listed .nn-c-letters{stroke:#f5c518}' +
        '.nn-gchan .nn-cc{height:1.05em;width:1.225em;margin-left:.4em}' +
        '.nn-foot span b.nn-key{display:inline-block;width:1em;height:1em;vertical-align:-.12em;border-radius:3px;margin-right:.4em}' +
        '.nn-foot .nn-click{cursor:pointer}' +
        '.nn-foot b.nn-fkey{cursor:pointer;padding:0 .12em;margin-right:.1em}.nn-foot b.nn-fkey:hover,.nn-foot .nn-click:hover{opacity:1;color:#fff}' +
        '.nn-cells{display:-webkit-flex;display:flex;-webkit-flex:1 1 0;flex:1 1 0;min-width:0}' +
        '.nn-tarrow{-webkit-align-self:flex-start;align-self:flex-start;margin:1.2em .15em 0;padding:0 .35em;line-height:2em;font-size:1em;opacity:.9}' +
        '.nn-tarrow.nn-off{display:none}' +
        '#nn-banner.nn-guide{right:auto;top:5vh;width:45vw;display:-webkit-flex;display:flex;-webkit-flex-direction:column;flex-direction:column}' +
        '.nn-guide .nn-head{padding:.45em .9em}.nn-guide .nn-head .nn-name{font-size:1.1em}' +
        '.nn-gchan{display:-webkit-flex;display:flex;-webkit-align-items:center;align-items:center;-webkit-flex:0 0 34%;flex:0 0 34%;min-width:0;padding-right:.5em}' +
        '.nn-glogo{display:inline-block;width:2.6em;height:1.5em;object-fit:contain;margin-right:.6em;-webkit-flex:0 0 auto;flex:0 0 auto}' +
        '.nn-glabel{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.nn-glabel .nn-num{margin-right:.45em;opacity:.75;font-weight:400}' +
        '.nn-gname{font-weight:700}.nn-gcur .nn-gname{color:#f5c518}' +
        '.nn-gfav{color:#e53935;margin-left:.4em;font-size:.85em}' +
        '#nn-banner.nn-full{width:90vw}' +
        '.nn-fdet{padding:.5em 1em .6em;height:5.6em;overflow:hidden;border-bottom:1px solid rgba(255,255,255,.08)}' +
        '.nn-fline{display:-webkit-flex;display:flex;-webkit-align-items:baseline;align-items:baseline;margin-bottom:.25em}' +
        '.nn-fdet b{display:block;-webkit-flex:0 1 auto;flex:0 1 auto;min-width:0;font-size:1.25em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
        '.nn-fdet .nn-fmeta{opacity:.8;font-size:.9em;-webkit-flex:0 0 auto;flex:0 0 auto;margin-left:1em;white-space:nowrap}' +
        '.nn-fdet .nn-ov{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;opacity:.9;font-size:.9em;line-height:1.35}' +
        '.nn-fruler{display:-webkit-flex;display:flex;padding:.3em .6em 0;opacity:.8}' +
        '.nn-fruler .nn-fspace{-webkit-flex:0 0 12em;flex:0 0 12em;max-width:28%}' +
        '.nn-fticks{position:relative;-webkit-flex:1 1 0;flex:1 1 0;height:1.5em}' +
        '.nn-fticks span{position:absolute;top:0;font-size:.85em;padding-left:.35em;border-left:1px solid rgba(255,255,255,.3);white-space:nowrap}' +
        '.nn-frows{-webkit-flex:1 1 0;flex:1 1 0;display:-webkit-flex;display:flex;-webkit-flex-direction:column;flex-direction:column;padding:.2em .6em .4em;min-height:0}' +
        '.nn-frow{-webkit-flex:1 1 2.2em;flex:1 1 2.2em;max-height:2.7em;display:-webkit-flex;display:flex;-webkit-align-items:stretch;align-items:stretch;min-height:0;padding:.12em 0;cursor:pointer}' +
        '.nn-frow .nn-gchan{-webkit-flex:0 0 12em;flex:0 0 12em;max-width:28%;padding:0 .5em 0 .3em;border-radius:6px}' +
        '.nn-frow.nn-gsel .nn-gchan{background:rgba(255,255,255,.12)}' +
        '.nn-ftrack{position:relative;-webkit-flex:1 1 0;flex:1 1 0;min-width:0;overflow:hidden}' +
        '.nn-fprog{position:absolute;top:0;bottom:0;padding:0 .5em;border-radius:4px;background:rgba(255,255,255,.1);border-right:2px solid rgba(8,16,36,.9);' +
        'display:-webkit-flex;display:flex;-webkit-align-items:center;align-items:center;white-space:nowrap;overflow:hidden;min-width:0}' +
        '.nn-fprog>span{overflow:hidden;text-overflow:ellipsis}' +
        '.nn-fprog.nn-fair{background:rgba(255,255,255,.17)}' +
        '.nn-fprog.nn-sel{background:#f5c518;color:#111;font-weight:700}' +
        '.nn-fprog.nn-fload{background:rgba(255,255,255,.04);left:0;right:0}' +
        '.nn-farr{-webkit-flex:0 0 1.5em;flex:0 0 1.5em;padding:0;line-height:1;font-size:.9em;-webkit-align-self:center;align-self:center;text-align:center}.nn-farr.nn-ghide{visibility:hidden;cursor:default}' +
        '.nn-fnow{position:absolute;top:0;bottom:0;width:2px;background:#e53935;opacity:.85;pointer-events:none}' +
        '.nn-k-red{background:#d32f2f}.nn-k-green{background:#2e9d46}.nn-k-yellow{background:#f5c518;color:#111!important}.nn-k-blue{background:#1e63d6}';

    var root, numberEl;

    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) { e.className = cls; }
        if (text !== undefined) { e.textContent = text; }
        return e;
    }

    function ensureDom() {
        if (root) { return; }
        var style = el('style');
        style.textContent = css;
        document.head.appendChild(style);
        root = el('div', 'nn-hidden');
        root.id = 'nn-banner';
        document.body.appendChild(root);
        root.addEventListener('mousemove', bumpHide);
    }

    function toast(msg, ok) {
        var old = document.getElementById('nn-toast');
        if (old) { old.remove(); }
        var t = el('div', ok ? 'nn-ok' : null, msg);
        t.id = 'nn-toast';
        document.body.appendChild(t);
        setTimeout(function () { t.remove(); }, 3000);
    }

    // toLocaleTimeString sets up a new formatter on every call, which is slow on a TV; reuse one.
    var timeFormat = null, dateFormat = null;
    try {
        timeFormat = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' });
        dateFormat = new Intl.DateTimeFormat([], { weekday: 'short', day: '2-digit', month: '2-digit' });
    } catch (e) { /* fall back below */ }

    function fmtTime(d) {
        return timeFormat ? timeFormat.format(d) : d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    }

    function fmtClock() {
        var d = new Date();
        return fmtTime(d) + ' ' + (dateFormat ? dateFormat.format(d) : d.toLocaleDateString([], { weekday: 'short', day: '2-digit', month: '2-digit' }));
    }

    function minutes(ms) { return Math.max(0, Math.round(ms / 60000)); }

    function whenLabel(p) {
        var now = Date.now();
        var start = new Date(p.StartDate).getTime();
        if (start <= now) {
            var m = minutes(now - start);
            return m < 1 ? 'Just started' : 'Started ' + (m < 60 ? m + ' min' + (m === 1 ? '' : 's') : Math.floor(m / 60) + 'h ' + (m % 60) + 'm') + ' ago';
        }
        return fmtTime(new Date(start));
    }

    function browsedChannel() { return state.channels[state.browseIndex]; }

    // One text size (Small, Medium or Large, from the settings) for the banner and the full-screen
    // guide, so programmes look the same in both. Medium is the banner's own size for the screen.
    var TEXT_SCALE = { Small: 0.66, Medium: 1, Large: 1.3 };

    // Reading the computed size forces the browser to lay out the page, which is slow on a TV,
    // so only do it again when something that affects it has changed.
    var textSizeKey = '';
    function applyTextSize() {
        if (!root) { return; }
        var scale = TEXT_SCALE[cfg.TextSize] || 1;
        var key = scale + '|' + window.innerWidth + 'x' + window.innerHeight + '|' + root.className;
        if (key === textSizeKey) { return; }
        textSizeKey = key;
        root.style.fontSize = '';
        if (scale === 1) { return; }
        root.style.fontSize = (parseFloat(window.getComputedStyle(root).fontSize) * scale).toFixed(2) + 'px';
    }

    function render() {
        applyTextSize();
        renderNow();
        morphWrap();
    }

    function renderNow() {
        ensureDom();
        if (state.full) { renderFull(); return; }
        var ch = browsedChannel();
        if (!ch) { return; }
        var list = (state.programs[ch.Id] || {}).list;
        root.textContent = '';

        var head = el('div', 'nn-head');
        var arrows = el('div', 'nn-arrows');
        var upBtn = el('button', 'nn-btn', '\u25B2');
        var downBtn = el('button', 'nn-btn', '\u25BC');
        upBtn.title = 'Channel up';
        downBtn.title = 'Channel down';
        upBtn.onclick = function () { moveChannel(-1); };
        downBtn.onclick = function () { moveChannel(1); };
        arrows.appendChild(upBtn);
        arrows.appendChild(downBtn);
        head.appendChild(arrows);
        if (ch.ImageTags && ch.ImageTags.Primary) {
            var img = el('img', 'nn-logo');
            img.alt = '';
            img.src = serverBase() + '/Items/' + ch.Id + '/Images/Primary?maxHeight=80&tag=' + ch.ImageTags.Primary;
            head.appendChild(img);
        }
        // Name first, then the number in lighter text, like the full-screen guide's details.
        var name = el('span', 'nn-name', ch.Name);
        if (ch.ChannelNumber) { name.appendChild(el('span', 'nn-hnum', '  \u00B7  CH ' + ch.ChannelNumber)); }
        head.appendChild(name);
        head.appendChild(heart(isFavourite(ch)));
        head.appendChild(ccBadge(hasSubs(ch)));
        head.appendChild(el('span', 'nn-clock', fmtClock()));
        var close = el('button', 'nn-btn', '\u2715');
        close.title = 'Close';
        close.onclick = hide;
        head.appendChild(close);
        root.appendChild(head);

        var grid = el('div', 'nn-grid');
        if (!list) {
            grid.appendChild(el('div', 'nn-msg', 'Loading guide\u2026'));
        } else if (!list.length) {
            grid.appendChild(el('div', 'nn-msg', 'No guide information'));
        } else {
            state.col = Math.min(state.col, list.length - 1);
            // The highlight moves right with the selection; once it reaches the middle slot the list
            // scrolls under it, so the next programme is always in view.
            var first = Math.max(0, Math.min(state.col - 1, list.length - 3));
            if (state.col >= list.length - 3) { loadMorePrograms(ch); }
            var cells = el('div', 'nn-cells');
            for (var i = first; i < Math.min(first + 3, list.length); i++) {
                cells.appendChild(cell(list[i], i, ch));
            }
            grid.appendChild(timeArrow('\u25C0', 'Earlier', -1, state.col > 0));
            grid.appendChild(cells);
            grid.appendChild(timeArrow('\u25B6', 'Later', 1, state.col < list.length - 1));
        }
        root.appendChild(grid);

        if (state.info) { root.appendChild(infoPanel(list, list && list[state.col])); }

        root.appendChild(footer(okHint(ch, list && list[state.col]), true));
    }

    function toggleInfo() { state.info = !state.info; bumpHide(); render(); }

    // The bottom row. Every key is clickable, for phones and the Magic Remote pointer:
    // the arrow keys each move their own way, and the other labels do what the key does.
    function footer(okText, withInfo) {
        var foot = el('div', 'nn-foot');
        var time = function (d) { return function () { if (state.full) { fullMoveTime(d); } else { moveTime(d); } }; };
        var items = [
            [[['\u25B2', function () { moveChannel(-1); }], ['\u25BC', function () { moveChannel(1); }]], 'Channels'],
            [[['\u25C0', time(-1)], ['\u25B6', time(1)]], 'Time'],
            [[['OK']], okText, null, activate]
        ];
        if (withInfo) { items.push([[['i']], state.info ? 'Hide info' : 'Info', null, toggleInfo]); }
        if (subs.on && subs.known) {
            items.push([[['\u2212', function () { shiftSubs(-1); }], ['+', function () { shiftSubs(1); }]], 'Subs ' + shiftLabel()]);
        }
        items.push([[['Back']], 'Close', null, hide],
            [[['']], 'Favourite', 'nn-k-red', toggleFavourite],
            [[['']], state.favOnly ? 'All channels' : 'Favs only', 'nn-k-green', toggleFavOnly],
            [[['']], subs.on ? 'Subs off' : 'Subs on', 'nn-k-yellow', toggleSubs],
            [[['']], nextFormatLabel(), 'nn-k-blue', toggleGuide]);
        items.forEach(function (h) {
            var s = el('span', 'nn-click');
            if (h[3]) { s.onclick = function (e) { e.stopPropagation(); h[3](); }; }
            h[0].forEach(function (k) {
                var b = el('b', h[2] ? 'nn-key ' + h[2] : null, k[0]);
                if (k[1]) {
                    b.className = 'nn-fkey';
                    b.onclick = function (e) { e.stopPropagation(); k[1](); };
                }
                s.appendChild(b);
            });
            s.appendChild(document.createTextNode(h[1]));
            foot.appendChild(s);
        });
        return foot;
    }

    function timeArrow(symbol, label, delta, needed) {
        var b = el('button', 'nn-btn nn-tarrow' + (needed ? '' : ' nn-off'), symbol);
        b.title = label;
        b.onclick = function () { moveTime(delta); };
        return b;
    }

    var HEART = 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z';

    function heart(on) {
        var ns = 'http://www.w3.org/2000/svg';
        var b = el('button', 'nn-btn nn-heart' + (on ? ' nn-fav' : ''));
        b.title = on ? 'Remove from favourites' : 'Add to favourites';
        var svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        // Outline: a light copy just below a dark heart makes it look pressed into the bar.
        var layers = on ? [['', 'nn-h-red']] : [['translate(0 1)', 'nn-h-lip'], ['', 'nn-h-hole']];
        layers.forEach(function (l) {
            var path = document.createElementNS(ns, 'path');
            path.setAttribute('d', HEART);
            path.setAttribute('class', l[1]);
            if (l[0]) { path.setAttribute('transform', l[0]); }
            svg.appendChild(path);
        });
        b.appendChild(svg);
        b.onclick = function () { toggleFavourite(); };
        return b;
    }

    // "CC" when the channel has subtitles (2), dashed when it only says so (1); pressed into the bar, like the empty heart, when it has none.
    function ccBadge(on) {
        var ns = 'http://www.w3.org/2000/svg';
        var svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', '0 0 28 24');
        svg.setAttribute('class', 'nn-cc' + (on ? on === 1 ? ' nn-cc-listed' : ' nn-cc-on' : ''));
        var draw = function (d, cls, move) {
            var path = document.createElementNS(ns, 'path');
            path.setAttribute('d', d);
            path.setAttribute('class', cls);
            if (move) { path.setAttribute('transform', move); }
            svg.appendChild(path);
        };
        var box = 'M5 4h18a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z';
        if (on) { draw(box, 'nn-c-box'); } else { draw(box, 'nn-h-lip', 'translate(0 1)'); draw(box, 'nn-h-hole'); }
        draw('M12.3 9.9a3 3 0 1 0 0 4.2M21.3 9.9a3 3 0 1 0 0 4.2', 'nn-c-letters');
        var title = document.createElementNS(ns, 'title');
        title.textContent = on ? on === 1 ? 'Subtitles listed, none seen yet: press yellow' : 'Subtitles: press yellow' : 'No subtitles seen';
        svg.appendChild(title);
        return svg;
    }

    /* ---------- Shorter programme names ----------
     * Programme names often repeat the channel name: "JAG: The Mission" on JAG, or the guide stores
     * the show "Murdertown" with the episode "Peterborough". To show only the useful part:
     *  1. Join the show name and episode title into one line: "Murdertown: Peterborough".
     *  2. While the line starts with the channel name followed by punctuation (or a season tag),
     *     cut it off. Spaces, punctuation and letter case are ignored when comparing, and extra
     *     words at either end of the channel name are allowed ("Melrose Place VIDDA").
     *  3. Drop a part that repeats the part before it: "The Mission: The Mission" -> "The Mission".
     * If nothing would be left, the original name is shown.
     */

    // Accents are ignored too: "Pokemon" matches the "Pokémon" channel.
    function fold(s) {
        s = s || '';
        return s.normalize ? s.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : s;
    }

    function squash(s) { return fold(s).toLowerCase().replace(/[^a-z0-9]/g, ''); }

    // The full channel name (any length, so "JAG" counts), then runs of its words with words
    // dropped from either end, longest first. Shorter runs need 4+ letters so "TV" never matches.
    function channelNameForms(ch) {
        var words = (ch.Name || '').split(/\s+/).filter(Boolean), forms = [];
        var full = squash(ch.Name);
        if (full) { forms.push(full); }
        for (var i = 0; i < words.length; i++) {
            for (var j = words.length; j > i; j--) {
                var f = squash(words.slice(i, j).join(''));
                if (f.length >= 4 && forms.indexOf(f) === -1) { forms.push(f); }
            }
        }
        return forms.sort(function (x, y) { return y.length - x.length; });
    }

    var SEASON_TAG = /^\s+((?:S\d+\s*(?:[-xE.]\s*\d+)?|Series\s+\d+|Season\s+\d+|Ep(?:isode)?\.?\s*\d+)\b.*)$/i;

    // Cut one channel name off the start of text. Returns the rest, '' if the text is only the
    // channel name, or null if it doesn't start with it.
    function cutChannelName(text, forms) {
        // Channels often drop a leading "The": "The Six Million Dollar Man" on "Six Million Dollar Man".
        var article = text.match(/^\s*(?:the|an?)\s+/i);
        if (article) {
            var r = cutChannelName(text.slice(article[0].length), forms);
            if (r !== null) { return r; }
        }
        for (var f = 0; f < forms.length; f++) {
            var want = forms[f], n = 0, i = 0;
            for (; i < text.length && n < want.length; i++) {
                var c = fold(text.charAt(i)).toLowerCase();
                if (/[a-z0-9]/.test(c)) {
                    if (c !== want.charAt(n)) { break; }
                    n++;
                }
            }
            if (n < want.length) { continue; }
            var rest = text.slice(i);
            if (/^[^A-Za-z0-9]*$/.test(rest)) { return ''; }
            // Punctuation that is a colon or is followed by a space (":", " - ", "...:"), so
            // "Monkeys" and "Monkey's Island" are left alone on the Monkey channel.
            var m = rest.match(/^\s*([^A-Za-z0-9\s]+)(\s*)(\S.*)$/);
            if (m && (m[2] || m[1].indexOf(':') !== -1)) { return m[3]; }
            // Season / episode tag straight after the name: "Most Haunted S16-23: ..." -> "S16-23: ...".
            var se = rest.match(SEASON_TAG);
            if (se) { return se[1]; }
            // Extra words then a colon: "Married to Medicine Los Angeles: ..." -> "Los Angeles: ...".
            var sub = rest.match(/^\s+([^:\s][^:]*:\s+\S.*)$/);
            if (sub) { return sub[1]; }
        }
        return null;
    }

    // Working out the short name is the slowest part of drawing a programme, so each
    // programme remembers its own (per channel and setting).
    function guideTitle(p, ch) {
        var key = (ch ? ch.Id : '') + '|' + (cfg.SimplifyProgrammeNames !== false);
        if (p.nnTitleKey !== key) { p.nnTitle = makeGuideTitle(p, ch); p.nnTitleKey = key; }
        return p.nnTitle;
    }

    function makeGuideTitle(p, ch) {
        if (cfg.SimplifyProgrammeNames === false) { return (p.Name || '') + (p.EpisodeTitle ? ': ' + p.EpisodeTitle : ''); }
        var name = p.Name || '';
        var text = name;
        if (p.EpisodeTitle && squash(p.EpisodeTitle) !== squash(name)) { text += ': ' + p.EpisodeTitle; }
        if (ch) {
            var forms = channelNameForms(ch);
            for (var k = 0; k < 4; k++) {
                var cut = cutChannelName(text, forms);
                if (!cut) { break; }
                text = cut;
            }
        }
        var parts = text.split(/\s*:\s+/), out = [];
        parts.forEach(function (part) {
            if (!out.length || squash(out[out.length - 1]) !== squash(part)) { out.push(part); }
        });
        return fixCaps(out.join(': ') || name);
    }

    // "MANS BEST FRIEND" -> "Mans Best Friend". Only parts written entirely in capitals with more
    // than one word are changed, so short names like "JAG" or "NCIS" and tags like "S16-23" stay.
    function fixCaps(text) {
        return (text || '').split(/(\s*:\s+)/).map(function (part) {
            var letters = part.replace(/[^A-Za-z]/g, '');
            if (letters.length < 2 || letters !== letters.toUpperCase() || !/[A-Za-z]\S*\s+\S*[A-Za-z]/.test(part)) { return part; }
            return part.toLowerCase().replace(/(^|[\s\-\/(\[&])([a-z])/g, function (m, pre, ch) { return pre + ch.toUpperCase(); });
        }).join('');
    }

    // Programme details. Stays open while moving between channels: shows a placeholder
    // while the next channel's guide loads instead of closing.
    function infoPanel(list, p) {
        var info = el('div', 'nn-info');
        // The name, then its time (and rating), on one line, leaving more room for the description.
        var line = el('div', 'nn-iline');
        info.appendChild(line);
        if (!p) {
            line.appendChild(el('b', null, list ? 'No guide information' : 'Loading\u2026'));
            info.appendChild(el('div', 'nn-ov', '\u00A0'));
            return info;
        }
        var t = p.Name + (p.EpisodeTitle ? ': ' + p.EpisodeTitle : '');
        if (cfg.SimplifyProgrammeNames !== false) { t = fixCaps(t); }
        line.appendChild(el('b', null, t));
        line.appendChild(el('span', 'nn-itime', fmtTime(new Date(p.StartDate)) + ' \u2013 ' + fmtTime(new Date(p.EndDate)) +
            (p.OfficialRating ? '  \u00B7  ' + p.OfficialRating : '')));
        info.appendChild(el('div', 'nn-ov', p.Overview || '\u00A0'));
        return info;
    }

    function cell(p, index, ch) {
        var c = el('div', 'nn-cell' + (index === state.col ? ' nn-sel' : ''));
        c.appendChild(el('div', 'nn-when', whenLabel(p)));
        var title = el('div', 'nn-title');
        var rec = recordState(p);
        if (rec !== 'none') {
            var dot = el('span', 'nn-rec');
            dot.title = rec === 'series' ? 'Series recording scheduled' : 'Recording scheduled';
            title.appendChild(dot);
            if (rec === 'series') { title.appendChild(el('span', 'nn-rec nn-rec2')); }
        }
        title.appendChild(document.createTextNode(guideTitle(p, ch)));
        c.appendChild(title);
        var start = new Date(p.StartDate).getTime(), end = new Date(p.EndDate).getTime(), now = Date.now();
        if (start <= now && end > start) {
            var bar = el('div', 'nn-bar');
            var fill = el('i');
            fill.style.width = Math.min(100, (now - start) / (end - start) * 100) + '%';
            bar.appendChild(fill);
            c.appendChild(bar);
        } else {
            // Keep the space for the progress bar so the banner doesn't change height.
            c.appendChild(el('div', 'nn-bar nn-nobar'));
        }
        c.title = p.Name;
        c.onclick = function () {
            if (state.col === index) { activate(); } else { state.col = index; state.selectedTime = new Date(p.StartDate).getTime(); bumpHide(); render(); }
        };
        return c;
    }

    function selectColumnForTime(list) {
        if (!list || !list.length) { state.col = 0; return; }
        if (!state.selectedTime) { state.col = 0; return; }
        var t = Math.max(state.selectedTime, Date.now());
        for (var i = 0; i < list.length; i++) {
            if (new Date(list[i].EndDate).getTime() > t) { state.col = i; return; }
        }
        state.col = list.length - 1;
    }

    function showChannelAt(index) {
        if (!state.channels.length) { return; }
        var n = state.channels.length;
        state.browseIndex = ((index % n) + n) % n;
        // The full-screen guide loads its own rows.
        if (state.full) { render(); return; }
        var ch = browsedChannel();
        var cached = state.programs[ch.Id];
        if (cached) { selectColumnForTime(cached.list); }
        render();
        loadPrograms(ch.Id).then(function (list) {
            if (browsedChannel() !== ch) { return; }
            selectColumnForTime(list);
            render();
        });
        // Warm the five channels either side, in one request, so surfing feels instant.
        var ids = [];
        for (var d = -5; d <= 5; d++) {
            var nb = state.channels[(((state.browseIndex + d) % n) + n) % n];
            if (nb && d && ids.indexOf(nb.Id) === -1) { ids.push(nb.Id); }
        }
        clearTimeout(showChannelAt.warm);
        showChannelAt.warm = setTimeout(function () { loadProgramsBulk(ids); }, 150);
    }

    function indexOfChannel(id, missing) {
        for (var i = 0; i < state.channels.length; i++) {
            if (state.channels[i].Id === id) { return i; }
        }
        if (missing !== undefined) { return missing; }
        // Not a favourite while only those are listed: the favourite that comes next in the list.
        return nextInList(id) % (state.channels.length || 1);
    }

    // Where a channel that isn't listed would go in the list.
    function nextInList(id) {
        var ch = state.allChannels.filter(function (c) { return c.Id === id; })[0];
        for (var i = 0; ch && i < state.channels.length; i++) {
            if (channelSort(ch, state.channels[i]) < 0) { return i; }
        }
        return ch ? state.channels.length : 0;
    }

    /* ---------- Favourites only ---------- */

    function stored(name) {
        try { return window.localStorage.getItem('nownext.' + name); } catch (e) { return null; }
    }

    function store(name, value) {
        try { window.localStorage.setItem('nownext.' + name, value); } catch (e) { /* ignore */ }
    }

    // Works out which channels are listed. With only the favourites, the channel being watched is listed too, so that
    // the banner and the guide start on it. keepId: another channel that stays listed whatever it is, so that one just
    // taken out of the favourites doesn't vanish from under the selection.
    function listChannels(keepId) {
        var only = null;
        if (stored('favourites') === '1') {
            only = state.allChannels.filter(function (c) { return isFavourite(c) || c.Id === state.currentChannelId || c.Id === keepId; });
        }
        state.favOnly = !!(only && only.some(isFavourite));
        state.channels = state.favOnly ? only : state.allChannels;
    }

    // Green button: list only the favourites, or everything again. The choice stays, on this device.
    function toggleFavOnly() {
        var ch = browsedChannel(), on = !state.favOnly;
        if (on && !state.allChannels.some(isFavourite)) {
            bumpHide();
            toast('No favourite channels yet. Press red (F) to add one');
            return;
        }
        store('favourites', on ? '1' : '0');
        listChannels();
        bumpHide();
        showChannelAt(indexOfChannel(ch && ch.Id));
        toast(on ? 'Favourites only' : 'All channels', true);
    }

    // The format (banner, half-screen guide or full-screen guide) stays as the user last chose it, on this device.
    function format() {
        var f = null;
        try { f = window.localStorage.getItem('nownext.format'); } catch (e) { /* ignore */ }
        // 'guide' was the half-screen guide, which the full-screen guide replaced.
        return f === 'guide' || f === 'full' ? 'full' : 'banner';
    }

    function setFormat(f) {
        try { window.localStorage.setItem('nownext.format', f); } catch (e) { /* ignore */ }
    }

    function currentFormat() { return state.full ? 'full' : 'banner'; }

    var NEXT_FORMAT = { banner: 'full', full: 'banner' };
    var FORMAT_LABEL = { banner: 'Banner', full: 'Guide' };

    function nextFormatLabel() { return FORMAT_LABEL[NEXT_FORMAT[currentFormat()]]; }

    // auto: opened by a channel change rather than a key press, so it hides itself again.
    function open(channelId, withInfo, auto) {
        // Changing channel while the details are showing keeps them showing.
        if (state.visible && state.info) { withInfo = true; }
        // Watching a channel from the full-screen guide keeps the guide open, as it is.
        if (auto && state.visible && state.full) {
            var browsed = browsedChannel();
            listChannels(browsed && browsed.Id);
            state.browseIndex = indexOfChannel(browsed && browsed.Id);
            render();
            return Promise.resolve();
        }
        freshSubtitled();
        var f = format();
        // The full-screen guide only opens when asked for; a channel change shows the banner.
        if (f === 'full' && !auto) { return openFull(channelId, withInfo); }
        return openBanner(channelId, withInfo);
    }

    function openBanner(channelId, withInfo) {
        return loadChannels().then(function () {
            if (!state.channels.length) { return; }
            state.visible = true;
            state.guide = false;
            state.full = false;
            state.info = !!withInfo;
            state.selectedTime = null;
            state.col = 0;
            ensureDom();
            listChannels();
            var index = indexOfChannel(channelId || state.currentChannelId);
            morph(root.classList.contains('nn-guide') && !root.classList.contains('nn-hidden'), function () {
                root.classList.remove('nn-hidden', 'nn-guide', 'nn-full');
                showChannelAt(index);
            });
            bumpHide();

        }).catch(function () { /* no live tv access */ });
    }

    function hide() {
        state.visible = false;
        state.guide = false;
        state.full = false;
        state.info = false;
        clearTimeout(state.hideTimer);
        if (root) { root.classList.add('nn-hidden'); root.classList.remove('nn-guide', 'nn-full'); }
    }

    function bumpHide() {
        clearTimeout(state.hideTimer);
        var secs = cfg.AutoHideSeconds;
        if (secs > 0 && (!state.guide || state.guideAuto)) {
            state.hideTimer = setTimeout(hide, (state.info ? secs * 2 : secs) * 1000);
        }
    }

    /* ---------- Favourites ---------- */

    function isFavourite(ch) { return !!(ch && ch.UserData && ch.UserData.IsFavorite); }

    function setFavourite(ch, on) {
        var userId = creds().userId;
        var path = '/UserFavoriteItems/' + ch.Id;
        var legacy = '/Users/' + userId + '/FavoriteItems/' + ch.Id;
        var method = on ? 'POST' : 'DELETE';
        return request(method, path, { userId: userId }).catch(function () {
            return request(method, legacy);
        });
    }

    function toggleFavourite() {
        var ch = browsedChannel();
        if (!ch) { return; }
        var on = !isFavourite(ch);
        ch.UserData = ch.UserData || {};
        ch.UserData.IsFavorite = on;
        saveChannels();
        bumpHide();
        render();
        setFavourite(ch, on).then(function () {
            toast(on ? 'Added to favourites' : 'Removed from favourites', true);
        }).catch(function () {
            ch.UserData.IsFavorite = !on;
            render();
            toast('Could not change favourite');
        });
    }

    function openFavourites(action) {
        open(state.currentChannelId).then(function () {
            if (!state.visible) { return; }
            if (action === 'fav') { toggleFavourite(); } else { toggleFavOnly(); }
        });
    }

    /* ---------- Layouts ---------- */

    // Blue button / G: switch between the banner and the full-screen guide, keeping the channel.
    function toggleGuide() {
        var ch = browsedChannel();
        var keepInfo = state.info;
        var next = NEXT_FORMAT[currentFormat()];
        setFormat(next);
        if (next === 'banner') {
            openBanner(ch && ch.Id, keepInfo);
        } else {
            openFull(ch && ch.Id, keepInfo);
        }
    }

    // Switch between the banner and the guide. Both share the bottom-left corner, so animating
    // the width and height grows or shrinks the panel from that corner.
    // The content is laid out at its final size from the start, pinned to the same corner,
    // so the panel's edge sweeps across finished content instead of squeezing it.
    function morph(animate, change) {
        if (!animate) { change(); return; }
        var from = root.getBoundingClientRect();
        root.classList.remove('nn-morph');
        root.style.top = root.style.width = root.style.height = '';
        morph.target = null;
        change();
        var to = root.getBoundingClientRect();
        morph.target = { width: to.width, height: to.height };
        morphWrap();
        root.style.top = 'auto';
        root.style.width = from.width + 'px';
        root.style.height = from.height + 'px';
        root.style.overflow = 'hidden';
        void root.offsetWidth;
        root.classList.add('nn-morph');
        root.style.width = to.width + 'px';
        root.style.height = to.height + 'px';
        // Tidy up when the animation ends (a slow TV can run past its nominal length).
        clearTimeout(morph.timer);
        root.removeEventListener('transitionend', morph.done);
        morph.done = function (e) {
            if (e && (e.target !== root || e.propertyName !== 'height')) { return; }
            clearTimeout(morph.timer);
            root.removeEventListener('transitionend', morph.done);
            morph.target = null;
            root.classList.remove('nn-morph');
            root.style.top = root.style.width = root.style.height = root.style.overflow = '';
            var w = root.querySelector('.nn-mwrap');
            if (w) {
                while (w.firstChild) { root.insertBefore(w.firstChild, w); }
                root.removeChild(w);
            }
        };
        root.addEventListener('transitionend', morph.done);
        morph.timer = setTimeout(morph.done, 1500);
    }

    function morphWrap() {
        if (!morph.target || !root || root.querySelector('.nn-mwrap')) { return; }
        var w = el('div', 'nn-mwrap');
        w.style.width = morph.target.width + 'px';
        w.style.height = morph.target.height + 'px';
        while (root.firstChild) { w.appendChild(root.firstChild); }
        root.appendChild(w);
    }

    /* ---------- Full-screen guide (blue button / G) ---------- */

    // A time grid of channels by time. Only the rows and hours on screen are loaded,
    // in one request per six-hour block, and the pages either side are fetched quietly
    // in the background so moving through the guide doesn't wait.
    var HALF_HOUR = 30 * 60 * 1000;
    var FULL_WINDOW = 4 * HALF_HOUR; // two hours across the screen
    var BLOCK = 6 * 60 * 60 * 1000;
    var gridCache = {}, gridPending = {}, gridQueue = {}, gridTimer = null;

    function floorHalfHour(t) { return Math.floor(t / HALF_HOUR) * HALF_HOUR; }

    function gridKey(id, block) { return id + '|' + block; }

    function dropGridChannel(id) {
        Object.keys(gridCache).forEach(function (k) { if (k.indexOf(id + '|') === 0) { delete gridCache[k]; } });
    }

    function gridQueueLoad(id, block) {
        var k = gridKey(id, block);
        var c = gridCache[k];
        if ((c && Date.now() - c.at < 10 * 60 * 1000) || gridPending[k]) { return; }
        gridPending[k] = true;
        (gridQueue[block] = gridQueue[block] || []).push(id);
        if (!gridTimer) { gridTimer = setTimeout(gridFlush, 0); }
    }

    function gridFlush() {
        gridTimer = null;
        var queue = gridQueue;
        gridQueue = {};
        return Promise.all(Object.keys(queue).map(function (b) {
            var block = +b, ids = queue[b];
            return request('GET', '/LiveTv/Programs', {
                channelIds: ids.join(','), userId: creds().userId,
                minEndDate: new Date(block * BLOCK).toISOString(), maxStartDate: new Date((block + 1) * BLOCK).toISOString(),
                sortBy: 'StartDate', sortOrder: 'Ascending', enableImages: false, enableUserData: false, fields: 'Overview,Genres'
            }).then(function (res) {
                var by = {}, t = Date.now();
                ids.forEach(function (id) { by[id] = []; });
                (res.Items || []).forEach(function (p) { if (by[p.ChannelId]) { by[p.ChannelId].push(p); } });
                ids.forEach(function (id) { gridCache[gridKey(id, block)] = { at: t, list: by[id] }; });
            }).catch(function () { /* leave the rows loading; they are asked for again on the next render */ })
                .then(function () { ids.forEach(function (id) { delete gridPending[gridKey(id, block)]; }); });
        })).then(function () {
            if (state.visible && state.full) { render(); }
        });
    }

    // Programmes on a channel between from and to, or null while any of it is still loading.
    function gridList(id, from, to, load) {
        var out = [], seen = {}, missing = false;
        for (var b = Math.floor(from / BLOCK); b <= Math.floor((to - 1) / BLOCK); b++) {
            var c = gridCache[gridKey(id, b)];
            if (!c || Date.now() - c.at >= 10 * 60 * 1000) { if (load !== false) { gridQueueLoad(id, b); } }
            if (!c) { missing = true; continue; }
            c.list.forEach(function (p) {
                if (seen[p.Id]) { return; }
                seen[p.Id] = true;
                if (new Date(p.EndDate).getTime() > from && new Date(p.StartDate).getTime() < to) { out.push(p); }
            });
        }
        if (missing) { return null; }
        return out.sort(function (a, b) { return new Date(a.StartDate) - new Date(b.StartDate); });
    }

    var rowFontKey = '', rowFontPx = 20;
    function fullRowCount() {
        applyTextSize();
        if (rowFontKey !== textSizeKey) {
            rowFontPx = parseFloat(window.getComputedStyle(root).fontSize) || 20;
            rowFontKey = textSizeKey;
        }
        var fontPx = rowFontPx;
        var n = Math.floor((window.innerHeight * 0.89 - fontPx * 11.3) / (fontPx * 2.2));
        var total = state.channels.length;
        n = Math.max(3, n);
        if (total <= n) { return total; } // a short list, such as a few favourites: all of it
        return n % 2 ? n : n - 1;
    }

    function rowChannels(n) {
        var half = (n - 1) / 2, total = state.channels.length, out = [];
        if (total <= n) {
            // Everything fits: the list stands still and the selection moves.
            return state.channels.map(function (ch, i) { return { idx: i, ch: ch, sel: i === state.browseIndex }; });
        }
        for (var k = -half; k <= half; k++) {
            var idx = (((state.browseIndex + k) % total) + total) % total;
            out.push({ idx: idx, ch: state.channels[idx], sel: k === 0 });
        }
        return out;
    }

    // The selected programme: the one on the focused channel at the focus time.
    function fullSelected() {
        var ch = browsedChannel();
        if (!ch) { return null; }
        var t = Math.max(state.fullTime, Date.now());
        // Only look as far as the screen shows: reaching into the next six hours made the selection
        // (and its yellow highlight) wait for listings that weren't needed yet.
        var list = gridList(ch.Id, t - 1, Math.max(t + 1, state.fullStart + FULL_WINDOW));
        if (!list || !list.length) { return null; }
        for (var i = 0; i < list.length; i++) {
            if (new Date(list[i].EndDate).getTime() > t) { return list[i]; }
        }
        return list[list.length - 1];
    }

    function fullMoveTime(delta) {
        var p = fullSelected(), now = Date.now();
        if (!p) {
            state.fullTime = Math.max(now, state.fullTime + delta * HALF_HOUR);
        } else if (delta < 0) {
            var start = new Date(p.StartDate).getTime();
            if (start <= now) { return; } // already on the programme that's on now
            state.fullTime = Math.max(now, start - 1);
            state.fullSnap = true;
        } else {
            state.fullTime = new Date(p.EndDate).getTime();
            state.fullSnap = true;
        }
        bumpHide();
        render();
    }

    // Keep the selected programme on screen: the grid moves in half-hour steps, never before now.
    function fullKeepInView(p) {
        var earliest = floorHalfHour(Date.now());
        var start = Math.max(new Date(p.StartDate).getTime(), Date.now());
        if (start < state.fullStart) { state.fullStart = Math.max(earliest, floorHalfHour(start)); }
        if (start >= state.fullStart + FULL_WINDOW - HALF_HOUR / 2) { state.fullStart = Math.max(earliest, floorHalfHour(start) - HALF_HOUR); }
        if (state.fullStart < earliest) { state.fullStart = earliest; }
    }

    function openFull(channelId, withInfo) {
        freshSubtitled();
        return loadChannels().then(function () {
            if (!state.channels.length) { return; }
            var now = Date.now();
            state.fullStart = floorHalfHour(now);
            state.fullTime = now;
            listChannels();
            state.browseIndex = indexOfChannel(channelId || state.currentChannelId);
            // Load the first page before opening, so the grid never opens empty (waits a moment at most).
            ensureDom();
            var probe = root.className;
            root.className = 'nn-guide nn-full';
            var n = fullRowCount();
            root.className = probe;
            rowChannels(Math.min(n, state.channels.length)).forEach(function (r) {
                gridList(r.ch.Id, state.fullStart, state.fullStart + FULL_WINDOW);
            });
            var load = gridTimer ? (clearTimeout(gridTimer), gridFlush()) : Promise.resolve();
            return Promise.race([load, new Promise(function (r) { setTimeout(r, 1500); })]);
        }).then(function () {
            if (!state.channels.length) { return; }
            state.visible = true;
            state.guide = true;
            state.full = true;
            state.guideAuto = false;
            state.info = !!withInfo;
            clearTimeout(state.hideTimer);
            ensureDom();
            var wasOpen = !root.classList.contains('nn-hidden');
            morph(wasOpen, function () {
                root.classList.remove('nn-hidden');
                root.classList.add('nn-guide', 'nn-full');
                render();
            });
        }).catch(function () { /* no live tv access */ });
    }

    function fullBlock(p, ch, idx, isSel, from, to) {
        var start = new Date(p.StartDate).getTime(), end = new Date(p.EndDate).getTime(), now = Date.now();
        var a = Math.max(start, from), z = Math.min(end, to);
        var b = el('div', 'nn-fprog' + (isSel ? ' nn-sel' : '') + (start <= now && end > now ? ' nn-fair' : ''));
        b.style.left = ((a - from) / (to - from) * 100) + '%';
        b.style.width = ((z - a) / (to - from) * 100) + '%';
        var rec = recordState(p);
        if (rec !== 'none') {
            b.appendChild(el('span', 'nn-rec'));
            if (rec === 'series') { b.appendChild(el('span', 'nn-rec nn-rec2')); }
        }
        b.appendChild(el('span', null, guideTitle(p, ch)));
        b.title = p.Name;
        b.onclick = function (e) {
            e.stopPropagation();
            if (isSel) { activate(); return; }
            state.fullTime = Math.max(start, Date.now());
            if (idx !== state.browseIndex) { showChannelAt(idx); } else { render(); }
        };
        return b;
    }

    function fullArrow(symbol, label, delta, show) {
        var b = el('button', 'nn-btn nn-farr' + (show ? '' : ' nn-ghide'), symbol);
        if (show) {
            b.title = label;
            b.onclick = function (e) { e.stopPropagation(); fullMoveTime(delta); };
        }
        return b;
    }

    var fullRowCache = {};

    // A changing stamp for the guide data a row shows, so a reused row is redrawn when it reloads.
    function gridStamp(id, from, to) {
        var out = '';
        for (var b = Math.floor(from / BLOCK); b <= Math.floor((to - 1) / BLOCK); b++) {
            var c = gridCache[gridKey(id, b)];
            if (!c || Date.now() - c.at >= 10 * 60 * 1000) { gridQueueLoad(id, b); }
            out += (c ? c.at : 0) + ',';
        }
        return out;
    }

    function fullRow(r, p, from, to, now) {
        var ch = r.ch;
        var row = el('div', 'nn-frow' + (r.sel ? ' nn-gsel' : '') + (ch.Id === state.currentChannelId ? ' nn-gcur' : ''));
        var chan = el('div', 'nn-gchan');
        if (ch.ImageTags && ch.ImageTags.Primary) {
            var img = el('img', 'nn-glogo');
            img.alt = '';
            img.src = serverBase() + '/Items/' + ch.Id + '/Images/Primary?maxHeight=80&tag=' + ch.ImageTags.Primary;
            chan.appendChild(img);
        } else {
            chan.appendChild(el('span', 'nn-glogo'));
        }
        var label = el('div', 'nn-glabel');
        label.appendChild(el('span', 'nn-gname', ch.Name));
        chan.appendChild(label);
        if (isFavourite(ch)) { chan.appendChild(el('span', 'nn-gfav', '\u2665')); }
        if (hasSubs(ch)) { chan.appendChild(ccBadge(hasSubs(ch))); }
        row.appendChild(chan);
        // Like the banner: arrows at the ends of the selected row move through time. The left one
        // only shows once you've moved past what's on now. Other rows keep the space so they line up.
        row.appendChild(fullArrow('\u25C0', 'Earlier', -1, r.sel && p && new Date(p.StartDate).getTime() > now));
        var track = el('div', 'nn-ftrack');
        var list = gridList(ch.Id, from, to);
        // The selected row keeps its yellow highlight even while its listings are still loading.
        if (!list) {
            track.appendChild(el('div', 'nn-fprog nn-fload' + (r.sel ? ' nn-sel' : ''), r.sel ? 'Loading\u2026' : '\u2026'));
        } else if (!list.length) {
            track.appendChild(el('div', 'nn-fprog nn-fload' + (r.sel ? ' nn-sel' : ''), 'No guide information'));
        } else {
            list.forEach(function (x) { track.appendChild(fullBlock(x, ch, r.idx, r.sel && p && x.Id === p.Id, from, to)); });
        }
        if (now >= from && now < to) {
            var line = el('div', 'nn-fnow');
            line.style.left = ((now - from) / FULL_WINDOW * 100) + '%';
            track.appendChild(line);
        }
        row.appendChild(track);
        row.appendChild(fullArrow('\u25B6', 'Later', 1, r.sel && !!p));
        row.onclick = function () { if (r.idx !== state.browseIndex) { showChannelAt(r.idx); } };
        return row;
    }

    function fullRuler(from, to) {
        var ruler = el('div', 'nn-fruler');
        ruler.appendChild(el('div', 'nn-fspace'));
        var ticks = el('div', 'nn-fticks');
        for (var tt = from; tt < to; tt += HALF_HOUR) {
            var lab = el('span', null, fmtTime(new Date(tt)));
            lab.style.left = ((tt - from) / FULL_WINDOW * 100) + '%';
            ticks.appendChild(lab);
        }
        ruler.appendChild(el('div', 'nn-farr nn-ghide'));
        ruler.appendChild(ticks);
        ruler.appendChild(el('div', 'nn-farr nn-ghide'));
        return ruler;
    }

    function renderFull() {
        var sel = browsedChannel();
        if (!sel) { return; }
        var now = Date.now();
        if (state.fullStart < floorHalfHour(now)) { state.fullStart = floorHalfHour(now); }
        var p = fullSelected();
        if (p) {
            if (state.fullSnap) { state.fullTime = Math.max(new Date(p.StartDate).getTime(), now); state.fullSnap = false; }
            fullKeepInView(p);
        }
        var from = state.fullStart, to = from + FULL_WINDOW;
        var parts = fullParts, next = {}, nodes = [];
        // The header, time ruler and footer rarely change while moving, so they are kept and reused.
        var reuse = function (name, key, build) {
            var hit = parts[name];
            var node = hit && hit.key === key ? hit.node : build();
            next[name] = { key: key, node: node };
            if (node) { nodes.push(node); }
            return node;
        };

        reuse('head', fmtClock() + '|' + isFavourite(sel) + '|' + hasSubs(sel) + '|' + state.favOnly, function () { return fullHead(sel); });
        renderFullBody(sel, p, from, to, now, reuse, nodes);
        fullParts = next;
        placeChildren(root, nodes);
    }

    // Puts exactly these nodes in parent, in order, touching only what changed, so the browser
    // only has to lay out the parts that are new.
    function placeChildren(parent, nodes) {
        // Take out what's no longer wanted first, so the rest don't all shift one by one.
        for (var c = parent.firstChild; c;) {
            var nextSibling = c.nextSibling;
            if (nodes.indexOf(c) === -1) { parent.removeChild(c); }
            c = nextSibling;
        }
        for (var i = 0; i < nodes.length; i++) {
            if (parent.childNodes[i] !== nodes[i]) { parent.insertBefore(nodes[i], parent.childNodes[i] || null); }
        }
        while (parent.childNodes.length > nodes.length) { parent.removeChild(parent.lastChild); }
    }

    var fullParts = {};

    function fullHead(sel) {
        var head = el('div', 'nn-head');
        var arrows = el('div', 'nn-arrows');
        var upBtn = el('button', 'nn-btn', '\u25B2');
        var downBtn = el('button', 'nn-btn', '\u25BC');
        upBtn.title = 'Channel up';
        downBtn.title = 'Channel down';
        upBtn.onclick = function () { moveChannel(-1); };
        downBtn.onclick = function () { moveChannel(1); };
        arrows.appendChild(upBtn);
        arrows.appendChild(downBtn);
        head.appendChild(arrows);
        head.appendChild(el('span', 'nn-name', 'TV Guide'));
        head.appendChild(heart(isFavourite(sel)));
        head.appendChild(ccBadge(hasSubs(sel)));
        head.appendChild(el('span', 'nn-clock', fmtClock()));
        var close = el('button', 'nn-btn', '\u2715');
        close.title = 'Close';
        close.onclick = hide;
        head.appendChild(close);
        return head;
    }

    function renderFullBody(sel, p, from, to, now, reuse, nodes) {
        // The details are always shown: the name with its time and channel on one line,
        // leaving two lines for the description.
        var det = el('div', 'nn-fdet');
        var line = el('div', 'nn-fline');
        det.appendChild(line);
        if (p) {
            var t = p.Name + (p.EpisodeTitle ? ': ' + p.EpisodeTitle : '');
            if (cfg.SimplifyProgrammeNames !== false) { t = fixCaps(t); }
            line.appendChild(el('b', null, t));
            line.appendChild(el('span', 'nn-fmeta', fmtTime(new Date(p.StartDate)) + ' \u2013 ' + fmtTime(new Date(p.EndDate)) +
                '  \u00B7  ' + (sel.ChannelNumber ? 'CH ' + sel.ChannelNumber + '  \u00B7  ' : '') + sel.Name + (p.OfficialRating ? '  \u00B7  ' + p.OfficialRating : '')));
            det.appendChild(el('div', 'nn-ov', p.Overview || '\u00A0'));
        } else {
            line.appendChild(el('b', null, (sel.ChannelNumber ? 'CH ' + sel.ChannelNumber + '  \u00B7  ' : '') + sel.Name));
            line.appendChild(el('span', 'nn-fmeta', gridList(sel.Id, from, to, false) ? 'No guide information' : 'Loading\u2026'));
        }
        nodes.push(det);

        reuse('ruler', from, function () { return fullRuler(from, to); });

        var rowsEl = reuse('rows', 'rows', function () { return el('div', 'nn-frows'); });
        var rowNodes = [];
        var n = fullRowCount();
        var minute = Math.floor(now / 30000), keep = {};
        rowChannels(n).forEach(function (r) {
            // Moving up or down only changes two rows (the old and new selection, plus the one that
            // scrolls in), so the others are reused as they are instead of being drawn again.
            var key = null;
            if (!r.sel) {
                key = [r.ch.Id, r.idx, from, minute, gridStamp(r.ch.Id, from, to), isFavourite(r.ch), hasSubs(r.ch), r.ch.Id === state.currentChannelId].join('|');
                var hit = fullRowCache[key];
                if (hit) { keep[key] = hit; rowNodes.push(hit); return; }
            }
            var row = fullRow(r, p, from, to, now);
            if (key) { keep[key] = row; }
            rowNodes.push(row);
        });
        fullRowCache = keep;
        placeChildren(rowsEl, rowNodes);

        reuse('foot', okHint(sel, p) + '|' + nextFormatLabel() + '|' + state.favOnly + '|' + subs.on + '|' + subs.known + '|' + subs.delay, function () { return footer(okHint(sel, p), false); });

        // Straight away, ask for the page above and below (only what isn't loaded or on its way),
        // so even fast scrolling finds its listings ready. Then, once it settles, two pages either side.
        var total0 = state.channels.length, half0 = Math.floor((n - 1) / 2);
        for (var k0 = -half0 - n; k0 <= half0 + n; k0++) {
            gridStamp(state.channels[(((state.browseIndex + k0) % total0) + total0) % total0].Id, from, to);
        }
        clearTimeout(renderFull.ahead);
        renderFull.ahead = setTimeout(function () {
            if (!state.visible || !state.full) { return; }
            var total = state.channels.length, half = Math.floor((n - 1) / 2);
            for (var k = -half - 2 * n; k <= half + 2 * n; k++) {
                var c = state.channels[(((state.browseIndex + k) % total) + total) % total];
                gridList(c.Id, from, to + HALF_HOUR * 4);
            }
        }, 300);
    }

    function moveChannel(delta) {
        bumpHide();
        showChannelAt(state.browseIndex + delta);
    }

    function moveTime(delta) {
        var ch = browsedChannel();
        var list = ch && (state.programs[ch.Id] || {}).list;
        if (!list || !list.length) { return; }
        state.col = Math.max(0, Math.min(list.length - 1, state.col + delta));
        state.selectedTime = state.col === 0 ? null : new Date(list[state.col].StartDate).getTime();
        bumpHide();
        render();
    }

    /* ---------- recording ---------- */

    function isFuture(p) { return new Date(p.StartDate).getTime() > Date.now(); }

    function hasTimer(p) { return !!p.TimerId && p.TimerStatus !== 'Cancelled'; }

    function recordState(p) {
        if (p.SeriesTimerId) { return 'series'; }
        return hasTimer(p) ? 'single' : 'none';
    }

    // OK on a future programme steps through:
    // nothing -> record it -> record the series -> cancel the series (keep this one) -> cancel it.
    function nextRecordStep(p) {
        var st = recordState(p);
        if (st === 'none') { return 'record'; }
        if (st === 'series') { return 'cancelSeries'; }
        if (p.IsSeries && !state.seriesDeclined[p.Id]) { return 'recordSeries'; }
        return 'cancel';
    }

    function recordHint(p) {
        return { record: 'Record', recordSeries: 'Record series', cancelSeries: 'Cancel series', cancel: 'Cancel recording' }[nextRecordStep(p)];
    }

    function okHint(ch, p) {
        if (state.full) { return p && isFuture(p) ? recordHint(p) : 'Watch'; }
        if (p && isFuture(p)) {
            if (!state.info) { return 'Info'; }
            if (state.cycleDone[p.Id] && recordState(p) === 'none') { return 'Hide info'; }
            return recordHint(p);
        }
        if (ch && ch.Id === state.currentChannelId) { return state.info ? 'Hide info' : 'Info'; }
        return 'Watch';
    }

    function reloadProgram(channelId, programId) {
        delete state.programs[channelId];
        dropGridChannel(channelId);
        return loadPrograms(channelId).then(function (list) {
            if (state.visible) { render(); }
            return list.filter(function (x) { return x.Id === programId; })[0];
        });
    }

    function timerDefaults(p) {
        return request('GET', '/LiveTv/Timers/Defaults', { programId: p.Id });
    }

    // Jellyfin's series recording also picks up an episode that is already on air.
    // Only future episodes are wanted, so cancel any that have already started.
    // (A cancelled series episode stays cancelled when Jellyfin refreshes the series.)
    function skipAiringEpisodes(channelId, programId) {
        return reloadProgram(channelId, programId).then(function (fresh) {
            if (!fresh || !fresh.SeriesTimerId) { return null; }
            return request('GET', '/LiveTv/Timers', { seriesTimerId: fresh.SeriesTimerId }).then(function (res) {
                var now = Date.now();
                var airing = (res && res.Items || []).filter(function (t) {
                    return t.Status !== 'Cancelled' && new Date(t.StartDate).getTime() <= now && new Date(t.EndDate).getTime() > now;
                });
                return Promise.all(airing.map(function (t) {
                    return request('DELETE', '/LiveTv/Timers/' + encodeURIComponent(t.Id));
                }));
            });
        });
    }

    function toggleRecording(p, channelId) {
        if (state.recordBusy) { return; }
        state.recordBusy = true;
        var step = nextRecordStep(p);
        var job;
        if (step === 'record') {
            job = timerDefaults(p).then(function (d) { return request('POST', '/LiveTv/Timers', null, d); })
                .then(function () {
                    delete state.seriesDeclined[p.Id];
                    delete state.cycleDone[p.Id];
                    return 'Recording scheduled';
                });
        } else if (step === 'recordSeries') {
            job = timerDefaults(p).then(function (d) { return request('POST', '/LiveTv/SeriesTimers', null, d); })
                .then(function () { return skipAiringEpisodes(channelId, p.Id); })
                .then(function () { return 'Series recording scheduled'; });
        } else if (step === 'cancelSeries') {
            job = request('DELETE', '/LiveTv/SeriesTimers/' + encodeURIComponent(p.SeriesTimerId))
                .then(function () { return reloadProgram(channelId, p.Id); })
                .then(function (fresh) {
                    state.seriesDeclined[p.Id] = true;
                    // Cancelling a series also removes its recordings; keep this one, as asked.
                    if (fresh && !hasTimer(fresh)) {
                        return timerDefaults(fresh).then(function (d) { return request('POST', '/LiveTv/Timers', null, d); });
                    }
                    return null;
                })
                .then(function () { return 'Series recording cancelled'; });
        } else {
            job = request('DELETE', '/LiveTv/Timers/' + encodeURIComponent(p.TimerId))
                .then(function () {
                    delete state.seriesDeclined[p.Id];
                    state.cycleDone[p.Id] = true;
                    return 'Recording cancelled';
                });
        }
        job.then(function (msg) {
            toast(msg, true);
            return reloadProgram(channelId, p.Id);
        }).catch(function (err) {
            console.warn('NowNext: recording change failed', err);
            toast(/40[13]/.test(String(err)) ? 'You don\u2019t have permission to manage recordings' : 'Could not change the recording');
        }).then(function () {
            state.recordBusy = false;
            bumpHide();
        });
    }

    // OK / tap on the selected programme: record future programmes, otherwise watch.
    function activate() {
        var ch = browsedChannel();
        var list = ch && (state.programs[ch.Id] || {}).list;
        var p = state.full ? fullSelected() : list && list[state.col];
        // The full-screen guide always shows the main details, so OK goes straight to recording or watching.
        // There's no info step there (the details are always on screen), so a future programme
        // goes straight to the next recording step, as the OK hint says.
        if (state.full) {
            if (!p || !isFuture(p)) { watch(); return; }
            delete state.cycleDone[p.Id];
            toggleRecording(p, ch.Id);
            return;
        }
        if (p && isFuture(p)) {
            // Show info first, then step through the recording options, then hide info.
            if (!state.info) {
                state.info = true;
            } else if (state.cycleDone[p.Id] && recordState(p) === 'none') {
                delete state.cycleDone[p.Id];
                state.info = false;
            } else {
                toggleRecording(p, ch.Id);
                return;
            }
            bumpHide();
            render();
            return;
        }
        if (ch.Id === state.currentChannelId) {
            // The programme you're watching: OK shows and hides its details.
            state.info = !state.info;
            bumpHide();
            render();
            return;
        }
        watch();
    }

    function watch() {
        var ch = browsedChannel();
        if (!ch) { return; }
        if (ch.Id === state.currentChannelId) { hide(); return; }
        tune(ch);
    }

    function numberKey(e) {
        var code = e.keyCode || e.which;
        var digit = String(code >= 96 ? code - 96 : code - 48);
        state.numberBuffer = (state.numberBuffer + digit).slice(-4);
        if (!numberEl) {
            numberEl = el('div');
            numberEl.id = 'nn-number';
            document.body.appendChild(numberEl);
        }
        numberEl.textContent = state.numberBuffer;
        numberEl.style.display = '';
        clearTimeout(state.numberTimer);
        state.numberTimer = setTimeout(function () {
            var wanted = state.numberBuffer;
            state.numberBuffer = '';
            numberEl.style.display = 'none';
            loadChannels().then(function () {
                var match = state.allChannels.filter(function (c) { return String(c.ChannelNumber) === wanted; })[0] ||
                    state.allChannels.filter(function (c) { return parseFloat(c.ChannelNumber) === parseFloat(wanted); })[0];
                if (match) { tune(match); } else { toast('No channel ' + wanted); }
            });
        }, 1500);
    }

    /* ---------- input ---------- */

    // Channel Up / Down (Page Up / Down on a keyboard) change channel straight away,
    // whether or not the banner is open. The arrow keys only browse.
    function channelStep(delta) {
        loadChannels().then(function () {
            var n = state.channels.length;
            if (!n) { return; }
            var i = indexOfChannel(state.currentChannelId, -1);
            i = i >= 0 ? i + delta : nextInList(state.currentChannelId) + (delta > 0 ? 0 : -1);
            tune(state.channels[((i % n) + n) % n]);
        });
    }

    function onKey(e) {
        if (typingInField() || e.ctrlKey || e.altKey || e.metaKey) { return; }
        var action = keyAction(e);
        if (!action) { return; }

        // The subtitle timing bar takes Left and Right while it shows, and OK or Back closes it.
        if (timing.node && (action === 'left' || action === 'right' || action === 'ok' || action === 'back')) {
            if (action === 'left' || action === 'right') { shiftSubs(action === 'right' ? 1 : -1); } else { hideTiming(); }
            e.preventDefault();
            e.stopImmediatePropagation();
            return;
        }

        if (state.visible) {
            if (!videoPlaying()) { hide(); return; }
            if (state.guide && state.guideAuto) { state.guideAuto = false; clearTimeout(state.hideTimer); }
            switch (action) {
                case 'up': moveChannel(-1); break;
                case 'down': moveChannel(1); break;
                case 'left': if (state.full) { fullMoveTime(-1); break; } moveTime(-1); break;
                case 'right': if (state.full) { fullMoveTime(1); break; } moveTime(1); break;
                case 'guide': toggleGuide(); break;
                case 'chUp': channelStep(1); break;
                case 'chDown': channelStep(-1); break;
                case 'ok': activate(); break;
                case 'info': if (state.full) { break; } state.info = !state.info; bumpHide(); render(); break; // the full-screen guide always shows the details
                case 'back': hide(); break;
                case 'digit': numberKey(e); break;
                case 'fav': toggleFavourite(); break;
                case 'favOnly': toggleFavOnly(); break;
                case 'subs': toggleSubs(); break;
                default: return;
            }
            e.preventDefault();
            e.stopImmediatePropagation();
            return;
        }

        if (!liveTvPlaying()) { return; }
        if (LETTER_KEYS[e.key] && (action === 'fav' || action === 'favOnly' || action === 'subs')) { return; }
        switch (action) {
            case 'guide':
                setFormat('full');
                openFull(state.currentChannelId);
                break;
            case 'fav':
            case 'favOnly':
                openFavourites(action);
                break;
            case 'subs':
                toggleSubs();
                break;
            case 'chUp':
            case 'chDown':
                channelStep(action === 'chUp' ? 1 : -1);
                break;
            case 'up':
            case 'down':
                if (!cfg.ArrowKeysOpenBanner || osdOpen()) { return; }
                open(state.currentChannelId);
                break;
            case 'info':
                open(state.currentChannelId, true);
                break;
            case 'digit':
                numberKey(e);
                break;
            default:
                return;
        }
        e.preventDefault();
        e.stopImmediatePropagation();
    }

    // Add a guide button to the player's own control bar, next to Settings, so it shows
    // whenever the player controls do (tap on phones, mouse move on desktop).
    function makeOsdButton(settings) {
        var btn = settings.cloneNode(true);
        btn.classList.remove('btnVideoOsdSettings', 'hide');
        btn.classList.add('btnNowNext');
        btn.title = 'Now and Next';
        btn.setAttribute('aria-label', 'Now and Next');
        var icon = btn.querySelector('.material-icons');
        if (icon) {
            icon.classList.remove('settings');
            icon.classList.add('live_tv');
        }
        btn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            open(state.currentChannelId);
        });
        settings.parentNode.insertBefore(btn, settings);
        return btn;
    }

    var lastSessionNudge = 0;

    // jellyfin-web builds a new player page for each playback (including channel changes)
    // and keeps old ones in the page, so every player control bar gets its own button.
    function ensureOsdButton() {
        if (!state.currentChannelId && videoPlaying() && Date.now() - lastSessionNudge > 2000) {
            // The 4-second session poll may not have seen the new channel yet.
            lastSessionNudge = Date.now();
            refreshSession().then(ensureOsdButton);
        }
        var wanted = cfg.ShowGuideButton && liveTvPlaying();
        var bars = document.querySelectorAll('.videoOsdBottom .btnVideoOsdSettings');
        for (var i = 0; i < bars.length; i++) {
            var settings = bars[i];
            if (!settings.parentNode) { continue; }
            var btn = settings.parentNode.querySelector('.btnNowNext');
            if (!btn && wanted) { btn = makeOsdButton(settings); }
            if (btn) { btn.classList.toggle('hide', !wanted); }
        }
    }

    /* ---------- Subtitles ----------
     * Jellyfin can't show subtitles on live channels, so the TV plugins (Pluto TV first) read them and this draws them.
     * Every subtitle has a time on the stream's own clock. Players count from zero instead, so the start of the
     * stream this player got has to be added:
     *  - given the stream as it is (LG and other TVs), the server saw where it began;
     *  - through hls.js (browsers, the Android app), hls.js knows;
     *  - otherwise it is worked out from how far the player has loaded, which can be a few seconds out.
     */

    var subs = {
        on: stored('subtitles') === '1',
        delay: parseFloat(stored('subtitleDelay')) || 0,
        stream: null, known: false, track: null, rev: 0, start: null, hlsStart: null, edge: 0, edgeOffset: null,
        src: '', id: null, edgeAt: 0, from: 0, opening: null, waiting: false, close: false,
        cues: [], busy: false, asked: 0, told: false, shown: '', node: null
    };

    function toggleSubs() {
        subs.on = !subs.on;
        subs.told = !subs.on;
        store('subtitles', subs.on ? '1' : '0');
        if (subs.on) { showTiming('Subtitles on'); } else { hideTiming(); toast('Subtitles off', true); }
        subs.asked = 0;
        if (subs.on) { subsTick(); } else { drawSubs(''); }
        if (state.visible) { bumpHide(); render(); }
    }

    // Moves the subtitles for a player that reports its position a little off: + brings them forward, - holds them
    // back, a quarter of a second at a time. Kept on this device.
    function shiftSubs(dir) {
        subs.delay = Math.max(-10, Math.min(10, Math.round((subs.delay - dir * 0.25) * 100) / 100));
        store('subtitleDelay', String(subs.delay));
        showTiming(dir > 0 ? 'Advancing subtitles' : 'Delaying subtitles');
        if (state.visible) { bumpHide(); render(); }
    }

    // How far they are brought forward (+) or held back (-).
    function shiftLabel() { return (subs.delay < 0 ? '+' : subs.delay > 0 ? '\u2212' : '') + Math.abs(subs.delay) + 's'; }

    // The timing bar: shows for a few seconds after the subtitles are turned on or moved. While it does, Left and Right
    // move them, so any remote can, without a pointer.
    var timing = { node: null, timer: null };

    function showTiming(msg) {
        ensureDom();
        hideTiming();
        var old = document.getElementById('nn-toast');
        if (old) { old.remove(); }
        var bar = el('div');
        bar.id = 'nn-timing';
        bar.appendChild(el('div', 'nn-tmsg', msg));
        var row = el('div', 'nn-trow');
        [['\u25C0 \u2212', -1], [shiftLabel(), 0], ['+ \u25B6', 1]].forEach(function (b) {
            var node = el(b[1] ? 'button' : 'span', b[1] ? 'nn-tbtn' : 'nn-tnow', b[0]);
            if (b[1]) {
                node.title = b[1] > 0 ? 'Subtitles earlier' : 'Subtitles later';
                node.onclick = function (e) { e.stopPropagation(); shiftSubs(b[1]); };
            }
            row.appendChild(node);
        });
        bar.appendChild(row);
        document.body.appendChild(bar);
        timing.node = bar;
        timing.timer = setTimeout(hideTiming, 7000);
    }

    function hideTiming() {
        clearTimeout(timing.timer);
        if (timing.node && timing.node.parentNode) { timing.node.parentNode.removeChild(timing.node); }
        timing.node = null;
    }

    function subsVideo() {
        return document.querySelector('.videoPlayerContainer video, video.htmlvideoplayer');
    }

    function subsPlayer() {
        var pm = findPlaybackManager();
        try { return pm && (typeof pm.getCurrentPlayer === 'function' ? pm.getCurrentPlayer() : pm._currentPlayer) || null; } catch (e) { return null; }
    }

    function liveStreamId(video) {
        var m = /[?&]LiveStreamId=([^&#]+)/i.exec(video.currentSrc || video.src || '');
        if (m) { return decodeURIComponent(m[1]); }
        var pm = findPlaybackManager(), player = subsPlayer();
        try {
            var source = pm && player && typeof pm.currentMediaSource === 'function' ? pm.currentMediaSource(player) : null;
            return source && source.LiveStreamId || null;
        } catch (e) {
            return null;
        }
    }

    // TVs get the address of the stream itself, with its own id in it.
    function streamFile(video) {
        var m = /\/LiveStreamFiles\/([^\/?#]+)/i.exec(video.currentSrc || video.src || '');
        return m ? m[1] : '';
    }

    // Jellyfin runs an ffmpeg for every player that gets HLS. This says which one is ours.
    function playSessionId(video) {
        var player = subsPlayer(), hls = player && player._hlsPlayer;
        var m = /[?&]PlaySessionId=([^&#]+)/i.exec(hls && hls.url || video.currentSrc || video.src || '');
        return m ? decodeURIComponent(m[1]) : '';
    }

    // Jellyfin runs ffmpeg with "-max_delay 5000000", and its MPEG-TS pieces then start at twice that: 10 seconds more
    // than the stream's own clock. MP4 pieces keep the clock.
    function hlsShift(hls) {
        var level = hls.levels && hls.levels[Math.max(0, hls.currentLevel)];
        var pieces = level && level.details && level.details.fragments;
        return pieces && pieces.length && /\.ts(\?|$)/i.test(pieces[0].url || pieces[0].relurl || '') ? 10 : 0;
    }

    function onHls(video) {
        var player = subsPlayer(), hls = player && player._hlsPlayer;
        return !!(hls && hls.media === video) || /\.m3u8/i.test(video.currentSrc || video.src || '');
    }

    // Everything known about the stream goes: another one starts, also when it is the same channel again.
    function forgetStream() {
        subs.known = false;
        subs.track = null;
        subs.rev = 0;
        subs.start = null;
        subs.hlsStart = null;
        subs.edge = 0;
        subs.edgeOffset = null;
        subs.cues = [];
        subs.id = null;
        subs.from = 0;
        subs.opening = null;
        subs.waiting = false;
    }

    // A TV that can't jump in a live stream asks for it again, and gets it from now on, while its clock may say anything. So
    // for every connection it is noted what the clock said as the picture first moved: "from".
    var clock = { video: null, src: '', from: 0, sought: null, moved: true, at: 0 };

    function noteSeek() {
        clock.sought = this.currentTime;
        clock.moved = false;
        clock.at = this.currentTime;
        if (!onHls(this)) { subs.edgeOffset = null; }
    }

    function watchClock(video) {
        var src = video.currentSrc || video.src || '', at = video.currentTime;
        if (video !== clock.video || src !== clock.src) {
            if (video !== clock.video) {
                if (clock.video) { clock.video.removeEventListener('seeking', noteSeek); }
                video.addEventListener('seeking', noteSeek);
            }
            clock.video = video;
            clock.src = src;
            clock.from = 0;
            clock.sought = null;
            clock.moved = false;
            clock.at = at;
            return;
        }
        if (!clock.moved && !video.seeking && !video.paused) {
            var step = at - clock.at;
            if (step > 0 && step < 1) {
                clock.moved = true;
                var late = clock.sought === null ? -9 : clock.at - clock.sought;
                // It counts from the first sound, and the first picture can be a few seconds later.
                clock.from = late > -1.5 && late < 7 ? clock.sought : clock.at < 7 ? 0 : clock.at;
            }
        }
        clock.at = at;
    }

    function loadedTo(video) {
        return video.buffered && video.buffered.length ? video.buffered.end(video.buffered.length - 1) : 0;
    }

    // Nothing can be loaded that wasn't sent yet, so a start that says so is not the player's.
    function possible(video, start) {
        return !subs.edge || Math.max(loadedTo(video), video.currentTime) + start <= subs.edge + (Date.now() - subs.edgeAt) / 1000 + 3;
    }

    // Where the player is on the stream's clock, in seconds, or null.
    function subsPosition(video) {
        var at = video.currentTime;
        var player = subsPlayer(), hls = player && player._hlsPlayer;
        if (hls && hls.media === video) {
            var from = hls.streamController && hls.streamController.initPTS, last = null;
            for (var i = 0; from && i < from.length; i++) { if (from[i]) { last = from[i]; } }
            if (last && last.timescale) {
                // When it copies the picture, Jellyfin also starts its clock again from zero.
                var base = last.baseTime / last.timescale - hlsShift(hls);
                if (base < 0.9 && subs.hlsStart) { base += subs.hlsStart; }
                return at + base;
            }
        } else if (subs.start !== null) {
            if (at >= subs.from - 1 && possible(video, subs.start - subs.from)) { return at - subs.from + subs.start; }
            // Some players report the stream's own time instead of counting from zero.
            if (subs.start > 20 && at >= subs.start - 1 && possible(video, 0)) { return at; }
        } else if (subs.hlsStart !== null && subs.edgeOffset !== null && possible(video, subs.hlsStart) && subs.edgeOffset - subs.hlsStart < 40) {
            // A TV that plays HLS by itself counts from the first piece.
            return at + subs.hlsStart;
        }
        return subs.edgeOffset === null ? null : at + subs.edgeOffset;
    }

    // parts: [[words, colour or null], ...], as the BBC gives each speaker a colour.
    function drawSubs(text, parts) {
        if (text === subs.shown && (!text || subs.node && subs.node.parentNode)) { placeSubs(); return; }
        subs.shown = text;
        if (!text) {
            if (subs.node && subs.node.parentNode) { subs.node.parentNode.removeChild(subs.node); }
            return;
        }
        ensureDom();
        if (!subs.node) {
            subs.node = el('div');
            subs.node.id = 'nn-subs';
        }
        subs.node.textContent = '';
        var box = el('span', null, parts ? '' : text);
        for (var i = 0; parts && i < parts.length; i++) {
            var words = el('span', null, parts[i][0]);
            if (/^#[0-9a-f]{6}$/i.test(parts[i][1] || '')) { words.style.color = parts[i][1]; }
            box.appendChild(words);
        }
        subs.node.appendChild(box);
        if (!subs.node.parentNode) { document.body.appendChild(subs.node); }
        placeSubs();
    }

    // Above the banner or the player's controls while they show.
    function placeSubs() {
        if (!subs.shown || !subs.node) { return; }
        var bottom = '';
        if (state.visible && !state.full && root) {
            bottom = Math.round(window.innerHeight - root.getBoundingClientRect().top + window.innerHeight * 0.02) + 'px';
        } else if (osdOpen()) {
            bottom = '24vh';
        }
        if (subs.node.style.bottom !== bottom) { subs.node.style.bottom = bottom; }
        var display = state.full ? 'none' : '';
        if (subs.node.style.display !== display) { subs.node.style.display = display; }
    }

    function askSubs(video, stream) {
        subs.busy = true;
        subs.asked = Date.now();
        var src = subs.src;
        request('GET', '/NowNext/Subtitles', { liveStreamId: stream, file: streamFile(video), deviceId: creds().deviceId, playSessionId: playSessionId(video), hls: onHls(video), since: subs.rev }).then(function (r) {
            if (!r || subs.stream !== stream || subs.src !== src) { return; }
            if (r.known && subs.id && r.id !== subs.id) {
                // The channel was opened again: these are the subtitles since a point in the old stream
                forgetStream();
                subs.asked = 0;
                return;
            }
            if (r.known) { subs.id = r.id; }
            var newlyKnown = r.known !== subs.known;
            subs.known = !!r.known;
            subs.track = r.track;
            if (typeof r.start === 'number') {
                if (r.opening !== subs.opening) {
                    subs.opening = r.opening;
                    subs.waiting = true;
                }
                subs.start = r.start;
            }
            if (typeof r.hlsStart === 'number') { subs.hlsStart = r.hlsStart; }
            if (!subs.on) { return; }
            if (!r.known || r.track === false) {
                if (!subs.told && (r.track === false || Date.now() - subs.since > 12000)) {
                    subs.told = true;
                    toast(r.known ? 'This channel has no subtitles' : 'No subtitles for this channel yet');
                }
            } else if (r.track) {
                subs.told = true;
            }
            subs.rev = r.rev || 0;
            subs.edge = r.edge || 0;
            subs.edgeAt = Date.now();
            var loaded = loadedTo(video);
            if (subs.edge && loaded) {
                // Loading comes in bursts: the smallest difference seen is the nearest to the truth.
                var offset = subs.edge - loaded;
                if (subs.edgeOffset === null || offset < subs.edgeOffset) { subs.edgeOffset = offset; }
            }
            if ((r.cues || []).length && state.currentChannelId && hasSubs({ Id: state.currentChannelId }) !== 2) {
                // Seen for ourselves before the plugin's daily check did.
                var ids = Object.keys(subtitled);
                setSubtitled(ids.filter(function (id) { return subtitled[id] === 2; }).concat(state.currentChannelId), ids);
            }
            (r.cues || []).forEach(function (c) {
                for (var i = 0; i < subs.cues.length; i++) {
                    if (subs.cues[i].i === c.i) { subs.cues[i] = c; return; }
                }
                subs.cues.push(c);
            });
            if (subs.cues.length > 400) { subs.cues = subs.cues.slice(-300); }
            if (newlyKnown && state.visible) { render(); }
        }).catch(function () { /* asked again soon */ }).then(function () { subs.busy = false; });
    }

    function subsTick() {
        var video = subsVideo();
        if (video) { watchClock(video); }
        if (!subs.on) { video = null; }
        if (timing.node && !videoPlaying()) { hideTiming(); }
        if (!video || !liveTvPlaying()) {
            if (subs.shown) { drawSubs(''); }
            return;
        }
        if (!subs.busy && Date.now() - subs.asked >= (subs.known && subs.track === false ? 15000 : subs.close ? 600 : 2000)) {
            var stream = liveStreamId(video) || streamFile(video);
            var src = video.currentSrc || video.src || '';
            if (stream !== subs.stream || src !== subs.src) {
                subs.stream = stream;
                subs.src = src;
                forgetStream();
                subs.since = Date.now();
            }
            if (stream) { askSubs(video, stream); } else { subs.asked = Date.now(); }
        }
        if (subs.waiting && clock.moved) {
            subs.from = clock.from;
            subs.waiting = false;
        }
        var at = subs.cues.length && !subs.waiting ? subsPosition(video) : null;
        // Right behind what is being sent, as after a jump on a TV, new subtitles are needed almost as they come in.
        subs.close = at !== null && subs.edge > 0 && subs.edge + (Date.now() - subs.edgeAt) / 1000 - at < 8;
        if (at === null) { drawSubs(''); return; }
        at -= subs.delay;
        var now = [];
        for (var i = 0; i < subs.cues.length; i++) {
            var c = subs.cues[i];
            if (c.s <= at && at < c.e) { now.push(c); }
        }
        now.sort(function (a, b) { return a.s - b.s || a.i - b.i; });
        now = now.slice(-2);
        var parts = [];
        now.forEach(function (c, n) {
            if (n) { parts.push(['\n', null]); }
            parts = parts.concat(c.p || [[c.t, null]]);
        });
        drawSubs(now.map(function (c) { return c.t; }).join('\n'), parts);
    }

    /* ---------- On Now on the home page ---------- */

    // Jellyfin only loads the home page's On Now row once: going back to the page shows the same
    // cards again, however old. The row knows how to load itself, it just isn't asked to.
    // This leans on how Jellyfin builds its home page. If that changes, or there is no Live TV section,
    // no row is found and nothing happens. Errors stay in here, so the guide always carries on.
    function safely(work) {
        return function (e) {
            try { work(e); } catch (err) { /* the home page isn't as expected: leave it alone */ }
        };
    }

    function onNowRows(within) {
        return Array.prototype.filter.call(within.querySelectorAll('#homeTab .itemsContainer'), function (row) {
            // The Live TV section is the one with the Programs, Guide, Channels... buttons above its row.
            return typeof row.fetchData === 'function' && typeof row.getItemsHtml === 'function' &&
                typeof row.refreshItems === 'function' &&
                row.parentContainer && typeof row.parentContainer.querySelector === 'function' && row.parentContainer.querySelector('a[href*="livetv?tab="]');
        });
    }

    // Jellyfin moves the focus to the first card when the programme it was on has ended.
    // Put it on what that channel shows now instead.
    function keepOnNowFocus(row) {
        if (row.__nowNextFocus) { return; }
        row.__nowNextFocus = true;
        var html = row.getItemsHtml, after = row.afterRefresh, was = null;
        var note = safely(function () {
            was = null;
            var card = document.activeElement;
            if (card && row.contains(card)) { was = { id: card.getAttribute('data-id'), channel: card.getAttribute('data-channelid') }; }
        });
        var restore = safely(function () {
            if (!was || !was.channel || row.querySelector('[data-id="' + was.id + '"]')) { return; }
            var card = row.querySelector('[data-channelid="' + was.channel + '"]');
            if (card) { card.focus(); }
        });
        // Jellyfin's own functions get exactly what it gave them, and still run if ours fail.
        row.getItemsHtml = function () { note(); return html.apply(row, arguments); };
        row.afterRefresh = function () {
            var result = after ? after.apply(row, arguments) : undefined;
            restore();
            return result;
        };
    }

    // Leaving the home page: have the row load again when the page comes back.
    var onViewHide = safely(function (e) {
        if (!e.target || e.target.id !== 'indexPage') { return; }
        onNowRows(e.target).forEach(function (row) {
            keepOnNowFocus(row);
            row.needsRefresh = true;
        });
    });

    // While the home page is showing (or the TV wakes up on it), load the row again once a programme
    // in it has ended.
    var refreshOnNow = safely(function () {
        var page = document.querySelector('#indexPage:not(.hide)');
        if (!page || document.hidden) { return; }
        var now = Date.now();
        onNowRows(page).forEach(function (row) {
            if (row.paused || now - (row.__nowNextAt || 0) < 60000) { return; }
            var ended = Array.prototype.some.call(row.querySelectorAll('[data-enddate]'), function (card) {
                return new Date(card.getAttribute('data-enddate')).getTime() <= now;
            });
            if (!ended) { return; }
            row.__nowNextAt = now;
            keepOnNowFocus(row);
            Promise.resolve(row.refreshItems()).catch(function () { /* try again in a minute */ });
        });
    });

    /* ---------- a row for every category on Live TV's Programs page ---------- */

    // Jellyfin's Programs page has fixed rows: On Now, Shows, Movies, Sports, For Kids and News. These go below them, one
    // for each other category in the guide. They use Jellyfin's own classes, so they follow its theme and remote control.
    // A row's programmes load when it is nearly on screen, one row at a time, so dozens of rows don't swamp a small server.
    var ROWS_STALE_MS = 5 * 60 * 1000; // as long as Jellyfin keeps its own rows
    var rows = { box: null, list: [], busy: false, loadingBox: false, at: 0, triedAt: 0 };

    // The remote goes to whatever is nearest, and a title only as wide as its words is far from all but the first cards of the
    // row above, so it was skipped. As wide as the page, it is always next. Jellyfin's own rows on the page get the same.
    function widenTitles() {
        if (document.getElementById('nnRowTitles')) { return; }
        var title = '.layout-tv #liveTvSuggestedPage .pageTabContent[data-index="0"] .sectionTitleTextButton';
        var lit = 'background:#00a4dc;background:var(--jf-palette-primary-main,#00a4dc);color:#fff;border-radius:.2em';
        var style = el('style', '', title + '{width:100%;box-sizing:border-box;margin-right:0;text-align:left;justify-content:flex-start}' +
            // Jellyfin colours and enlarges the whole link, which would now be a bar that sticks out of the screen: only colour the name.
            title + ':focus{background:none!important;transform:none!important;-webkit-transform:none!important;box-shadow:none!important;outline:none!important}' +
            title + ':focus .sectionTitle{' + lit + ';padding:0 .3em;margin-left:-.3em}');
        style.id = 'nnRowTitles';
        document.head.appendChild(style);
    }

    // Where Jellyfin's own rows are, while the Programs page is showing. The two layouts build the page differently.
    function programsHome() {
        var tab = document.querySelector('#liveTvSuggestedPage:not(.hide) .pageTabContent[data-index="0"]');
        if (tab) { return tab.offsetWidth ? { el: tab, scrollX: !!tab.querySelector('.itemsContainer.scrollX') } : null; }
        var page = document.querySelector('#liveTvPage:not(.hide)');
        var link = page && Array.prototype.filter.call(page.querySelectorAll('a[href*="type=Programs"]'), function (a) {
            return !rows.box || !rows.box.contains(a);
        })[0];
        return link ? { el: page, scrollX: true, modern: true } : null;
    }

    var checkRows = safely(function () {
        if (!cfg.CategoryRows || document.hidden || videoPlaying()) { return; }
        var home = programsHome();
        if (!home) {
            // The newer layout swaps the page's contents when the tab changes: take ours away with them.
            if (rows.box && rows.box.parentNode && rows.box.parentNode.id === 'liveTvPage') { rows.box.parentNode.removeChild(rows.box); }
            return;
        }
        if (rows.box && Date.now() - rows.at < 30 * 60 * 1000) {
            if (rows.box.parentNode !== home.el || rows.box.nextElementSibling) {
                if (rows.home && rows.home.modern !== home.modern) { rows.box = null; checkRows(); return; }
                home.el.appendChild(rows.box);
            }
            loadNextRow();
            return;
        }
        if (rows.loadingBox || Date.now() - rows.triedAt < 10000) { return; }
        rows.loadingBox = true;
        widenTitles();
        rows.triedAt = Date.now();
        request('GET', '/NowNext/Categories').then(function (list) {
            rows.loadingBox = false;
            buildRows(home, list || []);
            checkRows();
        }).catch(function () { rows.loadingBox = false; });
    });

    function buildRows(home, list) {
        var ids = list.map(function (c) { return c.Id; }).join();
        rows.at = Date.now();
        // Nothing new: leave the rows, and whatever the remote is on, as they are.
        if (rows.box && rows.ids === ids && rows.home.modern === home.modern) { return; }
        if (rows.box && rows.box.parentNode) { rows.box.parentNode.removeChild(rows.box); }
        rows.ids = ids;
        rows.home = home;
        rows.box = el('div', 'nnCategoryRows');
        rows.list = list.map(function (c) {
            var section = el('div', 'verticalSection');
            var title = el('div', 'sectionTitleContainer sectionTitleContainer-cards padded-left');
            var link = el('a', 'button-flat button-flat-mini sectionTitleTextButton emby-button');
            link.href = '#/list?type=Programs&genreId=' + encodeURIComponent(c.Id) + (c.NotMovies ? '&IsMovie=false' : '') + '&serverId=' + encodeURIComponent(serverId() || '');
            var name = el('h2', 'sectionTitle sectionTitle-cards', c.Name);
            name.style.cssText = 'display:inline-block;vertical-align:middle';
            link.appendChild(name);
            var more = el('span', 'material-icons chevron_right');
            more.setAttribute('aria-hidden', 'true');
            link.appendChild(more);
            title.appendChild(link);
            section.appendChild(title);
            // As HTML, so that Jellyfin turns it into one of its own rows, with its clicks and menus.
            section.insertAdjacentHTML('beforeend', '<div is="emby-itemscontainer" class="itemsContainer padded-left padded-right ' +
                (home.scrollX ? 'scrollX hiddenScrollX' + (tvLayout() ? ' smoothScrollX' : '') : 'vertical-wrap') + '"></div>');
            var items = section.lastChild;
            items.style.minHeight = '14em';
            if (home.modern && window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches) { addArrows(section, items); }
            rows.box.appendChild(section);
            return { id: c.Id, name: c.Name, section: section, items: items, at: 0 };
        });
    }

    function tvLayout() { return document.documentElement.classList.contains('layout-tv'); }

    // With a mouse there is no swiping, so the newer layout has arrows next to the title.
    function addArrows(section, items) {
        var box = el('div', 'emby-scrollbuttons padded-right');
        [['chevron_left', -1, 'Previous'], ['chevron_right', 1, 'Next']].forEach(function (a) {
            var b = el('button', 'emby-scrollbuttons-button paper-icon-button-light');
            b.type = 'button';
            b.title = a[2];
            b.appendChild(el('span', 'material-icons ' + a[0]));
            b.addEventListener('click', function () { items.scrollBy({ left: a[1] * items.clientWidth * 0.8, behavior: 'smooth' }); });
            box.appendChild(b);
        });
        section.classList.add('emby-scroller-container');
        section.insertBefore(box, section.firstChild);
    }

    function loadNextRow() {
        if (rows.busy || !rows.box || !rows.box.isConnected || !rows.box.offsetWidth) { return; }
        var now = Date.now(), height = window.innerHeight, next = null;
        rows.list.some(function (row) {
            if (now - row.at < ROWS_STALE_MS || !row.section.parentNode) { return false; }
            var at = row.section.getBoundingClientRect();
            // Two screens ahead, so the remote never catches up with the loading.
            if (at.bottom > -height && at.top < height * 3) { next = row; }
            return !!next;
        });
        if (!next) { return; }
        rows.busy = true;
        var scrollX = rows.home.scrollX;
        // One programme from each channel. Jellyfin then only gives the ones that this user may see.
        request('GET', '/NowNext/CategoryProgrammes', { name: next.name, limit: scrollX ? 24 : 9 }).then(function (ids) {
            return ids && ids.length > 1 ? request('GET', '/Items', {
                // Without the type, Jellyfin takes all programmes for copies of one another and gives the first.
                userId: creds().userId, ids: ids.join(), includeItemTypes: 'LiveTvProgram', enableTotalRecordCount: false, enableUserData: false,
                fields: 'ChannelInfo,PrimaryImageAspectRatio', enableImageTypes: 'Primary,Thumb', imageTypeLimit: 1
            }) : null;
        }).then(function (res) {
            if (res && res.Items) { res.Items.sort(function (a, b) { return new Date(a.StartDate) - new Date(b.StartDate); }); }
            next.at = Date.now();
            fillRow(next, res && res.Items || [], scrollX);
        }).catch(function () {
            next.at = Date.now() - ROWS_STALE_MS + 30000; // try again in half a minute
        }).then(function () {
            rows.busy = false;
            loadNextRow();
        });
    }

    function fillRow(row, items, scrollX) {
        var had = document.activeElement, focus = null;
        if (had && row.items.contains(had)) {
            focus = { id: had.getAttribute('data-id'), at: Array.prototype.indexOf.call(row.items.children, had) };
        }
        // A single programme isn't worth a row: this user can't see the other channels, or their last programmes have ended.
        if (items.length < 2) {
            row.section.parentNode.removeChild(row.section);
            return;
        }
        row.items.innerHTML = '';
        items.forEach(function (p) { row.items.appendChild(programCard(p, scrollX)); });
        row.items.style.minHeight = '';
        if (focus) {
            var card = row.items.querySelector('[data-id="' + focus.id + '"]') || row.items.children[Math.min(Math.max(focus.at, 0), items.length - 1)];
            if (card) { card.focus(); }
        }
    }

    function programImage(p) {
        var tags = p.ImageTags || {}, query = '&fillWidth=' + (tvLayout() ? 480 : 400) + '&quality=90';
        if (tags.Thumb) { return { url: '/Items/' + p.Id + '/Images/Thumb?tag=' + tags.Thumb + query, cover: true }; }
        if (tags.Primary) {
            return { url: '/Items/' + p.Id + '/Images/Primary?tag=' + tags.Primary + query, cover: !p.PrimaryImageAspectRatio || p.PrimaryImageAspectRatio > 1.2 };
        }
        if (p.ChannelId && p.ChannelPrimaryImageTag) {
            return { url: '/Items/' + p.ChannelId + '/Images/Primary?tag=' + p.ChannelPrimaryImageTag + query, cover: false };
        }
        return null;
    }

    // The same card as Jellyfin's own rows, down to the attributes that its clicks and menus go by.
    function programCard(p, scrollX) {
        var tv = tvLayout(), start = new Date(p.StartDate), end = new Date(p.EndDate), now = Date.now();
        var card = el(tv ? 'button' : 'div', 'card ' + (scrollX ? 'overflowBackdropCard' : 'backdropCard') + ' card-withuserdata' +
            (tv ? ' show-focus itemAction' + (document.querySelector('.activeProgramItems .show-animation') ? ' show-animation' : '') : ' card-hoverable'));
        var data = {
            'data-id': p.Id, 'data-serverid': p.ServerId, 'data-type': p.Type, 'data-mediatype': p.MediaType, 'data-channelid': p.ChannelId,
            'data-isfolder': 'false', 'data-timerid': p.TimerId, 'data-seriestimerid': p.SeriesTimerId,
            'data-startdate': p.StartDate, 'data-enddate': p.EndDate
        };
        Object.keys(data).forEach(function (k) { if (data[k]) { card.setAttribute(k, data[k]); } });
        var box = el('div', 'cardBox cardBox-bottompadded'), scalable = el('div', 'cardScalable');
        scalable.appendChild(el('div', 'cardPadder cardPadder-' + (scrollX ? 'overflowBackdrop' : 'backdrop')));
        var picture = programImage(p);
        var image = el(tv ? 'div' : 'a', 'cardImageContainer cardContent' + (picture && picture.cover ? ' coveredImage' : '') + (tv ? '' : ' itemAction'));
        if (picture) {
            image.style.backgroundImage = 'url("' + serverBase() + picture.url + '")';
        } else {
            image.classList.add('defaultCardBackground', 'defaultCardBackground1');
            image.appendChild(el('div', 'cardText cardDefaultText', p.Name));
        }
        if (tv) {
            card.type = 'button';
            card.setAttribute('data-action', 'link');
            card.setAttribute('aria-label', p.Name || '');
        } else {
            image.href = '#/details?id=' + p.Id + '&serverId=' + p.ServerId;
            image.setAttribute('data-action', 'link');
            image.setAttribute('aria-label', p.Name || '');
        }
        if (p.TimerId || p.SeriesTimerId) {
            var marks = el('div', 'cardIndicators');
            marks.appendChild(el('span', 'material-icons timerIndicator indicatorIcon ' + (p.SeriesTimerId ? 'fiber_smart_record' : 'fiber_manual_record')));
            image.appendChild(marks);
        }
        if (start <= now && end > now) {
            var foot = el('div', 'innerCardFooter fullInnerCardFooter innerCardFooterClear'), bar = el('div', 'itemProgressBar'), done = el('div', 'itemProgressBarForeground');
            done.style.width = Math.round(100 * (now - start) / (end - start)) + '%';
            bar.appendChild(done);
            foot.appendChild(bar);
            image.appendChild(foot);
        }
        scalable.appendChild(image);
        box.appendChild(scalable);
        var day = start.toDateString() === new Date().toDateString() ? '' : start.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) + ' ';
        var when = day + fmtTime(start) + (p.ChannelName ? ' \u00b7 ' + p.ChannelName : '');
        (p.EpisodeTitle ? [p.Name, p.EpisodeTitle, when] : [p.Name, when, '']).forEach(function (text, i) {
            var line = el('div', 'cardText cardTextCentered' + (i ? ' cardText-secondary' : ' cardText-first'));
            line.appendChild(el('bdi', '', text || '\u00a0'));
            box.appendChild(line);
        });
        card.appendChild(box);
        return card;
    }

    var rowsTimer = null;
    function checkRowsSoon() {
        if (rowsTimer) { return; }
        rowsTimer = setTimeout(function () { rowsTimer = null; checkRows(); }, 150);
    }

    /* ---------- the pages of On Now ---------- */

    // The page behind Live TV's On Now title shows 100 programmes at a time, but Jellyfin's server always answers with the first
    // 100, so Next did nothing. The plugin's server side has the same list, with its pages.
    function patchOnNow() {
        var owner = window.ApiClient;
        while (owner && !Object.prototype.hasOwnProperty.call(owner, 'getLiveTvRecommendedPrograms')) { owner = Object.getPrototypeOf(owner); }
        if (!owner || owner.getLiveTvRecommendedPrograms.__nowNext) { return; }
        var original = owner.getLiveTvRecommendedPrograms;
        owner.getLiveTvRecommendedPrograms = function (o) {
            var api = this, args = arguments;
            // Only that page says where to start. The rows of a few programmes don't.
            if (!o || o.IsAiring !== true || typeof o.StartIndex !== 'number' || !o.Limit || o.GenreIds) { return original.apply(api, args); }
            return request('GET', '/NowNext/OnNow', {
                startIndex: o.StartIndex, limit: o.Limit, isMovie: o.IsMovie, isSeries: o.IsSeries, isNews: o.IsNews, isKids: o.IsKids, isSports: o.IsSports, imageTypeLimit: o.ImageTypeLimit
            }).then(function (res) {
                if (!res || !res.Items) { throw new Error('no programmes'); }
                return res;
            }).catch(function () { return original.apply(api, args); });
        };
        owner.getLiveTvRecommendedPrograms.__nowNext = true;
    }

    /* ---------- Jellyfin's own TV guide ---------- */

    // Jellyfin's guide asks for a whole day of programmes on up to 500 channels at once, and makes a button for every one
    // before it shows anything. Here that request only gets the channels on screen. Jellyfin draws its guide with those, the
    // other rows empty, and they are filled in shortly before they are scrolled to, exactly as Jellyfin would have.
    // Rows have a fixed height, so nothing moves. If the page isn't as expected, Jellyfin gets the full answer after all.
    var GUIDE_MIN = 25;   // with fewer channels than this, Jellyfin's way is fine
    var GUIDE_BATCH = 12; // rows asked for at a time
    var GUIDE_KEEP = 60;  // rows further than this from the screen are emptied again, so that a TV doesn't run out of breath
    var guideBroken = false, guideKinds = {};

    function patchGuide() {
        var owner = window.ApiClient;
        while (owner && !Object.prototype.hasOwnProperty.call(owner, 'getLiveTvPrograms')) { owner = Object.getPrototypeOf(owner); }
        if (!owner || owner.getLiveTvPrograms.__nowNext) { return; }
        var original = owner.getLiveTvPrograms;
        owner.getLiveTvPrograms = function (options) {
            var api = this, args = arguments;
            var isGuide = !!options && typeof options.channelIds === 'string' && !!options.MinEndDate && options.EnableImages === false;
            if (isGuide) {
                guideStart = new Date(options.MinEndDate).getTime();
                guideAsked = 0;
                guideLoaded = Date.now();
            }
            if (!isGuide) { return original.apply(api, args); }
            return configReady.then(function () {
                var g = null;
                try { g = cfg.FasterGuide && !guideBroken && isGuideQuery(options) ? startGuide(options) : null; } catch (err) { g = null; }
                if (!g) {
                    return original.apply(api, args).then(function (res) {
                        if (isGuide) { setTimeout(safely(function () { putBack(guideElement(), options.channelIds.split(',')); }), 0); }
                        return res;
                    });
                }
                g.fetch = function (from) {
                    return original.call(api, Object.assign({}, options, { channelIds: from.map(function (i) { return g.ids[i]; }).join(',') }));
                };
                return g.fetch(g.first).then(function (res) {
                    // Jellyfin draws the guide as soon as it has this, so the timer finds it drawn.
                    setTimeout(function () { attachGuide(g); }, 0);
                    return res;
                });
            });
        };
        owner.getLiveTvPrograms.__nowNext = true;
        // The kinds of programme picked in the guide's menu are only in its request for the channels, just before.
        var channels = owner.getLiveTvChannels;
        if (typeof channels !== 'function') { return; }
        owner.getLiveTvChannels = function (options) {
            if (options && options.AddCurrentProgram === false && options.EnableUserData === false) {
                guideKinds = options;
                var again = false;
                try { again = returnToGuide(options); } catch (err) { /* it starts at the beginning, as it did */ }
                if (again) { return new Promise(function () { /* the guide is asking again, for the right page or day */ }); }
            }
            return channels.apply(this, arguments);
        };
    }

    function isGuideQuery(o) {
        return !!o && typeof o.channelIds === 'string' && !!o.MaxStartDate && !!o.MinEndDate && o.EnableImages === false &&
            o.channelIds.split(',').length > GUIDE_MIN;
    }

    // The guide being shown. Pages that were left stay in the document, hidden.
    function guideElement() {
        return Array.prototype.filter.call(document.querySelectorAll('.tvguide'), function (e) { return e.offsetWidth; })[0] || null;
    }

    function startGuide(options) {
        var el = guideElement();
        var scroller = el && el.querySelector('.guideVerticalScroller'), grid = el && el.querySelector('.programGrid');
        if (!scroller || !grid || !el.querySelector('.channelsContainer')) { return null; }
        var g = { el: el, scroller: scroller, grid: grid, ids: options.channelIds.split(','), start: new Date(options.MinEndDate).getTime(), kinds: guideKinds, state: [], ready: false };
        // Jellyfin loads the guide again every 15 minutes, and keeps its place: start with the rows on screen, and the one the remote is on.
        var count = Math.min(30, Math.ceil(window.innerHeight / 60) + 2), top = 0, view = guideView(g), row = focusedRow(g);
        // Its next page of channels (it lists 500 at a time) starts at the top.
        g.turned = !!el.__nowNextGuide && (el.__nowNextGuide.kinds.StartIndex || 0) !== (g.kinds.StartIndex || 0);
        if (view && !g.turned) { top = Math.max(0, Math.min(view.top - 2, g.ids.length - count)); }
        var back = el.__nowNextBack ? g.ids.indexOf(el.__nowNextBack.channel) : -1;
        if (back >= 0) { top = Math.max(0, Math.min(back - 2, g.ids.length - count)); }
        g.first = [];
        for (var i = top; i < Math.min(top + count, g.ids.length); i++) { g.first.push(i); }
        var at = row ? g.ids.indexOf(row.getAttribute('data-channelid')) : -1;
        if (at >= 0 && g.first.indexOf(at) === -1) { g.first.push(at); }
        return g;
    }

    function focusedRow(g) {
        var a = document.activeElement;
        return a && a.closest && g.grid.contains(a) ? a.closest('.channelPrograms') : null;
    }

    // Which rows are on screen. Worked out from where things are, as some devices scroll and others move the list.
    function guideView(g) {
        var rows = g.grid.children;
        if (rows.length < 2) { return null; }
        var first = rows[0].getBoundingClientRect(), step = rows[1].getBoundingClientRect().top - first.top, frame = g.scroller.getBoundingClientRect();
        if (step <= 0 || !frame.height) { return null; }
        var top = Math.max(0, Math.floor((frame.top - first.top) / step));
        var bottom = Math.min(rows.length - 1, Math.floor((Math.min(frame.bottom, window.innerHeight) - first.top) / step));
        return { top: Math.min(top, rows.length - 1), bottom: Math.max(bottom, 0), step: step };
    }

    function attachGuide(g) {
        var rows = g.grid.children, fine = rows.length === g.ids.length;
        for (var i = 0; fine && i < rows.length; i++) { fine = rows[i].getAttribute('data-channelid') === g.ids[i]; }
        if (!fine) {
            // Not the guide we know. Have Jellyfin load it again, its own way.
            guideBroken = true;
            var tabs = g.el.querySelector('.guideDateTabs'), buttons = g.el.querySelectorAll('.guide-date-tab-button');
            var active = Array.prototype.findIndex.call(buttons, function (b) { return b.classList.contains('emby-tab-button-active'); });
            if (tabs && active >= 0) { tabs.dispatchEvent(new CustomEvent('tabchange', { detail: { selectedTabIndex: active, previousIndex: null } })); }
            return;
        }
        g.first.forEach(function (n) { g.state[n] = 2; });
        if (g.turned && typeof g.scroller.scrollToPosition === 'function') { g.scroller.scrollToPosition(0, true); }
        noteLabels(g);
        if (tvLayout()) {
            for (i = 0; i < rows.length; i++) { if (!g.state[i]) { waitingCell(rows[i]); } }
        }
        if (g.el.__nowNextGuide === undefined) {
            // Scrolling doesn't bubble, but it can be caught on the way down. This hears the list and the timeline.
            g.el.addEventListener('scroll', function () { guideMoved(g.el); }, { capture: true, passive: true });
            g.el.addEventListener('focusin', function (e) { noteTime(g.el, e.target); guideMoved(g.el); }, { passive: true });
        }
        g.el.__nowNextGuide = g;
        g.ready = true;
        placeWaiting(g);
        safely(function () { putBack(g.el, g.ids); })();
        // The look of the guide is set in its menu, which saves it a moment after the guide loads again: ask slightly later.
        g.prefs = {};
        setTimeout(function () {
            request('GET', '/DisplayPreferences/usersettings', { userId: creds().userId, client: 'emby' }).then(function (p) {
                g.prefs = p && p.CustomPrefs || {};
            }).catch(function () { /* Jellyfin's usual look */ }).then(function () { g.styled = true; pumpGuide(g); });
        }, 250);
    }

    // Something for the remote to land on in a row that is still loading, so it never gets stuck or skips channels.
    function waitingCell(row) {
        row.innerHTML = '<button type="button" class="programCell nnWaiting" data-startdate="2000-01-01T00:00:00.0000000Z" data-enddate="2000-01-01T00:00:01.0000000Z" style="left:0;width:100%"></button>';
    }

    // Only as wide as what is on screen, or Jellyfin would scroll sideways to the middle of it.
    var waitingStyle = null, waitingAt = '';
    function placeWaiting(g) {
        if (!tvLayout()) { return; }
        var all = g.grid.scrollWidth, at = (g.grid.scrollLeft / all * 100) + '%!important;width:' + (g.grid.clientWidth / all * 100) + '%!important';
        if (at === waitingAt || !all) { return; }
        waitingAt = at;
        if (!waitingStyle) {
            waitingStyle = el('style', '');
            document.head.appendChild(waitingStyle);
        }
        waitingStyle.textContent = '.nnWaiting{left:' + at + '}';
    }

    // Where along the day the remote is, in percent. Left and Right change it, Up and Down keep it.
    var guideMoving = false;
    function noteTime(el, target) {
        var cell = target.closest && target.closest('.programCell');
        if (guideMoving || !cell || cell.classList.contains('nnWaiting')) { return; }
        var left = parseFloat(cell.style.left) || 0, now = Date.now(), end = new Date(cell.getAttribute('data-enddate')).getTime();
        // On a programme that is on now, it is now, so that Down goes to what is on now as well.
        var on = new Date(cell.getAttribute('data-startdate')).getTime() <= now && now < end;
        el.__nowNextPct = on ? Math.max(left, left + parseFloat(cell.style.width) - (end - now) / 864000) : left + 0.01;
    }

    var guideFrame = null;
    function guideMoved(el) {
        if (guideFrame) { return; }
        guideFrame = requestAnimationFrame(safely(function () {
            guideFrame = null;
            var g = el.__nowNextGuide;
            if (!g || !g.ready) { return; }
            placeWaiting(g);
            slideNames(g);
            pumpGuide(g);
        }));
    }

    // One small request at a time, nearest to the screen first, and up to two screens ahead either way.
    function pumpGuide(g) {
        if (g.busy || !g.styled || g.el.__nowNextGuide !== g || !g.el.offsetWidth) { return; }
        var view = guideView(g);
        if (!view) { return; }
        var ahead = 2 * (view.bottom - view.top + 1), want = [], n;
        for (n = view.top; n <= view.bottom; n++) { want.push(n); }
        for (n = 1; n <= ahead; n++) { want.push(view.bottom + n, view.top - n); }
        want = want.filter(function (i) { return i >= 0 && i < g.ids.length && !g.state[i]; }).slice(0, GUIDE_BATCH);
        if (!want.length || Date.now() < (g.retryAt || 0)) { return; }
        g.busy = true;
        g.fetch(want).then(function (res) {
            var by = {};
            (res && res.Items || []).forEach(function (p) { (by[p.ChannelId] = by[p.ChannelId] || []).push(p); });
            return drawRows(g, want, by);
        }).catch(function () {
            g.retryAt = Date.now() + 3000;
            setTimeout(function () { pumpGuide(g); }, 3100);
        }).then(function () {
            g.busy = false;
            emptyFarRows(g);
            pumpGuide(g);
        });
    }

    // A few rows per frame, so that the remote stays quick while they are drawn.
    function drawRows(g, list, by) {
        return new Promise(function (resolve) {
            (function next(i) {
                if (g.el.__nowNextGuide !== g || i >= list.length) { resolve(); return; }
                try {
                    list.slice(i, i + 3).forEach(function (n) { drawRow(g, n, by[g.ids[n]] || []); });
                    slideNames(g);
                } catch (err) { /* carry on with the next rows */ }
                setTimeout(function () { next(i + 3); }, 0);
            })(0);
        });
    }

    function drawRow(g, n, programs) {
        var row = g.grid.children[n];
        if (!row) { return; }
        var focused = row.contains(document.activeElement);
        row.innerHTML = programs.map(function (p) { return guideCell(g, p); }).join('');
        g.state[n] = 2;
        row.__nowNextDrawn = true;
        if (!focused) { return; }
        // The remote was waiting on this row: move on to the programme at the same time as before. With no programmes in it, go to the nearest row that has some.
        for (var d = 0; d < g.ids.length; d++) {
            var cell = cellAt(g, n + d) || cellAt(g, n - d);
            if (cell) { moveTo(g, cell); return; }
        }
    }

    function cellAt(g, n) {
        var row = g.grid.children[n];
        if (!row) { return null; }
        var all = g.grid.scrollWidth, from = g.grid.scrollLeft / all * 100 + 0.01;
        var pct = Math.min(Math.max(g.el.__nowNextPct || 0, from), from + g.grid.clientWidth / all * 100 - 0.5);
        var cells = row.children;
        for (var i = 0; i < cells.length; i++) {
            if (parseFloat(cells[i].style.left) + parseFloat(cells[i].style.width) > pct) { return cells[i]; }
        }
        return cells[cells.length - 1] || null;
    }

    function focusCell(cell) {
        // Jellyfin (and centreGuide) scroll to it, so the browser shouldn't as well.
        try { cell.focus({ preventScroll: true }); } catch (err) { cell.focus(); }
    }

    // Up or Down to this programme, without the guide sliding sideways to where a long one started.
    var guideLeft = null, guideLeftTimer = null;
    function moveTo(g, cell) {
        // With presses in quick succession it may be in the middle of sliding: keep to where the first one started.
        if (guideLeft === null) { guideLeft = g.grid.scrollLeft; }
        guideMoving = true;
        try { focusCell(cell); } finally { guideMoving = false; }
        if (typeof g.scroller.toCenter === 'function') { g.scroller.toCenter(cell, true); }
        // Jellyfin slides it a moment after the focus moves, but before the screen is drawn again.
        clearTimeout(guideLeftTimer);
        guideLeftTimer = setTimeout(function () {
            if (Math.abs(g.grid.scrollLeft - guideLeft) > 1) { g.grid.scrollLeft = guideLeft; }
            guideLeft = null;
        }, 0);
    }

    function emptyFarRows(g) {
        var view = guideView(g), rows = g.grid.children, tv = tvLayout();
        if (!view || g.el.__nowNextGuide !== g) { return; }
        for (var i = 0; i < rows.length; i++) {
            if (g.state[i] !== 2 || (i >= view.top - GUIDE_KEEP && i <= view.bottom + GUIDE_KEEP) || !rows[i].children.length || rows[i].contains(document.activeElement)) { continue; }
            g.state[i] = 0;
            if (tv) { waitingCell(rows[i]); } else { rows[i].innerHTML = ''; }
        }
    }

    // The words on the labels, in the user's language, as Jellyfin drew them on the first rows.
    var guideLabels = { live: 'Live', premiere: 'Premiere', new: 'New', repeat: 'Repeat' };
    function noteLabels(g) {
        Object.keys(guideLabels).forEach(function (k) {
            var label = g.grid.querySelector('.' + k + 'TvProgram.guideProgramIndicator');
            if (label && label.textContent) { guideLabels[k] = label.textContent; }
        });
    }

    function html(text) {
        return String(text === undefined || text === null ? '' : text).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; });
    }

    // The same button as Jellyfin's guide makes, so that its look, clicks, menus and recording dots all work.
    function guideCell(g, p) {
        var DAY = 86400000, tv = tvLayout(), prefs = g.prefs, o = g.kinds, end = g.start + DAY - 1;
        var from = new Date(p.StartDate).getTime(), to = new Date(p.EndDate).getTime(), now = Date.now();
        if (to < g.start || from > end) { return ''; }
        var left = Math.max((from - g.start) / DAY * 100, 0), width = (Math.min(to, end) - Math.max(from, g.start)) / DAY * 100;
        // Which kinds of programme to name, from the guide's menu. The rest are left blank.
        var some = o.IsMovie || o.IsSports || o.IsNews || o.IsKids || o.IsSeries;
        var kind = p.IsKids ? 'Kids' : p.IsSports ? 'Sports' : p.IsNews ? 'News' : p.IsMovie ? 'Movie' : p.IsSeries ? 'Series' : '';
        var named = !some || (!!kind && !!o['Is' + kind]);
        var css = 'programCell itemAction' +
            (named && kind && kind !== 'Series' && prefs['guide-colorcodedbackgrounds'] === 'true' ? ' programCell-' + kind.toLowerCase() : '') +
            (now >= from && now < to ? ' programCell-active' : '');
        var out = '<button' + (width >= 2 ? ' is="emby-programcell"' : '') + ' data-action="' + (tv ? 'link' : 'programdialog') + '"' +
            (p.TimerId ? ' data-timerid="' + html(p.TimerId) + '"' : '') + (p.SeriesTimerId ? ' data-seriestimerid="' + html(p.SeriesTimerId) + '"' : '') +
            ' data-channelid="' + html(p.ChannelId) + '" data-id="' + html(p.Id) + '" data-serverid="' + html(p.ServerId) + '" data-startdate="' + html(p.StartDate) +
            '" data-enddate="' + html(p.EndDate) + '" data-type="' + html(p.Type) + '" class="' + css + '" style="left:' + left + '%;width:' + width + '%;">';
        if (named) {
            var wide = window.innerWidth >= 600;
            var on = function (name) { return wide && prefs['guide-indicator-' + name] !== 'false'; };
            var label = p.IsLive && on('live') ? 'live' : p.IsPremiere && on('premiere') ? 'premiere' : p.IsSeries && !p.IsRepeat && on('new') ? 'new' :
                p.IsSeries && p.IsRepeat && wide && prefs['guide-indicator-repeat'] === 'true' ? 'repeat' : '';
            out += '<div class="guideProgramName"><div class="guide-programNameCaret hide"><span class="guideProgramNameCaretIcon material-icons keyboard_arrow_left" aria-hidden="true"></span></div>' +
                '<div class="guideProgramNameText">' + html(p.Name) +
                (label ? '<span class="' + label + 'TvProgram guideProgramIndicator">' + html(guideLabels[label]) + '</span>' : '') +
                (p.EpisodeTitle && !tv ? '<div class="guideProgramSecondaryInfo"><span class="programSecondaryTitle">' + html(p.EpisodeTitle) + '</span></div>' : '') + '</div>' +
                (p.IsHD && wide && prefs['guide-indicator-hd'] === 'true' ? '<div class="programIcon guide-programTextIcon' + (tv ? ' guide-programTextIcon-tv' : '') + '">HD</div>' : '');
            if (p.SeriesTimerId) {
                out += '<span class="material-icons programIcon seriesTimerIcon' + ((p.Status || 'Cancelled') === 'Cancelled' ? ' seriesTimerIcon-inactive' : '') + ' fiber_smart_record" aria-hidden="true"></span>';
            } else if (p.TimerId) {
                out += '<span class="material-icons programIcon timerIcon fiber_manual_record" aria-hidden="true"></span>';
            }
            out += '</div>';
        }
        return out + '</button>';
    }

    // The name of a programme that started off the left of the screen slides along to stay in view. Jellyfin does this for the
    // rows it drew itself.
    function slideNames(g) {
        var view = guideView(g), pct = g.grid.scrollLeft / g.grid.scrollWidth * 100;
        if (!view) { return; }
        for (var i = view.top; i <= view.bottom; i++) {
            var row = g.grid.children[i], cut = null;
            if (!row || !row.__nowNextDrawn) { continue; }
            for (var j = 0; j < row.children.length; j++) {
                var c = row.children[j], left = parseFloat(c.style.left), width = parseFloat(c.style.width);
                if (left >= pct) { break; }
                if (left + width >= pct && c.getAttribute('is')) { cut = { cell: c, by: (pct - left) / width * 100 }; }
            }
            if (row.__nowNextCut && (!cut || row.__nowNextCut !== cut.cell)) { slideName(row.__nowNextCut, 0); }
            if (cut) { slideName(cut.cell, cut.by); }
            row.__nowNextCut = cut && cut.cell;
        }
    }

    function slideName(cell, by) {
        var name = cell.querySelector('.guideProgramName'), caret = cell.querySelector('.guide-programNameCaret');
        if (!name || !caret) { return; }
        name.style.transform = by ? 'translateX(' + by + '%)' : 'none';
        caret.classList.toggle('hide', !by);
    }

    // Coming back to the guide, after watching something for instance, Jellyfin shows it as it was left, at the time it was then,
    // for up to 15 minutes more. It has its own way of bringing it up to date, which it only gives to a timer, so that is where
    // to find it. It also sets that timer each time the guide is shown.
    var guideStart = 0, guideAsked = 0, guideLoaded = 0, guideRefresh = null;
    function watchGuideTimer() {
        var original = window.setInterval;
        window.setInterval = function (fn, ms) {
            if (ms === 900000 && typeof fn === 'function' && document.querySelector('.tvguide')) {
                guideRefresh = fn;
                safely(restorePlace)();
                setTimeout(safely(bringUpToDate), 0);
            }
            return original.apply(window, arguments);
        };
    }

    // Browsers forget how far a page's parts were scrolled while it is hidden, so the guide came back at the first channel. On TVs
    // the remote's highlight brings it back to its row.
    function notePlace(e) {
        var t = e.target, el = t && t.classList && t.offsetWidth && t.closest('.tvguide');
        if (!el) { return; }
        var place = el.__nowNextPlace = el.__nowNextPlace || { top: 0, left: 0 };
        if (t.classList.contains('guideVerticalScroller')) { place.top = t.scrollTop; }
        if (t.classList.contains('programGrid')) { place.left = t.scrollLeft; }
        rememberGuide(el);
    }

    // Jellyfin's newer layout goes further: it throws the guide away when leaving it, and going back makes a new one, at the first
    // page of channels, today. So keep where it was, and mark its entry in the browser's history, to know going back to it from
    // opening it again, which starts at the beginning.
    var guidePlace = null;
    function rememberGuide(el) {
        if (tvLayout() || !el || el.__nowNextBack || !guideStart) { return; }
        var grid = el.querySelector('.programGrid'), scroller = el.querySelector('.guideVerticalScroller'), row, rows = grid && grid.children;
        var view = rows && scroller ? guideView({ grid: grid, scroller: scroller }) : null;
        if (!view || !grid.scrollWidth) { return; }
        row = rows[view.top];
        guidePlace = {
            page: guideKinds.StartIndex || 0, size: guideKinds.Limit || 500, channel: row.getAttribute('data-channelid'),
            into: Math.max(0, scroller.getBoundingClientRect().top - row.getBoundingClientRect().top), day: guideStart,
            time: guideStart + grid.scrollLeft / grid.scrollWidth * 86400000
        };
        markGuide();
    }

    function markGuide() {
        if (!/livetv/i.test(location.hash) || (history.state && history.state.nowNextGuide)) { return; }
        history.replaceState(Object.assign({}, history.state, { nowNextGuide: true }), '');
    }

    function watchHistory() {
        var original = history.pushState;
        history.pushState = function () {
            // A programme's box has an entry of its own, which is the one to go back to when something is played from it.
            try { if (guidePlace && !tvLayout() && guideElement()) { markGuide(); } } catch (err) { /* then it starts at the beginning */ }
            return original.apply(history, arguments);
        };
    }

    // A new guide asks for its channels. If it is one that was gone back to, turn to the page and the day it was at, with its own
    // controls so that they agree, and it asks again. True if so.
    function returnToGuide(options) {
        var el = cfg.FasterGuide && !tvLayout() ? guideElement() : null;
        if (!el) { return false; }
        holdList(el);
        if (!el.__nowNextSeen) {
            el.__nowNextSeen = true;
            if (guidePlace && history.state && history.state.nowNextGuide) { el.__nowNextBack = Object.assign({}, guidePlace); }
        }
        var back = el.__nowNextBack, next = el.querySelector('.btnNextPage'), tabs = el.querySelector('.guideDateTabs');
        if (!back) { return false; }
        if (back.page && next && !options.StartIndex) {
            var pages = Math.round(back.page / back.size);
            back.page = 0;
            next.disabled = false;
            for (var i = 0; i < pages; i++) { next.click(); }
            return pages > 0;
        }
        var day = new Date(back.day).toDateString();
        back.day = 0;
        if (!tabs || typeof tabs.selectedIndex !== 'function' || day === new Date(0).toDateString() || day === new Date().toDateString()) { return false; }
        var at = Array.prototype.map.call(tabs.querySelectorAll('.guide-date-tab-button'), function (b) {
            return new Date(parseInt(b.getAttribute('data-date'), 10)).toDateString();
        }).indexOf(day);
        if (at <= 0) { return false; }
        tabs.selectedIndex(at);
        return true;
    }

    // The same channel at the top as before, and the same time if that is still to come.
    function putBack(el, ids) {
        var back = el && el.__nowNextBack;
        if (!back) { rememberGuide(el); return; }
        var grid = el.querySelector('.programGrid'), scroller = el.querySelector('.guideVerticalScroller'), row = grid.children[ids.indexOf(back.channel)];
        if (row) { scroller.scrollTop = row.getBoundingClientRect().top - grid.children[0].getBoundingClientRect().top + back.into; }
        var along = (back.time - guideStart) / 86400000;
        if (back.time >= Date.now() && along > 0 && along < 1) { grid.scrollLeft = along * grid.scrollWidth; }
        el.__nowNextBack = null;
        rememberGuide(el);
    }

    // In browsers Jellyfin's scroller doesn't keep track of how far the list is scrolled, and goes to the top whenever the list's
    // frame changes size, when the window does for instance. It is the only time it gives nothing but a position.
    function holdList(el) {
        var list = el.querySelector('.guideVerticalScroller'), inner = list && list.scroller;
        if (!inner || inner.__nowNext || typeof inner.slideTo !== 'function' || typeof inner.getScrollEventName !== 'function' || inner.getScrollEventName() !== 'scroll') { return; }
        var original = inner.slideTo;
        inner.__nowNext = true;
        inner.slideTo = function () {
            if (arguments.length > 1) { original.apply(inner, arguments); }
        };
    }

    function restorePlace() {
        var el = cfg.FasterGuide && !tvLayout() ? guideElement() : null, place = el && el.__nowNextPlace;
        if (!place) { return; }
        var scroller = el.querySelector('.guideVerticalScroller'), grid = el.querySelector('.programGrid');
        if (scroller && place.top && !scroller.scrollTop) { scroller.scrollTop = place.top; }
        if (grid && place.left && !grid.scrollLeft) { grid.scrollLeft = place.left; }
    }

    function bringUpToDate() {
        restorePlace();
        var el = cfg.FasterGuide && guideRefresh && guideStart ? guideElement() : null, grid = el && el.querySelector('.programGrid');
        if (!grid || !grid.scrollWidth || !grid.querySelector('.programCell') || Date.now() - guideAsked < 20000 || document.hidden) { return; }
        // The guide goes in half hours. If it was left at a later time, or on another day, that is still worth looking at.
        var slot = new Date();
        slot.setMinutes(slot.getMinutes() < 30 ? 0 : 30, 0, 0);
        if (guideLoaded >= slot.getTime()) { return; }
        if (guideStart + grid.scrollLeft / grid.scrollWidth * 86400000 >= slot.getTime() - 60000) { return; }
        guideAsked = Date.now();
        guideRefresh();
    }

    // On TVs, Up and Down moved the remote's highlight off the screen without the guide following. To put a row in the middle,
    // Jellyfin takes half the height of the whole list, not of the screen, so it only starts to scroll halfway down the list.
    function centreGuide() {
        var el = cfg.FasterGuide && tvLayout() ? guideElement() : null, scroller = el && el.querySelector('.guideVerticalScroller');
        if (!scroller || scroller.__nowNextCentre || typeof scroller.toCenter !== 'function' || typeof scroller.scrollToPosition !== 'function') { return; }
        var original = scroller.toCenter;
        scroller.__nowNextCentre = true;
        scroller.toCenter = function (item) {
            var list = scroller.querySelector('.scrollSlider');
            if (!list || !item || !item.getBoundingClientRect || !scroller.clientHeight) { return original.apply(scroller, arguments); }
            var all = list.getBoundingClientRect(), at = item.getBoundingClientRect(), frame = scroller.clientHeight;
            scroller.scrollToPosition(Math.max(0, Math.min(at.top - all.top + at.height / 2 - frame / 2, all.height - frame)), true);
            guideMoved(el);
        };
    }

    // Up and Down in the guide keep to the same time of day: Jellyfin goes to the first programme in view, which slid the guide
    // back to now within a few channels. Channel Up and Down (Page Up and Down) do the same a screen at a time. Before, the page
    // moved without the highlight, and the next Up or Down went back to where it was.
    function guideKey(action) {
        var way = { up: -1, down: 1, chUp: -1, chDown: 1 }[action], paging = action === 'chUp' || action === 'chDown';
        if (!way || !cfg.FasterGuide || !tvLayout() || state.visible || document.querySelector('.dialogContainer .dialog.opened')) { return false; }
        var a = document.activeElement, scroller = a && a.closest && a.closest('.tvguide .guideVerticalScroller');
        if (!scroller || !scroller.__nowNextCentre) { return false; }
        var el = scroller.closest('.tvguide'), row = a.closest('.channelPrograms'), mine = row || a.closest('.guide-channelHeaderCell');
        var g = { el: el, scroller: scroller, grid: el.querySelector('.programGrid') }, view = guideView(g);
        if (!mine || !view || (!row && !paging)) { return false; }
        var list = row ? row.parentNode.children : el.querySelectorAll('.guide-channelHeaderCell'), at = Array.prototype.indexOf.call(list, mine);
        var to = at + way * (paging ? Math.max(1, Math.floor(scroller.clientHeight / view.step) - 1) : 1), target = null;
        if (paging) { to = Math.max(0, Math.min(list.length - 1, to)); }
        // A channel with no programmes can't be landed on: a step goes over it, and a page stops at the last one before it.
        for (; list[to] && to !== at && !target; to += paging ? -way : way) { target = row ? cellAt(g, to) : list[to]; }
        if (!target) { return paging; } // off the top: Jellyfin goes to the days
        if (row) { moveTo(g, target); } else { focusCell(target); scroller.toCenter(target, true); }
        return true;
    }

    /* ---------- lifecycle ---------- */

    // Drop programmes that have ended, so the one that has just started moves into place
    // (and the selection moves with it).
    function dropEnded() {
        var now = Date.now(), sel = browsedChannel();
        Object.keys(state.programs).forEach(function (id) {
            var entry = state.programs[id], list = entry.list, gone = 0;
            while (gone < list.length && new Date(list[gone].EndDate).getTime() <= now) { gone++; }
            if (!gone) { return; }
            entry.list = list.slice(gone);
            if (entry.list.length < 3) { entry.at = 0; } // running low: fetch more next time
            if (sel && sel.Id === id) { state.col = Math.max(0, state.col - gone); }
        });
        if (sel && state.visible && state.programs[sel.Id] && !state.programs[sel.Id].at) {
            loadPrograms(sel.Id).then(function () { if (state.visible) { render(); } });
        }
    }

    // While Live TV plays, keep the channel list and the programmes around the current channel
    // fresh, so pressing a key shows the banner with no waiting. Both only fetch when stale.
    function warmUp() {
        if (state.visible || !liveTvPlaying()) { return; }
        loadChannels().then(function () {
            var n = state.channels.length, at = indexOfChannel(state.currentChannelId, -1);
            if (!n || at < 0) { return; }
            var ids = [];
            for (var d = -5; d <= 5; d++) {
                var ch = state.channels[(((at + d) % n) + n) % n];
                if (ids.indexOf(ch.Id) === -1) { ids.push(ch.Id); }
            }
            loadProgramsBulk(ids);
        }).catch(function () { /* not signed in or no Live TV */ });
    }

    function tick() {
        refreshOnNow();
        checkRows();
        patchGuide();
        patchOnNow();
        centreGuide();
        if (videoPlaying()) {
            refreshSession().then(function (sess) { ensureOsdButton(); warmUp(); return sess; });
            dropEnded();
            if (state.visible) { render(); }
        } else {
            if (state.visible) { hide(); }
            state.currentChannelId = null;
        }
    }

    var okDownSeen = false;

    function movedInGuide(action) {
        try { return guideKey(action); } catch (err) { return false; }
    }

    function onKeyDownWrapper(e) {
        var action = keyAction(e);
        if (action === 'ok') { okDownSeen = true; }
        if (/livetv/i.test(location.hash) && movedInGuide(action)) {
            e.preventDefault();
            e.stopImmediatePropagation();
            return;
        }
        onKey(e);
    }

    // Some TV remotes only deliver OK as keyup (or keypress); act on it if no keydown arrived.
    function onKeyUpOrPress(e) {
        if (keyAction(e) !== 'ok') { return; }
        var downSeen = okDownSeen;
        if (e.type === 'keyup') { okDownSeen = false; }
        if (!state.visible) { return; }
        if (e.type === 'keyup' && !downSeen) { activate(); }
        e.preventDefault();
        e.stopImmediatePropagation();
    }

    // LG Magic Remote: when the pointer is showing, OK arrives as a click, not a key.
    // While the banner is open, a click outside it watches the channel being browsed.
    var isWebOs = /web0s|webos/i.test(navigator.userAgent);
    function onOutsideClick(e) {
        if (!state.visible || !root || root.contains(e.target) || (timing.node && timing.node.contains(e.target))) { return; }
        if (e.target && e.target.closest && e.target.closest('.btnNowNext')) { return; }
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.type !== 'click' && e.type !== 'touchend') { return; }
        if (isWebOs) { activate(); } else { hide(); }
    }

    window.addEventListener('keydown', onKeyDownWrapper, true);
    window.addEventListener('keyup', onKeyUpOrPress, true);
    window.addEventListener('keypress', onKeyUpOrPress, true);
    ['mousedown', 'mouseup', 'click', 'pointerdown', 'pointerup', 'touchend'].forEach(function (t) {
        window.addEventListener(t, onOutsideClick, true);
    });
    document.addEventListener('viewbeforehide', onViewHide, true);
    ['viewshow', 'scroll', 'focusin', 'click'].forEach(function (t) {
        document.addEventListener(t, function () {
            if (!/livetv/i.test(location.hash)) { return; }
            if (cfg.CategoryRows) { checkRowsSoon(); }
            safely(centreGuide)();
        }, { capture: true, passive: true });
    });
    document.addEventListener('mousemove', ensureOsdButton, { passive: true });
    document.addEventListener('touchstart', ensureOsdButton, { passive: true });
    loadConfig();
    watchGuideTimer();
    watchHistory();
    document.addEventListener('scroll', safely(notePlace), { capture: true, passive: true });
    ['viewshow', 'visibilitychange'].forEach(function (name) {
        document.addEventListener(name, function () { setTimeout(safely(bringUpToDate), 300); });
    });
    // Before the guide can be opened: Jellyfin makes this shortly after the page loads.
    var patching = setInterval(function () {
        patchGuide();
        patchOnNow();
        if (window.ApiClient) { clearInterval(patching); }
    }, 50);
    setInterval(tick, 4000);
    setInterval(subsTick, 100);
})();
