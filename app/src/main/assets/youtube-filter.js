(() => {
    if (window.framegenYoutubeFilter) return;
    let enabled = __FILTER_ENABLED__;
    const fields = ['adPlacements', 'adSlots', 'playerAds', 'adBreaks',
        'adSlotsMetadata', 'adBreakHeartbeatParams'];
    const nativeParse = JSON.parse;
    const adFields = /"(?:adPlacements|adSlots|playerAds|adBreaks|adSlotsMetadata|adBreakHeartbeatParams)"\s*:/;

    function clean(value, route) {
        if (!enabled || !value || typeof value !== 'object') return value;
        const player = value.playerResponse;
        for (const response of [value, player]) {
            if (!response || typeof response !== 'object') continue;
            if (!response.playabilityStatus && !response.videoDetails && !response.streamingData) continue;
            for (const field of fields) Reflect.deleteProperty(response, field);
        }
        if (route === 'shorts' && Array.isArray(value.entries)) {
            value.entries = value.entries.filter(entry =>
                !entry?.command?.reelWatchEndpoint?.adClientParams?.isAd);
        }
        return value;
    }

    function isPlayerRequest(input) {
        try {
            const url = new URL(input, location.href);
            if (!/(^|\.)youtube(?:-nocookie)?\.com$/i.test(url.hostname)) return null;
            if (url.pathname === '/youtubei/v1/player') return 'player';
            if (url.pathname === '/youtubei/v1/reel/reel_watch_sequence') return 'shorts';
        } catch { return false; }
        return null;
    }

    function cleanText(text, route) {
        if (!enabled || (!adFields.test(text)
            && (route !== 'shorts' || !text.includes('"isAd"')))) return text;
        try { return JSON.stringify(clean(nativeParse(text), route)); } catch { return text; }
    }

    // Some bootstrap responses reach the player as JSON strings outside fetch/XHR.
    JSON.parse = function(text, reviver) {
        const value = nativeParse.apply(this, arguments);
        if (enabled && typeof text === 'string' && !reviver && value && typeof value === 'object'
            && (value.playabilityStatus || value.videoDetails || value.streamingData || value.playerResponse)
            && adFields.test(text)) clean(value);
        return value;
    };

    function patchInitialResponse() {
        const key = 'ytInitialPlayerResponse';
        const descriptor = Object.getOwnPropertyDescriptor(window, key);
        if (descriptor?.get || descriptor?.set) {
            clean(window[key]);
            return;
        }
        let value = clean(window[key]);
        if (descriptor && (!descriptor.configurable || !descriptor.writable)) return;
        Object.defineProperty(window, key, {
            configurable: true, enumerable: descriptor?.enumerable ?? true,
            get() { return value; },
            set(next) { value = clean(next); },
        });
    }

    const nativeFetch = window.fetch;
    const decorated = new WeakSet();

    function decorateResponse(response, route) {
        if (decorated.has(response)) return response;
        decorated.add(response);
        const json = response.json;
        const text = response.text;
        const clone = response.clone;
        response.json = function() { return json.call(this).then(value => clean(value, route)); };
        response.text = function() { return text.call(this).then(value => cleanText(value, route)); };
        if (typeof clone === 'function') {
            response.clone = function() { return decorateResponse(clone.call(this), route); };
        }
        return response;
    }

    window.fetch = function(input, ...rest) {
        const pending = nativeFetch.call(this, input, ...rest);
        const route = enabled && isPlayerRequest(input?.url ?? input);
        if (!route) return pending;
        return pending.then(response => decorateResponse(response, route));
    };

    const xhr = XMLHttpRequest.prototype;
    const requests = new WeakMap();
    const open = xhr.open;
    xhr.open = function(method, url, ...rest) {
        const result = open.call(this, method, url, ...rest);
        const route = isPlayerRequest(url);
        if (route) requests.set(this, {route});
        else requests.delete(this);
        return result;
    };
    const responseText = Object.getOwnPropertyDescriptor(xhr, 'responseText')?.get;
    for (const name of ['response', 'responseText']) {
        const property = Object.getOwnPropertyDescriptor(xhr, name);
        if (!property?.configurable || !property.get) continue;
        Object.defineProperty(xhr, name, { ...property, get() {
            const value = property.get.call(this);
            const request = requests.get(this);
            if (!enabled || this.readyState !== 4 || !request) return value;
            if (typeof value === 'string' && responseText) {
                return request.cleaned ??= cleanText(value, request.route);
            }
            return this.responseType === 'json' ? clean(value, request.route) : value;
        } });
    }

    // SponsorBlock hash-prefix API. Only sponsor segment timestamps are used.
    const segmentCache = new Map();
    const alreadySkipped = new WeakMap();
    let sponsors = false;
    const pendingPrefixes = new Map();
    const nativeSponsors = window.framegenSponsorLookup;
    if (nativeSponsors) nativeSponsors.onmessage = event => {
        const message = String(event.data);
        const prefix = message.slice(0, 4);
        const pending = pendingPrefixes.get(prefix);
        if (!pending) return;
        pendingPrefixes.delete(prefix);
        try { pending.resolve(nativeParse(message.slice(5))); }
        catch (error) { pending.reject(error); }
    };

    async function loadSegments(prefix) {
        if (!nativeSponsors) {
            const response = await nativeFetch.call(window, '/.framegen-android/v1/sponsors/' + prefix,
                { credentials: 'omit', referrerPolicy: 'no-referrer' });
            if (response.status === 404) return [];
            if (!response.ok) throw new Error('SponsorBlock unavailable');
            return response.json();
        }
        if (pendingPrefixes.has(prefix)) return pendingPrefixes.get(prefix).result;
        let resolve;
        let reject;
        const result = new Promise((good, bad) => { resolve = good; reject = bad; });
        const wait = { result, resolve, reject };
        pendingPrefixes.set(prefix, wait);
        const expiry = setTimeout(() => {
            if (pendingPrefixes.get(prefix) !== wait) return;
            pendingPrefixes.delete(prefix);
            reject(new Error('SponsorBlock timeout'));
        }, 6500);
        try {
            nativeSponsors.postMessage(prefix);
            return await result;
        } finally {
            if (pendingPrefixes.get(prefix) === wait) pendingPrefixes.delete(prefix);
            clearTimeout(expiry);
        }
    }

    function sponsorSegments(id) {
        if (segmentCache.get(id)?.retryAt <= performance.now()) segmentCache.delete(id);
        if (!segmentCache.has(id)) {
            if (segmentCache.size >= 48) segmentCache.delete(segmentCache.keys().next().value);
            const entry = { segments: [] };
            segmentCache.set(id, entry);
            crypto.subtle.digest('SHA-256', new TextEncoder().encode(id)).then(async digest => {
                if (!sponsors) { segmentCache.delete(id); return; }
                const prefix = Array.from(new Uint8Array(digest, 0, 2),
                    byte => byte.toString(16).padStart(2, '0')).join('');
                const results = await loadSegments(prefix);
                if (!Array.isArray(results)) throw new Error('SponsorBlock unavailable');
                entry.segments = results.find(video => video.videoID === id)?.segments
                    ?.filter(({category, actionType, segment}) => category === 'sponsor'
                        && (!actionType || actionType === 'skip')
                        && Array.isArray(segment) && segment.length === 2
                        && segment.every(Number.isFinite) && segment[0] >= 0 && segment[1] > segment[0])
                    .map(({segment}) => segment) ?? [];
            }).catch(() => { entry.retryAt = performance.now() + 30000; });
        }
        return segmentCache.get(id).segments;
    }

    function skipSponsor(event) {
        const video = event.target;
        if (!sponsors || document.hidden || !(video instanceof HTMLVideoElement)
            || video.paused || video.seeking || !Number.isFinite(video.duration)) return;
        const player = video.closest('#movie_player, .html5-video-player');
        if (!player || player.matches('.ad-showing, .ad-interrupting')) return;
        const url = new URL(location.href);
        const id = url.pathname === '/watch' ? url.searchParams.get('v')
            : /^\/(?:shorts|embed)\/([\w-]{11})(?:\/|$)/.exec(url.pathname)?.[1];
        if (!/^[\w-]{11}$/.test(id || '')) return;
        const time = video.currentTime;
        const match = sponsorSegments(id).find(([start, end]) => time >= start && time < end - 0.3);
        if (!match) return;
        const now = performance.now();
        const previous = alreadySkipped.get(video);
        if (previous?.match === match && now - previous.time < 2500) return;
        const end = Math.min(video.duration - 0.1, match[1]);
        if (end <= time + 0.2) return;
        alreadySkipped.set(video, { match, time: now });
        video.currentTime = end;
    }

    window.framegenYoutubeFilter = {
        setEnabled(next) {
            enabled = Boolean(next);
            if (enabled) patchInitialResponse();
        },
        setSponsorsEnabled(next) {
            if (sponsors === Boolean(next)) return;
            sponsors = Boolean(next);
            if (sponsors) document.addEventListener('timeupdate', skipSponsor, true);
            else {
                document.removeEventListener('timeupdate', skipSponsor, true);
                segmentCache.clear();
            }
        },
    };
    if (enabled) patchInitialResponse();
})();
