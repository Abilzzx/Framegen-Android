if (window.framegenAndroid?.configure) return window.framegenAndroid;

const ASSET_ROOT = '/.framegen-android/v1/';
const MODEL_SHADER = `
@group(0) @binding(0) var imageSampler: sampler;
@group(0) @binding(1) var image: texture_2d<f32>;

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
}

@vertex fn vertex(@builtin(vertex_index) index: u32) -> VertexOutput {
    let positions = array(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
    let xy = positions[index];
    return VertexOutput(vec4(xy, 0.0, 1.0), vec2(xy.x * 0.5 + 0.5, 0.5 - xy.y * 0.5));
}

@fragment fn fragment(point: VertexOutput) -> @location(0) vec4<f32> {
    return textureSample(image, imageSampler, point.uv);
}
`;

let targetFps = 0;
let compatibilityOnly = false;
let flyHigh = false;
let animeSmoothing = true;
let portableGpu = false;
let compactFlyHigh = false;
let quality = 0;
let powerTier = 0;
let model;
let neuralFailure = '';
let webGlNeuralFailure = '';
let lastNeuralMode;
let session;
let scheduled;
let nextSearch = 0;
let suspended = false;
const ANCHOR_SLOTS = 5;
let filterAds = false;
const youtube = /(^|\.)youtube\.com$/i.test(location.hostname);
const rezka = /(^|[.-])(?:hdrezka|rezka)(?=[.\d-]|$)/i.test(location.hostname);
let adStyle;
let adObserver;
let adPlayer;
let lastSkip;
let lastSkipTime = 0;
const skipSelectors = '.ytp-ad-skip-button-modern, .ytp-ad-skip-button, .ytp-skip-ad-button,'
    + ' .ytp-ad-skip-button-slot button, .ytp-ad-skip-button-container button,'
    + ' .ytp-ad-skip-button-slot [role="button"]';

function visibleControl(element) {
    return element.getClientRects().length > 0
        && getComputedStyle(element).visibility === 'visible';
}

function updateAdFilter() {
    if (!youtube && !rezka) return;
    if (!filterAds) {
        adObserver?.disconnect();
        adPlayer = null;
        adStyle?.remove();
        return;
    }
    if (!adStyle?.isConnected) {
        adStyle = document.createElement('style');
        adStyle.textContent = rezka
            ? '.ad-branding, div[id^="bn_"], ins.adsbygoogle {display:none!important}'
            : 'ytm-promoted-sparkles-web-renderer, ytm-companion-ad-renderer,'
            + ' ytm-ad-slot-renderer, ytd-ad-slot-renderer, ytm-promoted-video-renderer,'
            + ' ytm-display-ad-renderer, ytm-action-companion-ad-renderer,'
            + ' ytd-action-companion-ad-renderer, .ytp-ad-overlay-container {display:none!important}';
        document.head?.append(adStyle);
    }
    if (!youtube) return;
    const player = document.querySelector('#movie_player, .html5-video-player');
    if (adPlayer !== player) {
        adObserver ||= new MutationObserver(checkPlayerAd);
        adObserver.disconnect();
        adPlayer = player;
        if (player) adObserver.observe(player, { attributes: true, attributeFilter: ['class'] });
    }
    checkPlayerAd();
}

function checkPlayerAd() {
    const player = adPlayer;
    if (!filterAds || !player?.isConnected
        || !(player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting'))) {
        return;
    }
    const skip = [...player.querySelectorAll(skipSelectors)].find(button => !button.disabled
        && button.getAttribute('aria-disabled') !== 'true' && visibleControl(button));
    if (skip) {
        const now = performance.now();
        if (skip !== lastSkip || now - lastSkipTime > 900) {
            lastSkip = skip;
            lastSkipTime = now;
            skip.click();
        }
    }
}

function findVideo() {
    if (theater?.video.isConnected) return theater.video;
    if (typeof visibleVideos === 'function') {
        return visibleVideos(window).sort((a, b) => Number(a.video.paused) - Number(b.video.paused)
            || b.area - a.area)[0]?.video;
    }
    return [...document.querySelectorAll('video')]
        .filter(video => video.readyState >= 1 && video.videoWidth > 0)
        .map(video => ({ video, rect: video.getBoundingClientRect() }))
        .filter(({ rect }) => rect.width >= 60 && rect.height >= 45
            && rect.right > 0 && rect.bottom > 0 && rect.left < innerWidth && rect.top < innerHeight)
        .sort((a, b) => Number(a.video.paused) - Number(b.video.paused)
            || b.rect.width * b.rect.height - a.rect.width * a.rect.height)[0]?.video;
}

let theater;

function setTheater(enabled) {
    if (!enabled) {
        if (!theater) return true;
        theater.video.removeAttribute('data-framegen-theater-video');
        theater.container.removeAttribute('data-framegen-theater');
        if (theater.popover) {
            theater.container.hidePopover();
            theater.container.removeAttribute('popover');
        }
        theater.style.remove();
        theater = undefined;
        return true;
    }
    if (theater?.video.isConnected) return true;
    setTheater(false);
    const video = findVideo();
    const container = video?.closest('#movie_player, #player, .video-js, .jwplayer, main')
        || video?.parentElement;
    if (!video || !container) return false;
    const style = document.createElement('style');
    style.textContent = '[data-framegen-theater]{position:fixed!important;inset:0!important;'
        + 'width:100vw!important;height:100dvh!important;max-width:none!important;max-height:none!important;'
        + 'margin:0!important;padding:0!important;border:0!important;z-index:2147482999!important;background:#000!important;'
        + 'transform:none!important;overflow:hidden!important}'
        + '[data-framegen-theater]::backdrop{background:#000!important}'
        + '[data-framegen-theater-video]{position:absolute!important;inset:0!important;'
        + 'width:100%!important;height:100%!important;max-width:none!important;max-height:none!important;'
        + 'transform:none!important;object-fit:contain!important}';
    (document.head || document.documentElement).append(style);
    container.setAttribute('data-framegen-theater', '');
    video.setAttribute('data-framegen-theater-video', '');
    let popover = false;
    // The top layer escapes clipping and stacking contexts in the mobile YouTube page.
    if (typeof container.showPopover === 'function' && !container.hasAttribute('popover')) {
        container.setAttribute('popover', 'manual');
        try {
            container.showPopover();
            popover = true;
        } catch {
            container.removeAttribute('popover');
        }
    }
    theater = { container, video, style, popover };
    return true;
}

function fetchModel() {
    model ||= Promise.all([
        fetch(ASSET_ROOT + 'weights.bin'),
        fetch(ASSET_ROOT + 'weights.json'),
    ]).then(responses => {
        if (responses.some(response => !response.ok)) throw new Error('Модель недоступна.');
        return Promise.all([responses[0].arrayBuffer(), responses[1].json()]);
    }).catch(error => { model = undefined; throw error; });
    return model;
}

function makeBlitter(device, format, timer = null) {
    const shader = device.createShaderModule({ code: MODEL_SHADER });
    const pipeline = device.createRenderPipeline({
        layout: 'auto',
        vertex: { module: shader, entryPoint: 'vertex' },
        fragment: { module: shader, entryPoint: 'fragment', targets: [{ format }] },
    });
    const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
    const groups = new WeakMap();

    return (source, destination, measure = false) => {
        if (!groups.has(source)) {
            groups.set(source, device.createBindGroup({
                layout: pipeline.getBindGroupLayout(0),
                entries: [
                    { binding: 0, resource: sampler },
                    { binding: 1, resource: source.createView() },
                ],
            }));
        }
        const encoder = device.createCommandEncoder();
        const timing = measure ? timer?.acquire() : null;
        const pass = encoder.beginRenderPass({
            ...(timing ? timer.writes(timing, 0, 1) : {}),
            colorAttachments: [{
            view: destination.createView(),
            loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 },
        }] });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, groups.get(source));
        pass.draw(3);
        pass.end();
        if (timing) timer.encodeReadback(encoder, timing, 2);
        device.queue.submit([encoder.finish()]);
        return timing ? timer.collect(timing, 2, 0, 1) : null;
    };
}

async function makeNeuralBackend(canvas, video, adapter, mode, weights, valid, onError) {
    const useF16 = mode !== 'FP32';
    const portableKernels = mode !== 'FP16';
    const requiredFeatures = useF16 ? ['shader-f16'] : [];
    if (!portableKernels && adapter.features.has('timestamp-query')) requiredFeatures.push('timestamp-query');
    const device = await adapter.requestDevice({ requiredFeatures });
    let runtime;
    let timer;
    let renderCount = 0;
    let gpuMs = null;
    let measuredAt = -Infinity;
    let queueMs = null;
    let queuedAt = -Infinity;
    let handler;
    let alive = true;

    function destroy() {
        if (!alive) return;
        alive = false;
        if (handler) device.removeEventListener('uncapturederror', handler);
        try { runtime?.destroy(); } finally {
            timer?.destroy();
            device.destroy();
        }
    }

    try {
        if (!valid()) throw new Error('Отменено');
        device.pushErrorScope('internal');
        device.pushErrorScope('validation');

        let setup;
        let setupError;
        try {
            const [weightsBin, weightsManifest] = weights;
            runtime = await createRT(device, {
                w: canvas.width, h: canvas.height, weightsBin, weightsManifest,
                textureInput: true, textureOutput: true, staticGuard: true, portableKernels,
            });
            if (!valid()) throw new Error('Отменено');
            const context = canvas.getContext('webgpu');
            if (!context) throw new Error('Поверхность WebGPU недоступна.');
            const format = navigator.gpu.getPreferredCanvasFormat();
            context.configure({ device, format, alphaMode: 'opaque' });

            const renderable = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT;
            const texture = (width, height, usage) =>
                device.createTexture({ size: [width, height], format: 'rgba8unorm', usage });
            const capture = texture(video.videoWidth, video.videoHeight, renderable | GPUTextureUsage.COPY_DST);
            const anchors = Array.from({ length: ANCHOR_SLOTS },
                () => texture(canvas.width, canvas.height, renderable));
            const output = texture(canvas.width, canvas.height,
                GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING);
            const scaleFrame = makeBlitter(device, 'rgba8unorm');
            timer = createGpuTimestampRing(device, 2, 2);
            const present = makeBlitter(device, format, timer);
            setup = { context, capture, anchors, output, scaleFrame, present };
        } catch (error) {
            setupError = error;
            throw error;
        } finally {
            const validation = device.popErrorScope();
            const internal = device.popErrorScope();
            const errors = await Promise.all([validation, internal]);
            const problem = errors.find(Boolean);
            if (problem && !setupError) throw problem;
        }

        handler = event => onError(event.error);
        device.addEventListener('uncapturederror', handler);
        device.lost.then(info => { if (alive) onError(new Error(info.message)); });
        const { context, capture, anchors, output, scaleFrame, present } = setup;
        return {
            label: 'ИИ · ' + mode,
            gpuTimerAvailable: Boolean(timer),
            capture(slot) {
                device.queue.copyExternalImageToTexture({ source: video }, { texture: capture },
                    [video.videoWidth, video.videoHeight]);
                scaleFrame(capture, anchors[slot]);
            },
            gpuMilliseconds: () => performance.now() - measuredAt < 1800 ? gpuMs : null,
            queueMilliseconds: () => performance.now() - queuedAt < 1800 ? queueMs : null,
            draw(pair, phase) {
                const measure = Boolean(timer && ++renderCount % 23 === 0);
                const timings = measure ? [] : null;
                let frame = anchors[phase === 1 ? pair.current : pair.previous];
                if (phase > 0 && phase < 1) {
                    if (!pair.prepared) {
                        const prep = runtime.prepPair(anchors[pair.previous], anchors[pair.current], {measure});
                        timings?.push(prep);
                        pair.prepared = true;
                    }
                    const synthesized = runtime.runT(phase, output, {measure});
                    timings?.push(synthesized);
                    frame = output;
                }
                const blit = present(frame, context.getCurrentTexture(), measure);
                if (timings) {
                    timings.push(blit);
                    Promise.all(timings).then(values => {
                        if (!alive || !values.every(value => Number.isFinite(value) && value >= 0)) return;
                        const ms = values.reduce((sum, value) => sum + value, 0);
                        gpuMs = gpuMs == null ? ms : gpuMs * 0.8 + ms * 0.2;
                        measuredAt = performance.now();
                    }).catch(() => {});
                }
                const submitted = performance.now();
                return device.queue.onSubmittedWorkDone().then(() => {
                    if (!alive) return;
                    queuedAt = performance.now();
                    const elapsed = queuedAt - submitted;
                    queueMs = queueMs == null ? elapsed : queueMs * 0.8 + elapsed * 0.2;
                });
            },
            destroy,
        };
    } catch (error) {
        destroy();
        throw error;
    }
}

function frameDimensions(video, shortSide, longSide, aligned = true) {
    const sw = video.videoWidth;
    const sh = video.videoHeight;
    const scale = Math.min(1, shortSide / Math.min(sw, sh), longSide / Math.max(sw, sh));
    const unit = aligned ? 16 : 1;
    const align = value => Math.max(unit, Math.round(value * scale / unit) * unit);
    return { width: align(sw), height: align(sh) };
}

function makeCanvas(video, shortSide, longSide, aligned = true) {
    const { width, height } = frameDimensions(video, shortSide, longSide, aligned);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'all:initial!important;position:fixed!important;'
        + 'pointer-events:none!important;z-index:2147483000!important;visibility:hidden!important;'
        + 'left:0px!important;top:0px!important;width:100px!important;height:100px!important';
    return canvas;
}

function hideCanvas(active) {
    if (active.visible) {
        active.canvas.style.setProperty('visibility', 'hidden', 'important');
        const previous = active.originalOpacity;
        const style = active.video.style;
        if (previous && style.getPropertyValue('opacity') === '0.01'
            && style.getPropertyPriority('opacity') === 'important') {
            if (previous.value) style.setProperty('opacity', previous.value, previous.priority);
            else style.removeProperty('opacity');
        }
        active.originalOpacity = null;
    }
    active.visible = false;
}

function clearPair(active, resetBackend = true) {
    if (resetBackend) active.backend?.reset?.();
    active.pairs.length = 0;
    active.mediaTime = NaN;
    active.anchorWall = NaN;
    active.lastRenderCallback = active.renderInterval = undefined;
    active.frameClock = null;
    active.lastSampleTime = null;
    active.lastAnchor = null;
    active.lastMidpoint = null;
    active.lastDrawAt = null;
    active.positionCheckedAt = -Infinity;
    hideCanvas(active);
}

function discardBackend(active) {
    active.attempt++;
    clearPair(active, false);
    active.pendingDraws = 0;
    active.canvas?.remove();
    active.backend?.destroy();
    active.backend = active.canvas = null;
    active.outputFps = active.generatedFps = active.drawn = active.generated = 0;
    active.engineInputFps = null;
}

function stop() {
    const active = session;
    session = undefined;
    if (!active) return;
    if (active.callback != null) active.video.cancelVideoFrameCallback(active.callback);
    discardBackend(active);
}

function describeNeuralError(error) {
    const message = String(error?.message || error).replace(/\s+/g, ' ').trim();
    const driver = message.match(/\b(?:VK_ERROR_[A-Z_]+|DXGI_ERROR_[A-Z_]+)\b/)?.[0];
    const stage = message.match(/^([\w ]+):/)?.[1];
    return (driver ? (stage ? stage + ' · ' : '') + driver : message).slice(0, 130);
}

function fallback(active, kind, error) {
    if (session !== active) return;
    const denied = error?.name === 'SecurityError';
    if (!denied && kind === 'flyhigh') {
        if (portableGpu && active.backend?.captureMode() === 'WebGPU' && !active.flyHighCanvasCapture) {
            // Some MediaTek WebView drivers fail when sampling the hardware decoder texture.
            active.flyHighCanvasCapture = true;
            discardBackend(active);
            prepareBackend(active, 'flyhigh');
            return;
        }
        if (active.backend && !active.backend.portable && !active.flyHighPortable) {
            active.flyHighPortable = true;
            discardBackend(active);
            prepareBackend(active, 'flyhigh');
            return;
        }
        active.flyHighFailure = describeNeuralError(error);
    }
    if (!denied && kind === 'neural') neuralFailure = describeNeuralError(error);
    if (!denied && kind === 'neural-gl') webGlNeuralFailure = describeNeuralError(error);
    discardBackend(active);
    if (denied || kind === 'blend') {
        active.tried = true;
        active.status = denied ? 'Веб-плеер закрыл доступ к кадрам.' : 'FG недоступен для этого видео.';
    } else {
        prepareBackend(active, kind === 'flyhigh' && (portableGpu || useFlyHighCadence(active)) ? 'motion'
            : kind === 'flyhigh' || kind === 'neural' ? 'neural-gl'
            : kind === 'motion' ? 'blend' : 'motion');
    }
}

async function prepareBackend(active, first) {
    active.tried = true;
    const attempt = ++active.attempt;
    const valid = () => session === active && attempt === active.attempt;
    const { video } = active;
    const kinds = ['flyhigh', 'neural', 'neural-gl', 'motion', 'blend'];
    for (const kind of kinds.slice(kinds.indexOf(first))) {
        if (!valid()) return;
        if (first === 'flyhigh' && kind === 'neural') continue;
        if (first === 'flyhigh' && (portableGpu || useFlyHighCadence(active)) && kind === 'neural-gl') continue;
        if (kind === 'neural-gl' && webGlNeuralFailure) continue;
        const isNeural = kind === 'flyhigh' || kind === 'neural' || kind === 'neural-gl';
        active.status = kind === 'flyhigh' ? 'Запуск FlyHigh…'
            : isNeural ? 'Настройка ИИ…' : 'Запуск совместимого режима…';
        const onError = error => { if (valid()) fallback(active, kind, error); };
        try {
            let canvas;
            let backend;
            if (kind === 'flyhigh') {
                const portable = portableGpu || active.flyHighPortable;
                const large = quality > 0 && !portable && powerTier === 0;
                const cadence = useFlyHighCadence(active);
                const fastLevel = targetFps >= 90 || cadence || compactFlyHigh || active.flyHighLevel > 0
                    ? Math.max(active.flyHighLevel ?? 0, portable || powerTier || compactFlyHigh ? 1 : 0) : -1;
                const sizes = cadence ? [[320, 576], [288, 512], [224, 400]]
                    : [large ? [480, 854] : [384, 688], [320, 576], [256, 464]];
                const modelFrame = fastLevel >= 0 ? frameDimensions(video, ...sizes[fastLevel])
                    : large ? frameDimensions(video, 540, 960)
                    : portable || powerTier ? frameDimensions(video, 288, 512) : frameDimensions(video, 384, 688);
                const fullResolution = !portable && !powerTier && fastLevel < 2
                    && (fastLevel === 0 || youtube || (compactFlyHigh && !cadence));
                const displaySize = fullResolution ? [1080, 1920]
                    : fastLevel === 2 && !youtube ? [540, 960] : [720, 1280];
                canvas = makeCanvas(video, ...displaySize, false);
                backend = await makeFlyHighBackend(canvas, modelFrame, video, targetFps, cadence, fastLevel,
                    portable, valid, onError, portableGpu || active.flyHighCanvasCapture);
                active.flyHighLevel = Math.max(0, fastLevel);
            } else if (kind === 'neural') {
                let adapter = await navigator.gpu?.requestAdapter();
                if (!valid()) return;
                if (!adapter) throw new Error('WebGPU недоступен.');
                if (Math.max(video.videoWidth, video.videoHeight) > adapter.limits.maxTextureDimension2D) {
                    throw new Error('Видео превышает лимит текстуры WebGPU.');
                }
                const weights = await fetchModel();
                let modes = portableGpu ? ['FP32'] : adapter.features.has('shader-f16')
                    ? ['FP16', 'FP16 совместимый', 'FP32'] : ['FP32'];
                if (modes.includes(lastNeuralMode)) modes = modes.slice(modes.indexOf(lastNeuralMode));
                const errors = [];
                for (const mode of modes) {
                    if (!valid()) return;
                    active.status = 'Настройка ИИ · ' + mode;
                    canvas = mode === 'FP16' ? makeCanvas(video, 288, 512) : makeCanvas(video, 224, 400);
                    try {
                        backend = await makeNeuralBackend(canvas, video, adapter, mode, weights, valid, onError);
                        lastNeuralMode = mode;
                        break;
                    } catch (error) {
                        if (!valid()) return;
                        if (error?.name === 'SecurityError') throw error;
                        errors.push(describeNeuralError(error));
                        if (mode === modes[modes.length - 1]) break;
                        adapter = await navigator.gpu.requestAdapter();
                        if (!adapter) break;
                    }
                }
                if (!backend) throw new Error([...new Set(errors)].join(' / '));
            } else {
                const weights = kind === 'neural-gl' ? await fetchModel() : null;
                if (!valid()) return;
                const economical = powerTier !== 0 || active.reducedResolution || portableGpu;
                canvas = portableGpu && kind === 'motion'
                    ? active.reducedResolution || powerTier >= 2 ? makeCanvas(video, 360, 640)
                        : targetFps > 60 ? makeCanvas(video, 480, 854) : makeCanvas(video, 540, 960)
                    : economical
                    ? makeCanvas(video, powerTier < 2 && (quality || active.reducedResolution) ? 480 : 360,
                        powerTier < 2 && (quality || active.reducedResolution) ? 854 : 640)
                    : youtube ? makeCanvas(video, quality ? 720 : 576, quality ? 1280 : 1024)
                        : makeCanvas(video, quality ? 720 : 480, quality ? 1280 : 848);
                backend = kind === 'blend' ? makeBlendBackend(canvas, video)
                    : makeMotionBackend(canvas, video, onError, youtube, economical, weights,
                        active.compactNeural || powerTier > 0 || portableGpu);
            }
            if (!valid()) { backend.destroy(); return; }
            active.canvas = canvas;
            active.backend = backend;
            active.kind = kind;
            active.slowSamples = 0;
            active.status = '';
            if (!isNeural && !compatibilityOnly) {
                if (active.neuralSlow) active.status = 'ИИ не успевает к выбранному FPS';
                else if (webGlNeuralFailure) {
                    active.status = 'ИИ недоступен · ' + (neuralFailure ? neuralFailure + ' / ' : '')
                        + webGlNeuralFailure;
                }
            }
            if (kind !== 'flyhigh' && active.flyHighFailure) {
                active.status = 'FlyHigh недоступен · ' + active.flyHighFailure;
            }
            return;
        } catch (error) {
            if (!valid()) return;
            if (error?.name === 'SecurityError' || kind === 'blend') {
                fallback(active, kind, error);
                return;
            }
            if (kind === 'neural') neuralFailure = describeNeuralError(error);
            if (kind === 'flyhigh') active.flyHighFailure = describeNeuralError(error);
            if (kind === 'neural-gl') webGlNeuralFailure = describeNeuralError(error);
        }
    }
}

function start(video, now) {
    const active = {
        video, width: video.videoWidth, height: video.videoHeight, source: video.currentSrc,
        attempt: 0, slot: 0, pairs: [], mediaTime: NaN, anchorWall: NaN,
        sampleStart: now, decoded: 0, drawn: 0, generated: 0, rafCount: 0, rafFps: null,
        inputFps: null, sourceFps: null, cadenceSamples: 0, sourceIntervals: [],
        outputFps: 0, generatedFps: 0, status: '',
    };
    session = active;
    if (video.requestVideoFrameCallback) {
        active.callback = video.requestVideoFrameCallback((time, metadata) => decode(active, time, metadata));
    } else {
        active.status = 'Нужен Android System WebView с поддержкой кадров видео.';
    }
}

function decode(active, now, metadata) {
    if (session !== active) return;
    const { video, backend } = active;
    active.callback = video.requestVideoFrameCallback((time, frame) => decode(active, time, frame));
    active.decoded++;
    if (flyHigh) {
        const elapsed = metadata.mediaTime - active.previousDecodedTime;
        const frames = metadata.presentedFrames - active.previousDecodedFrame;
        const fps = frames / elapsed;
        if (frames >= 1 && frames <= 4 && elapsed > 0 && elapsed <= 0.25
            && fps >= 10 && fps <= 180 && active.sourceIntervals.length < 96) {
            active.sourceIntervals.push(fps);
        }
        active.previousDecodedTime = metadata.mediaTime;
        active.previousDecodedFrame = metadata.presentedFrames;
    }
    if (!backend || !needsGeneration(active) || processingAd(active)) return;
    if (video.videoWidth !== active.width || video.videoHeight !== active.height
        || video.currentSrc !== active.source || video.seeking || document.hidden) {
        clearPair(active);
        return;
    }
    try {
        if (backend.receiveFrame) {
            backend.receiveFrame(metadata).catch(error => {
                if (active.backend === backend) fallback(active, active.kind, error);
            });
        } else bufferFrame(active, now, metadata);
    } catch (error) {
        fallback(active, active.kind, error);
    }
}

function bufferFrame(active, now, metadata) {
    const seconds = metadata.mediaTime;
    const delta = seconds - active.mediaTime;
    const rate = Math.abs(active.video.playbackRate) || 1;
    const duration = delta * 1000 / rate;
    const observedWall = metadata.expectedDisplayTime ?? now;
    const predictedWall = active.anchorWall + duration;
    const timingError = observedWall - predictedWall;
    const isContinuous = Number.isFinite(timingError) && delta > 0 && delta <= 0.25
        && Math.abs(timingError) < Math.max(80, duration * 2);
    if (!isContinuous) clearPair(active);

    const previous = active.slot;
    const previousFrame = active.presentedFrame;
    active.presentedFrame = metadata.presentedFrames;
    active.slot = (previous + 1) % ANCHOR_SLOTS;
    while (active.pairs[0] && (active.pairs[0].previous === active.slot
        || active.pairs[0].current === active.slot)) active.pairs.shift();
    active.backend.capture(active.slot);
    active.mediaTime = seconds;
    active.anchorWall = isContinuous
        ? predictedWall + Math.max(-0.35, Math.min(0.35, timingError * 0.08)) : observedWall;
    if (isContinuous) {
        // A fixed playback delay leaves time for the next decoded frame. The
        // previous per-pair delay could move the animation clock backward.
        const frameCount = Math.max(1, metadata.presentedFrames - previousFrame || 1);
        active.frameClock ??= { delay: Math.max(30, Math.min(85, duration / frameCount + 15)), rate };
        active.pairs.push({
            previous, current: active.slot, start: seconds - delta, length: delta,
            prepared: false,
            skippedSourceFrame: frameCount > 1,
        });
    }
}

function position(active) {
    const { video, canvas } = active;
    const fullscreen = document.fullscreenElement;
    if (fullscreen === video || (fullscreen && !fullscreen.contains(video))) return false;
    const parent = theater?.video === video ? theater.container
        : video.parentElement || fullscreen || document.documentElement;
    if (canvas.parentElement !== parent) parent.append(canvas);
    const rect = video.getBoundingClientRect();
    const scale = Math.min(rect.width / active.width, rect.height / active.height);
    const width = active.width * scale;
    const height = active.height * scale;
    if (width < 1 || height < 1) return false;
    const x = rect.left + (rect.width - width) / 2;
    const y = rect.top + (rect.height - height) / 2;
    const actual = canvas.getBoundingClientRect();
    if (!actual.width || !actual.height) return false;
    if (Math.abs(x - actual.left) < 0.5 && Math.abs(y - actual.top) < 0.5
        && Math.abs(width - actual.width) < 0.5 && Math.abs(height - actual.height) < 0.5) return true;
    // Transformed ancestors can make fixed-position children local to the player.
    const css = canvas.style;
    const sx = actual.width / parseFloat(css.width);
    const sy = actual.height / parseFloat(css.height);
    css.setProperty('left', (parseFloat(css.left) + (x - actual.left) / sx) + 'px', 'important');
    css.setProperty('top', (parseFloat(css.top) + (y - actual.top) / sy) + 'px', 'important');
    css.setProperty('width', width / sx + 'px', 'important');
    css.setProperty('height', height / sy + 'px', 'important');
    return true;
}

function render(active, now) {
    const { canvas, pairs, video, backend } = active;
    if (backend.presentFrame) {
        if (document.fullscreenElement === video) { hideCanvas(active); return; }
        if (!active.visible || now - active.positionCheckedAt >= 100
            || active.positionFullscreen !== document.fullscreenElement || active.positionTheater !== theater) {
            if (!position(active)) { hideCanvas(active); return; }
            active.positionCheckedAt = now;
            active.positionFullscreen = document.fullscreenElement;
            active.positionTheater = theater;
        }
        const frame = backend.presentFrame(now);
        if (frame) {
            revealCanvas(active);
            active.lastDrawAt = now;
            active.drawn++;
            if (frame === 'generated') active.generated++;
        } else if (active.visible && now - active.lastDrawAt > 250) hideCanvas(active);
        return;
    }
    if (video.seeking || !pairs.length || document.fullscreenElement === video) {
        hideCanvas(active);
        return;
    }
    if (active.visible && now - active.lastDrawAt > 250) hideCanvas(active);
    if ((active.pendingDraws ?? 0) >= 2) return;
    // Plan for the upcoming refresh. Decoding may finish before or after this callback.
    const delta = now - active.lastRenderCallback;
    if (delta > 0 && delta < 50) {
        active.renderInterval = active.renderInterval == null ? delta
            : active.renderInterval * 0.8 + delta * 0.2;
    }
    active.lastRenderCallback = now;
    const refresh = active.renderInterval ? 1000 / active.renderInterval : active.rafFps || targetFps;
    const wallTime = now + 250 / refresh;
    const rate = Math.abs(video.playbackRate) || 1;
    const clock = active.frameClock;
    if (rate !== clock.rate) { clearPair(active); return; }
    if (wallTime - active.anchorWall > clock.delay + 200) {
        hideCanvas(active);
        return;
    }
    const frequency = targetFps / rate;
    // If WebView cannot reach the target, use its actual refresh timestamps.
    // Snap only when intentionally limiting a faster display.
    const mediaTime = active.mediaTime + (wallTime - active.anchorWall - clock.delay) * rate / 1000;
    const sampleTime = refresh > targetFps * 1.1
        ? Math.floor(mediaTime * frequency + 0.001) / frequency : mediaTime;
    if (sampleTime <= (active.lastSampleTime ?? -Infinity)) return;
    while (pairs.length > 1 && pairs[1].start <= sampleTime + 0.00001) pairs.shift();
    const pair = pairs[0];
    const fraction = (sampleTime - pair.start) / pair.length;
    if (fraction < 0) return;
    let phase = fraction >= 1 || (!pair.skippedSourceFrame && fraction >= 0.91) ? 1
        : fraction <= 0.09 || pair.skippedSourceFrame ? 0 : fraction;
    // At 2x, present an original and one midpoint even when the display
    // callback is offset from the source cadence. Model inference is per midpoint.
    const displayRate = Math.min(targetFps, refresh);
    const drawsPerPair = pair.length * displayRate / rate;
    if ((active.kind === 'neural' || active.kind === 'neural-gl')
        && !pair.skippedSourceFrame && Math.abs(drawsPerPair - 2) < 0.12) {
        phase = Math.round(Math.min(1, fraction) * 2) / 2;
        if (phase === 0.5 && active.lastMidpoint === pair && active.visible) return;
    }
    const anchor = phase === 0 ? pair.previous : phase === 1 ? pair.current : null;
    if (anchor != null && active.visible && active.lastAnchor === anchor) {
        active.lastDrawAt = now;
        return;
    }
    if (!active.visible || now - active.positionCheckedAt >= 100
        || active.positionFullscreen !== document.fullscreenElement || active.positionTheater !== theater) {
        if (!position(active)) { hideCanvas(active); return; }
        active.positionCheckedAt = now;
        active.positionFullscreen = document.fullscreenElement;
        active.positionTheater = theater;
    }

    function counted() {
        if (active.backend !== backend) return;
        active.drawn++;
        if (phase > 0 && phase < 1) active.generated++;
    }
    const completion = backend.draw(pair, phase, !youtube || Boolean(theater || document.fullscreenElement));
    if (completion === false) return;
    revealCanvas(active);
    active.lastDrawAt = now;
    active.lastSampleTime = sampleTime;
    active.lastAnchor = anchor;
    active.lastMidpoint = phase === 0.5 ? pair : null;
    if (completion) {
        active.pendingDraws = (active.pendingDraws ?? 0) + 1;
        completion.then(() => {
            if (active.backend === backend) active.pendingDraws--;
            counted();
        }, error => {
            if (active.backend === backend) fallback(active, active.kind, error);
        });
    } else counted();
}

function revealCanvas(active) {
    if (active.visible) return;
    const style = active.video.style;
    active.originalOpacity = {
        value: style.getPropertyValue('opacity'),
        priority: style.getPropertyPriority('opacity'),
    };
    active.canvas.style.setProperty('visibility', 'visible', 'important');
    style.setProperty('opacity', '0.01', 'important');
    active.visible = true;
}

function useFlyHighCadence(active) {
    const sourceFps = active.sourceFps ?? active.inputFps;
    return animeSmoothing && sourceFps != null && sourceFps <= 31;
}

function sample(active, now) {
    const seconds = (now - active.sampleStart) / 1000;
    if (seconds < 1.5) return;
    active.inputFps = active.video.requestVideoFrameCallback ? Math.round(active.decoded / seconds) : null;
    if (active.sourceIntervals?.length >= 6) {
        active.sourceIntervals.sort((a, b) => a - b);
        // Host callbacks can miss 60 FPS frames when loaded. A faster stable
        // interval distinguishes that case from a genuinely 24–30 FPS video.
        active.sourceFps = Math.round(active.sourceIntervals[Math.floor(active.sourceIntervals.length * 0.75)]);
    }
    if (active.sourceIntervals) active.sourceIntervals.length = 0;
    const accepted = active.backend?.takeAcceptedFrames?.();
    active.engineInputFps = accepted == null ? null : Math.round(accepted / seconds);
    active.outputFps = Math.round(active.drawn / seconds);
    active.generatedFps = Math.round(active.generated / seconds);
    active.rafFps = active.rafCount ? Math.round(active.rafCount / seconds) : null;
    active.decoded = active.drawn = active.generated = active.rafCount = 0;
    active.sampleStart = now;
    if (active.kind === 'flyhigh' && active.backend
        && active.backend.cadence !== useFlyHighCadence(active)) {
        active.cadenceSamples = (active.cadenceSamples ?? 0) + 1;
        if (active.cadenceSamples >= 2) {
            active.cadenceSamples = 0;
            discardBackend(active);
            prepareBackend(active, 'flyhigh');
            return;
        }
    } else active.cadenceSamples = 0;
    const affordable = Math.min(targetFps, active.rafFps);
    if (active.kind === 'flyhigh' && active.backend && active.visible) {
        const queue = active.backend.queueMilliseconds();
        const gpuBehind = queue != null && queue > (1000 / targetFps) * 2;
        const cadence = active.backend.cadence;
        const behindInput = active.engineInputFps != null
            && active.engineInputFps < active.inputFps * 0.85;
        const missedTarget = (behindInput || gpuBehind) && affordable >= 55
            && active.outputFps < affordable * 0.88;
        const missedRefresh = gpuBehind && active.rafFps < targetFps * 0.88;
        const canReduce = active.flyHighLevel < 2;
        const persistentStall = behindInput && active.outputFps < Math.min(55, affordable * 0.9);
        const overloaded = canReduce ? missedTarget || missedRefresh : persistentStall;
        active.slowSamples = active.engineInputFps > 0 && overloaded ? active.slowSamples + 1 : 0;
        if (active.slowSamples >= (cadence ? 2 : 3)) {
            if (canReduce) active.flyHighLevel++;
            discardBackend(active);
            if (!canReduce) active.flyHighFailure = 'Не успевает обрабатывать исходные кадры';
            prepareBackend(active, canReduce ? 'flyhigh' : 'motion');
            return;
        }
    }
    if ((active.kind === 'neural' || active.kind === 'neural-gl') && active.visible && affordable > 0) {
        active.slowSamples = active.outputFps < affordable * 0.78 ? (active.slowSamples ?? 0) + 1 : 0;
        if (active.slowSamples >= 3) {
            const useCompact = !webGlNeuralFailure && !active.compactNeural && powerTier === 0;
            discardBackend(active);
            if (useCompact) {
                active.compactNeural = true;
                prepareBackend(active, 'neural-gl');
            } else {
                active.neuralSlow = true;
                prepareBackend(active, 'motion');
            }
        }
    }
    if (active.kind === 'motion' && active.visible && affordable > 0 && targetFps > 60
        && powerTier === 0 && !active.reducedResolution
        && active.canvas.width * active.canvas.height > (portableGpu ? 360000 : 410000)) {
        active.slowSamples = active.outputFps < affordable * 0.84 ? (active.slowSamples ?? 0) + 1 : 0;
        if (active.slowSamples >= 3) {
            active.reducedResolution = true;
            discardBackend(active);
            prepareBackend(active, 'motion');
        }
    }
}

function isPlaying(active) {
    return active && active.video.readyState >= 2
        && !active.video.paused && !active.video.ended && !active.video.seeking;
}

function needsGeneration(active) {
    // Measure the original stream once before enabling the overlay if the target
    // is 60. Avoid copying and drawing every frame of a 60 FPS source again.
    return targetFps > 0 && (targetFps > 60 || (active.inputFps != null && active.inputFps < 56));
}

function processingAd(active) {
    return filterAds && adPlayer?.contains(active.video)
        && (adPlayer.classList.contains('ad-showing') || adPlayer.classList.contains('ad-interrupting'));
}

function tick(now) {
    if (document.hidden || suspended) return;
    const fromRaf = scheduled?.raf;
    if (now >= nextSearch) {
        nextSearch = now + (session?.playing ? 650 : 800);
        updateAdFilter();
        const video = findVideo();
        if (session && (session.video !== video || session.width !== video.videoWidth
            || session.height !== video.videoHeight || session.source !== video.currentSrc)) stop();
        if (!session && video) start(video, now);
    }
    const active = session;
    if (isPlaying(active)) {
        const generate = needsGeneration(active);
        if (generate && active.video.requestVideoFrameCallback && !active.tried && !processingAd(active)
            && (!flyHigh || active.inputFps != null)) {
            prepareBackend(active, compatibilityOnly || active.neuralSlow ? 'motion'
                : flyHigh ? active.flyHighFailure ? (portableGpu || useFlyHighCadence(active) ? 'motion' : 'neural-gl') : 'flyhigh'
                : portableGpu || neuralFailure || powerTier > 0 ? 'neural-gl' : 'neural');
        }
        if (!generate && active.tried) {
            discardBackend(active);
            active.tried = false;
        }
        if ((!generate || processingAd(active)) && active.backend) {
            if (!active.bypassing) {
                try { clearPair(active); }
                catch (error) { fallback(active, active.kind, error); }
                active.bypassing = true;
            }
        } else if (generate && active.backend) {
            active.bypassing = false;
            try { render(active, now); }
            catch (error) { fallback(active, active.kind, error); }
        }
        if (!active.playing) {
            active.sampleStart = now;
            active.decoded = active.drawn = active.generated = active.rafCount = 0;
        }
        if (fromRaf) active.rafCount++;
        active.playing = true;
        sample(active, now);
    } else if (active) {
        if (active.playing) {
            active.playing = false;
            active.idleSince = now;
            try { clearPair(active); }
            catch (error) { fallback(active, active.kind, error); }
            active.inputFps = active.rafFps = null;
            active.outputFps = active.generatedFps = 0;
        }
        if (active.tried && now - active.idleSince >= 4000) {
            discardBackend(active);
            active.tried = false;
        }
    }
    schedule();
}

function schedule() {
    if (scheduled) {
        const cancel = scheduled.raf ? cancelAnimationFrame : clearTimeout;
        cancel(scheduled.id);
    }
    scheduled = undefined;
    if (document.hidden || suspended) return;
    if (session?.backend && isPlaying(session) && needsGeneration(session) && !processingAd(session)) {
        scheduled = { raf: true, id: requestAnimationFrame(tick) };
    } else {
        scheduled = { raf: false, id: setTimeout(() => tick(performance.now()), targetFps && session?.playing ? 240 : 600) };
    }
}

window.framegenAndroid = {
    setTheater,
    isTheater() { return Boolean(theater?.video.isConnected); },
    suspend() {
        suspended = true;
        stop();
        schedule();
    },
    dispose() {
        this.suspend();
        setTheater(false);
        filterAds = false;
        updateAdFilter();
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('pagehide', stop);
        delete window.framegenAndroid;
    },
    configure(fps, compat, ads, detail = 0, tier = 0, fly = false, anime = true, portable = false,
        compact = false) {
        if (![0, 60, 90, 120, 144].includes(fps)) return;
        const switching = compatibilityOnly !== compat || quality !== detail || powerTier !== tier
            || flyHigh !== fly || (fly && (animeSmoothing !== anime || compactFlyHigh !== compact))
            || portableGpu !== portable
            || Boolean(fps) !== Boolean(targetFps);
        const targetChanged = targetFps !== fps;
        if (compatibilityOnly && !compat) neuralFailure = webGlNeuralFailure = '';
        compatibilityOnly = compat;
        flyHigh = fly;
        animeSmoothing = anime;
        portableGpu = portable;
        compactFlyHigh = compact;
        quality = detail;
        powerTier = tier;
        targetFps = fps;
        suspended = false;
        nextSearch = 0;
        if (filterAds !== ads) {
            filterAds = ads;
            updateAdFilter();
        }
        if (session && (switching || (fly && targetChanged))) {
            discardBackend(session);
            session.tried = false;
            session.status = '';
            session.reducedResolution = false;
            session.compactNeural = false;
            session.neuralSlow = false;
            session.flyHighFailure = '';
            session.flyHighPortable = false;
            session.flyHighCanvasCapture = false;
            session.flyHighLevel = 0;
            session.sourceFps = null;
            session.sourceIntervals.length = 0;
            session.cadenceSamples = 0;
            session.slowSamples = 0;
        } else if (session && targetChanged) {
            if (session.neuralSlow) {
                discardBackend(session);
                session.tried = false;
                session.neuralSlow = false;
            } else clearPair(session);
            session.outputFps = session.generatedFps = session.drawn = session.generated = 0;
        }
        schedule();
    },
    stats() {
        const active = session;
        const running = Boolean(targetFps && active?.visible && isPlaying(active) && !processingAd(active));
        const gpuMs = running ? active.backend?.gpuMilliseconds?.() ?? null : null;
        return {
            running,
            playing: Boolean(isPlaying(active)),
            bypassed: Boolean(targetFps === 60 && isPlaying(active) && !needsGeneration(active)
                && active.inputFps != null),
            configuredFps: targetFps,
            gpuTimerAvailable: Boolean(active?.backend?.gpuTimerAvailable),
            gpuMs,
            queueMs: running ? active.backend?.queueMilliseconds?.() ?? null : null,
            gpuBudgetPercent: gpuMs == null || !active.outputFps ? null : Math.round(gpuMs * active.outputFps / 10),
            input: active?.inputFps ?? -1,
            sourceFps: active?.sourceFps ?? -1,
            engineInputFps: active?.engineInputFps ?? -1,
            output: active?.inputFps != null && active?.backend ? active.outputFps : -1,
            generated: active?.inputFps != null && active?.backend ? active.generatedFps : -1,
            renderHz: active?.rafFps ?? -1,
            sourceWidth: active?.width ?? 0,
            sourceHeight: active?.height ?? 0,
            renderWidth: active?.canvas?.width ?? 0,
            renderHeight: active?.canvas?.height ?? 0,
            modelWidth: active?.backend?.workWidth ?? 0,
            modelHeight: active?.backend?.workHeight ?? 0,
            captureMode: active?.backend?.captureMode?.() ?? '',
            backend: active?.backend?.label ?? '',
            neuralActive: running && (active.kind === 'flyhigh' || active.kind === 'neural' || active.kind === 'neural-gl'),
            flyHighActive: running && active.kind === 'flyhigh',
            flyHighFast: running && active.kind === 'flyhigh' && active.backend.fast,
            animeCadenceActive: running && active.kind === 'flyhigh' && active.backend.cadence,
            status: !active ? 'Запусти видео' : active.video.paused || active.video.ended
                ? 'Пауза' : active.status || (targetFps && active.inputFps == null ? 'Измеряю FPS…'
                    : active.reducedResolution ? 'Разрешение FG снижено для стабильности' : ''),
        };
    },
};
function onVisibility() {
    if (document.hidden) stop();
    nextSearch = 0;
    schedule();
}
document.addEventListener('visibilitychange', onVisibility);
window.addEventListener('pagehide', stop);
schedule();
