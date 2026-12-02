const PLAYER_HOSTS = 'video-js, media-player, media-controller, mux-player, wistia-player,'
    + ' vimeo-player, shaka-player, xg-player, art-player, video-player';

function playerRoots(doc) {
    const roots = [doc];
    const seen = new Set(roots);
    for (let index = 0; index < roots.length && roots.length < 48; index++) {
        for (const element of roots[index].querySelectorAll(PLAYER_HOSTS)) {
            const root = element.shadowRoot;
            if (!root || seen.has(root)) continue;
            seen.add(root);
            roots.push(root);
            if (roots.length === 48) break;
        }
    }
    return roots;
}

function visibleArea(element, width, height) {
    const rect = element.getBoundingClientRect();
    const w = Math.min(width, rect.right) - Math.max(0, rect.left);
    const h = Math.min(height, rect.bottom) - Math.max(0, rect.top);
    return w >= 60 && h >= 45 ? w * h : 0;
}

function visibleVideos(win) {
    return playerRoots(win.document).flatMap(root => [...root.querySelectorAll('video')])
        .filter(video => video.readyState >= 1 && video.videoWidth > 0 && !video.ended)
        .map(video => ({video, area: visibleArea(video, win.innerWidth, win.innerHeight)}))
        .filter(item => item.area > 0);
}

function playerFrames(top) {
    const documents = [{win: top, limit: Infinity, depth: 0}];
    const links = new Map();
    for (let index = 0; index < documents.length && index < 24; index++) {
        const {win, limit, depth} = documents[index];
        if (depth >= 4) continue;
        for (const root of playerRoots(win.document)) {
            for (const frame of root.querySelectorAll('iframe')) {
                const area = Math.min(limit, visibleArea(frame, win.innerWidth, win.innerHeight));
                if (!area) continue;
                const source = frame.getAttribute('src') || frame.getAttribute('data-src');
                try {
                    const url = source && new URL(source, win.document.baseURI);
                    if (url?.protocol === 'https:' && !url.username && !url.password
                        && url.href.length <= 2048 && links.size < 16) {
                        const existing = links.get(url.href);
                        if (!existing || area > existing.area) {
                            links.set(url.href, {url: url.href, title: (frame.title || '').slice(0, 64), area});
                        }
                    }
                } catch {}
                if (documents.length >= 24) continue;
                try {
                    const child = frame.contentWindow;
                    if (child?.document) documents.push({win: child, limit: area, depth: depth + 1});
                } catch {
                    // A different origin can be opened directly from the player chooser.
                }
            }
        }
    }
    return {documents, links};
}

function installPlayerManager(win, installEngine) {
    if (win.framegenPlayers) return;
    const main = installEngine(win);
    let selected = win;
    let selectedDocument = win.document;
    let engine = main;
    let config = [0, false, false, 0];
    let lastScan = -Infinity;
    let suspended = false;
    let audioDocuments = [win.document];
    let audioElement;
    let backgroundAudio = false;
    let retryAudioUntil = 0;
    let retryTimer;
    let hiddenPauseAt = -Infinity;

    function leaveBackgroundAudio() {
        backgroundAudio = false;
        retryAudioUntil = 0;
        hiddenPauseAt = -Infinity;
        if (retryTimer != null) win.clearTimeout(retryTimer);
        retryTimer = undefined;
    }

    function retryInterruptedAudio(event) {
        const media = event.target;
        if (media !== audioElement) return;
        const now = win.performance.now();
        hiddenPauseAt = now;
        if (!backgroundAudio || now >= retryAudioUntil) return;
        retryAudioUntil = 0;
        retryTimer = win.setTimeout(() => {
            retryTimer = undefined;
            if (backgroundAudio && audioElement === media && media.isConnected && media.paused && !media.ended) {
                media.play()?.catch(() => {});
            }
        }, 220);
    }

    win.document.addEventListener?.('playing', event => {
        const bridge = win.framegenAudioPlayback;
        if (!bridge || !audible(event.target)) return;
        try { bridge.postMessage('playing'); } catch {}
    }, true);
    win.document.addEventListener?.('pause', retryInterruptedAudio, true);

    function audible(media) {
        return media?.isConnected && !media.paused && !media.ended
            && !media.muted && media.volume > 0 && media.readyState >= 1;
    }

    function playbackElements() {
        return audioDocuments.flatMap(doc => playerRoots(doc).flatMap(root => [...root.querySelectorAll('video,audio')]));
    }

    function switchTo(next) {
        if (next === selected && next.document === selectedDocument) return;
        if (engine === main) main.suspend();
        else engine.dispose();
        selected = next;
        selectedDocument = next.document;
        engine = next === win ? main : installEngine(next);
        engine.configure(...config);
    }

    function scan() {
        if (suspended || engine.isTheater()) return;
        lastScan = win.performance.now();
        const {documents} = playerFrames(win);
        audioDocuments = documents.map(entry => entry.win.document);
        let best = {win, score: 0};
        for (const entry of documents) {
            for (const {video, area} of visibleVideos(entry.win)) {
                const visible = Math.min(area, entry.limit);
                const score = (video.paused ? 0 : 1e9) + visible;
                if (score > best.score) best = {win: entry.win, score};
            }
        }
        switchTo(best.win);
    }

    win.framegenPlayers = {
        configure(...next) {
            config = next;
            suspended = false;
            engine.configure(...config);
            scan();
        },
        suspend(pausePlayback = false) {
            suspended = true;
            if (pausePlayback) {
                leaveBackgroundAudio();
                engine.setTheater(false);
                for (const {win: frame} of playerFrames(win).documents) {
                    for (const root of playerRoots(frame.document)) {
                        for (const media of root.querySelectorAll('video,audio')) media.pause();
                    }
                }
            }
            engine.suspend();
        },
        stats(includeAudio = false) {
            if (win.performance.now() - lastScan >= 1800) scan();
            const stats = engine.stats();
            if (includeAudio) stats.audioPlaying = this.audioPlaying();
            return stats;
        },
        audioPlaying() {
            if (!audible(audioElement)) {
                const playing = playbackElements().find(audible);
                if (playing) audioElement = playing;
            }
            return Boolean(audible(audioElement));
        },
        canResumeAudio() {
            return Boolean(audioElement?.isConnected && !audioElement.ended && audioElement.paused);
        },
        enterBackgroundAudio(resumeOnHide = false) {
            this.suspend();
            backgroundAudio = true;
            const playing = this.audioPlaying();
            if (resumeOnHide && audioElement?.ownerDocument === win.document) {
                const now = win.performance.now();
                const justPaused = this.canResumeAudio() && now - hiddenPauseAt < 350;
                if (playing || justPaused) retryAudioUntil = now + 3000;
                if (justPaused) {
                    retryInterruptedAudio({target: audioElement});
                    return true;
                }
            }
            return playing;
        },
        leaveBackgroundAudio,
        resumeAudio() {
            if (this.canResumeAudio()) {
                if (suspended) this.enterBackgroundAudio(true);
                return audioElement.play()?.catch(() => {});
            }
        },
        pauseAudio() {
            leaveBackgroundAudio();
            if (audible(audioElement)) audioElement.pause();
            hiddenPauseAt = -Infinity;
        },
        pausePlayback() {
            leaveBackgroundAudio();
            for (const media of playbackElements()) {
                if (!media.paused) media.pause();
            }
            audioElement = undefined;
        },
        setTheater(enabled) {
            scan();
            return selected === win && engine.setTheater(enabled);
        },
        links() {
            return [...playerFrames(win).links.values()].sort((a, b) => b.area - a.area);
        },
    };
    win.addEventListener('pagehide', () => {
        leaveBackgroundAudio();
        if (engine !== main) {
            engine.dispose();
            selected = win;
            selectedDocument = win.document;
            engine = main;
        }
    });
    win.addEventListener('pageshow', event => {
        if (event.persisted && !suspended) {
            engine.configure(...config);
            scan();
        }
    });
}
