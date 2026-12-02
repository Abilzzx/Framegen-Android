let flyHighRuntime;
let flyHighModel;

function fetchFlyHigh(name, type) {
    return fetch(ASSET_ROOT + 'flyhigh/' + name).then(response => {
        if (!response.ok) throw new Error('FlyHigh: ' + name + ' · HTTP ' + response.status);
        return response[type]();
    });
}

async function makeFlyHighBackend(canvas, modelFrame, video, target, cadence, fastLevel, portableFirst,
    valid, onError, forceCanvasCapture = false) {
    if (!navigator.gpu) throw new Error('WebGPU недоступен в WebView');

    flyHighRuntime ??= fetchFlyHigh('flyhigh_web_bg.wasm', 'arrayBuffer')
        .then(bytes => flyHighBindings.init({ module_or_path: bytes }))
        .catch(error => { flyHighRuntime = null; throw error; });
    flyHighModel ??= Promise.all([
        fetchFlyHigh('graph.json', 'text'),
        fetchFlyHigh('flyhighfg.json', 'text'),
        fetchFlyHigh('flyhighfg.bin', 'arrayBuffer'),
    ]).catch(error => { flyHighModel = null; throw error; });
    const [, [graph, manifest, weights]] = await Promise.all([flyHighRuntime, flyHighModel]);
    if (!valid()) throw new Error('Отменено');

    const precisions = portableFirst ? ['f32', 'f16'] : ['auto', 'f32'];
    let lastError;
    for (const precision of precisions) {
        if (!valid()) throw new Error('Отменено');
        try {
            return await openFlyHigh(canvas, modelFrame, video, target, cadence, fastLevel, precision,
                graph, manifest, weights, valid, onError, forceCanvasCapture);
        } catch (error) {
            if (error?.name === 'SecurityError') throw error;
            lastError = error;
        }
    }
    throw lastError;
}

async function openFlyHigh(canvas, modelFrame, video, target, cadence, fastLevel, precision, graph,
    manifest, weights, valid, onError, forceCanvasCapture) {
    const { FhEngine, FhPacer } = flyHighBindings;
    const { VideoSource, CanvasPresenter, ReadbackNudge, CostSampler } = flyHighAdapters;
    const engine = await FhEngine.create({ precision, tensorCores: false });
    const device = engine.device();
    let model, stream, pacer, presenter, listener, costs;
    const fast = fastLevel >= 0;
    const originals = [];
    const separate = canvas.width !== modelFrame.width || canvas.height !== modelFrame.height;
    const inputCount = cadence ? 12 : 8;
    const internalShortSide = fast
        ? (cadence ? [144, 112, 96] : [176, 144, 112])[fastLevel] : 288;
    let alive = true;
    let epoch = 0;
    let busy = false;
    let awaitingStats = false;
    let previous = -1;
    let lastPts = null;
    let lastFrame = null;
    let rate = video.playbackRate || 1;
    const recent = [];
    const outputs = Array.from({ length: 8 }, () => ({ id: null, until: 0 }));
    let queueSample, queueMs;
    let queueMeasuredAt = -Infinity;
    let drawCount = 0;
    let accepted = 0;
    let missed = 0;
    const nudge = new ReadbackNudge(device);

    function destroy() {
        if (!alive) return;
        alive = false;
        epoch++;
        if (listener) device.removeEventListener('uncapturederror', listener);
        presenter?.ctx.unconfigure();
        if (separate) originals.forEach(texture => texture.destroy());
        pacer?.free();
        stream?.free();
        model?.free();
        engine.free();
        device.destroy();
    }

    function pacerOptions() {
        return { mode: { target }, limitToDisplay: true, motionAdaptive: false, lookahead: cadence,
            midCostSeedMs: 2, playbackRate: rate };
    }

    function reset() {
        epoch++;
        previous = -1;
        missed = 0;
        lastPts = lastFrame = null;
        recent.length = 0;
        outputs.forEach(slot => { slot.id = null; slot.until = 0; });
        stream.reset();
        pacer.reset(performance.now());
        const revision = epoch;
        costs = new CostSampler({
            costSample: (...sample) => alive && revision === epoch && pacer.costSample(...sample),
        }, nudge);
    }

    function generate(now, requests) {
        for (const request of requests || []) {
            const slot = outputs.findIndex(frame => frame.until <= now);
            if (slot < 0 || !costs.generate(stream, request, slot)) {
                pacer.skipped(request.id);
                continue;
            }
            outputs[slot].id = request.id >>> 0;
            outputs[slot].until = Math.max(now, request.due_ms) + 35;
            pacer.generated(now, request.id, outputs[slot].id);
        }
    }

    try {
        if (!valid()) throw new Error('Отменено');
        let setupError, source, downsample;
        for (const scope of ['out-of-memory', 'internal', 'validation']) device.pushErrorScope(scope);
        try {
            model = engine.loadModel(graph, manifest, new Uint8Array(weights));
            const scale = Math.min(fast ? 0.75 : 0.85,
                internalShortSide / Math.min(modelFrame.width, modelFrame.height));
            const internalSize = size => Math.min(size, Math.max(32, Math.floor(size * scale / 16) * 16));
            const sessionOptions = {
                width: modelFrame.width, height: modelFrame.height,
                internal: [internalSize(modelFrame.width), internalSize(modelFrame.height)],
                repair: fast ? 0 : 1, staticProtection: true, nearestSource: true,
                ...(fast ? { render: 'bilinear' } : {}),
                fastRender: !cadence, linearT: !cadence,
            };
            stream = engine.stream(model, sessionOptions, {
                mode: cadence ? 'video' : 'realtime', cadence,
                sceneCut: { threshold: 90 / 765 },
                heldFrames: cadence ? { mean: 2.5 / 765, max: 45 / 765 } : null,
                inputs: inputCount, outputs: outputs.length,
            });
            stream.warmUp();
            if (separate) {
                const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT
                    | GPUTextureUsage.COPY_DST;
                for (let slot = 0; slot < inputCount; slot++) {
                    originals.push(device.createTexture({ size: [canvas.width, canvas.height], format: 'rgba8unorm', usage }));
                }
                downsample = makeBlitter(device, 'rgba8unorm');
            } else {
                for (let slot = 0; slot < inputCount; slot++) originals.push(stream.inputTexture(slot));
            }
            // Anchor frames go directly from their high-resolution GPU texture to the display.
            // Only the neural input and the in-betweens use the smaller frame size.
            const presentationFrames = {
                inputTexture: slot => originals[slot],
                outputTexture: slot => stream.outputTexture(slot),
            };
            source = new VideoSource(device, presentationFrames);
            if (forceCanvasCapture) source.external = false;
            presenter = new CanvasPresenter(device, canvas, presentationFrames);
            await device.queue.onSubmittedWorkDone();
            if (!valid()) throw new Error('Отменено');
        } catch (error) {
            setupError = error;
            throw error;
        } finally {
            const problem = (await Promise.all([device.popErrorScope(), device.popErrorScope(),
                device.popErrorScope()])).find(Boolean);
            if (problem && !setupError) throw problem;
        }
        pacer = new FhPacer(pacerOptions());
        reset();
        listener = event => onError(event.error);
        device.addEventListener('uncapturederror', listener);
        device.lost.then(info => { if (alive) onError(new Error(info.message || 'Устройство WebGPU потеряно')); });

        function capture(slot) {
            try {
                source.write(slot, video);
            } catch (error) {
                if (!source.external || error?.name === 'SecurityError' || error?.name === 'OperationError') {
                    throw error;
                }
                source.external = false;
                source.write(slot, video);
            }
            if (downsample) downsample(originals[slot], stream.inputTexture(slot));
            accepted++;
        }

        const common = {
            label: 'FlyHigh · ' + (engine.info().class === 'portable-f32' ? 'FP32' : 'FP16'),
            cadence,
            fast,
            captureMode: () => source.external ? 'WebGPU' : 'Canvas',
            workWidth: modelFrame.width,
            workHeight: modelFrame.height,
            portable: precision === 'f32' || engine.info().class === 'portable-f32',
            queueMilliseconds: () => performance.now() - queueMeasuredAt < 2000 ? queueMs : null,
            takeAcceptedFrames() {
                const frames = accepted;
                accepted = 0;
                return frames;
            },
            destroy,
        };
        return {
            ...common,
            reset,
            async receiveFrame(metadata) {
                if (busy) { missed++; return; }
                const pts = metadata.mediaTime * 1000;
                if (!Number.isFinite(pts)) return;
                const nextRate = video.playbackRate || 1;
                if (rate !== nextRate) {
                    rate = nextRate;
                    pacer.setOptions(performance.now(), pacerOptions());
                    reset();
                }
                if (lastPts !== null && (pts <= lastPts || pts - lastPts > 250)) reset();
                const slot = stream.nextInput(recent);
                if (slot < 0) { missed++; return; }
                const revision = epoch;
                busy = true;
                try {
                    capture(slot);
                    const c = previous < 0 ? { kind: 'motion' } : await nudge.wrap(stream.classify(previous, slot));
                    if (!alive || revision !== epoch) return;
                    const now = performance.now();
                    const frame = metadata.presentedFrames;
                    const skipped = Number.isFinite(frame) && lastFrame !== null
                        ? Math.max(0, frame - lastFrame - 1) : missed;
                    missed = 0;
                    generate(now, pacer.sourceFrame(now, {
                        id: slot, ptsMs: pts, kind: c.kind, motion: c.motion, skipped,
                    }));
                    const plan = costs.push(stream, slot, pts);
                    previous = slot;
                    lastPts = pts;
                    lastFrame = Number.isFinite(frame) ? frame : null;
                    recent.push(slot);
                    if (recent.length > (cadence ? 10 : 6)) recent.shift();
                    if (plan.statsPending) {
                        awaitingStats = true;
                        await nudge.wrap(stream.stats());
                    }
                } catch (error) {
                    if (alive && revision === epoch && error?.name !== 'OperationError') throw error;
                } finally {
                    awaitingStats = false;
                    busy = false;
                }
            },
            presentFrame(now) {
                if (lastPts === null) return null;
                const tick = pacer.tick(now);
                const frame = tick.present?.frame;
                let result = null;
                if (frame) {
                    if ('output' in frame) {
                        const slot = outputs.findIndex(entry => entry.id === frame.output);
                        if (slot >= 0) {
                            presenter.present({ output: slot });
                            outputs[slot].id = null;
                            outputs[slot].until = 0;
                            result = 'generated';
                        }
                    } else {
                        presenter.present({ source: frame.source });
                        result = 'source';
                    }
                }
                if (!awaitingStats) generate(now, tick.generate);
                else for (const request of tick.generate || []) pacer.skipped(request.id);
                if (result && !queueSample && ++drawCount % 24 === 0) {
                    const submitted = performance.now();
                    queueSample = device.queue.onSubmittedWorkDone().then(() => {
                        queueMeasuredAt = performance.now();
                        queueMs = queueMeasuredAt - submitted;
                    }).catch(() => {}).finally(() => { queueSample = null; });
                }
                return result;
            },
        };
    } catch (error) {
        destroy();
        throw error;
    }
}
