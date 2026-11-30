let flyHighRuntime;
let flyHighModel;

// Sample scene changes on the GPU. The result stays on the device so a
// late mapAsync readback cannot make the decoder callback drop a frame.
const FLYHIGH_CUT_SHADER = `
@group(0) @binding(0) var earlier: texture_2d<f32>;
@group(0) @binding(1) var later: texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> cut: u32;
@compute @workgroup_size(1) fn check() {
    let size = vec2i(textureDimensions(earlier));
    var difference = 0.0;
    var peak = 0.0;
    for (var i = 0; i < 64; i++) {
        let p = (vec2i(i % 8, i / 8) * 2 + vec2i(1)) * size / 16;
        let d = abs(textureLoad(earlier, p, 0).rgb - textureLoad(later, p, 0).rgb);
        let mean = (d.r + d.g + d.b) / 3.0;
        difference += mean;
        peak = max(peak, mean);
    }
    let held = difference < 64.0 * 0.0035 && peak < 0.025;
    cut = select(0u, 1u, held || difference > 64.0 * 0.17);
}
`;

function makeFlyHighCutPresenter(device, context, stream, originals) {
    const flag = device.createBuffer({ size: 4, usage: GPUBufferUsage.STORAGE });
    const classifier = device.createComputePipeline({
        layout: 'auto',
        compute: { module: device.createShaderModule({ code: FLYHIGH_CUT_SHADER }), entryPoint: 'check' },
    });
    const module = device.createShaderModule({ code: MODEL_SHADER.replace(
        '@fragment fn fragment', `@group(0) @binding(2) var originalFrame: texture_2d<f32>;
        @group(0) @binding(3) var<storage, read> cut: u32;
        @group(0) @binding(4) var modelAnchor: texture_2d<f32>;
        @fragment fn fragment`).replace(
        'return textureSample(image, imageSampler, point.uv);',
        `if (cut != 0u) { return textureSampleLevel(originalFrame, imageSampler, point.uv, 0.0); }
        let generated = textureSampleLevel(image, imageSampler, point.uv, 0.0).rgb;
        let full = textureSampleLevel(originalFrame, imageSampler, point.uv, 0.0).rgb;
        let low = textureSampleLevel(modelAnchor, imageSampler, point.uv, 0.0).rgb;
        let delta = abs(generated - low);
        let agreement = 1.0 - smoothstep(0.025, 0.11, max(delta.r, max(delta.g, delta.b)));
        let detail = clamp(full - low, vec3f(-0.12), vec3f(0.12));
        return vec4f(clamp(generated + detail * agreement * 0.75, vec3f(0.0), vec3f(1.0)), 1.0);`) });
    const renderer = device.createRenderPipeline({
        layout: 'auto',
        vertex: { module, entryPoint: 'vertex' },
        fragment: { module, entryPoint: 'fragment', targets: [{ format: navigator.gpu.getPreferredCanvasFormat() }] },
    });
    const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
    const inputViews = new Map();
    const outputViews = new Map();
    const originalViews = originals.map(texture => texture.createView());
    function view(views, slot, output) {
        if (!views.has(slot)) {
            const texture = output ? stream.outputTexture(slot) : stream.inputTexture(slot);
            views.set(slot, texture.createView());
        }
        return views.get(slot);
    }
    let lastPair;
    return {
        draw(slot, pair, useLater) {
            const earlier = view(inputViews, pair.previous, false);
            const later = view(inputViews, pair.current, false);
            const encoder = device.createCommandEncoder();
            if (lastPair !== pair) {
                const check = encoder.beginComputePass();
                check.setPipeline(classifier);
                check.setBindGroup(0, device.createBindGroup({
                    layout: classifier.getBindGroupLayout(0),
                    entries: [{ binding: 0, resource: earlier }, { binding: 1, resource: later },
                        { binding: 2, resource: { buffer: flag } }],
                }));
                check.dispatchWorkgroups(1);
                check.end();
                lastPair = pair;
            }
            const pass = encoder.beginRenderPass({ colorAttachments: [{
                view: context.getCurrentTexture().createView(),
                loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: 'store',
            }] });
            pass.setPipeline(renderer);
            pass.setBindGroup(0, device.createBindGroup({
                layout: renderer.getBindGroupLayout(0),
                entries: [{ binding: 0, resource: sampler },
                    { binding: 1, resource: view(outputViews, slot, true) },
                    { binding: 2, resource: originalViews[useLater ? pair.current : pair.previous] },
                    { binding: 3, resource: { buffer: flag } },
                    { binding: 4, resource: useLater ? later : earlier }],
            }));
            pass.draw(3);
            pass.end();
            device.queue.submit([encoder.finish()]);
        },
        destroy() { flag.destroy(); },
    };
}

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
    const { VideoSource, CanvasPresenter } = flyHighAdapters;
    const engine = await FhEngine.create({ precision, tensorCores: false });
    const device = engine.device();
    let model, stream, pacer, presenter, cutPresenter, listener;
    const fast = fastLevel >= 0;
    const originals = [];
    const separate = canvas.width !== modelFrame.width || canvas.height !== modelFrame.height;
    const inputCount = fast ? ANCHOR_SLOTS : cadence ? 12 : 8;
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

    function destroy() {
        if (!alive) return;
        alive = false;
        epoch++;
        if (listener) device.removeEventListener('uncapturederror', listener);
        presenter?.ctx.unconfigure();
        cutPresenter?.destroy();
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
        lastPts = lastFrame = null;
        recent.length = 0;
        outputs.forEach(slot => { slot.id = null; slot.until = 0; });
        stream.reset();
        pacer.reset(performance.now());
    }

    function generate(now, requests) {
        for (const request of requests || []) {
            const slot = outputs.findIndex(frame => frame.until <= now);
            if (slot < 0 || !stream.generate(request.t, slot)) {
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
            if (fast) {
                stream = engine.session(model, sessionOptions);
                for (let slot = 0; slot < inputCount; slot++) stream.addInput();
                stream.addOutput();
            } else {
                stream = engine.stream(model, sessionOptions, {
                    mode: cadence ? 'video' : 'realtime', cadence,
                    sceneCut: { threshold: 90 / 765 },
                    heldFrames: cadence ? { mean: 2.5 / 765, max: 45 / 765 } : null,
                    inputs: inputCount, outputs: outputs.length,
                });
            }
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
            if (fast) cutPresenter = makeFlyHighCutPresenter(device, presenter.ctx, stream, originals);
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
        if (!fast) pacer = new FhPacer(pacerOptions());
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
        if (fast) return {
            ...common,
            capture,
            draw(pair, phase) {
                if (phase === 0 || phase === 1) {
                    presenter.present({ source: phase === 0 ? pair.previous : pair.current });
                } else {
                    if (!pair.prepared) {
                        stream.pair(pair.previous, pair.current);
                        pair.prepared = true;
                    }
                    stream.mid(phase, 0);
                    cutPresenter.draw(0, pair, phase >= 0.5);
                }
                if (!queueSample && ++drawCount % 24 === 0) {
                    const submitted = performance.now();
                    queueSample = device.queue.onSubmittedWorkDone().then(() => {
                        queueMeasuredAt = performance.now();
                        queueMs = queueMeasuredAt - submitted;
                    }).catch(() => {}).finally(() => { queueSample = null; });
                }
            },
        };
        return {
            ...common,
            reset,
            async receiveFrame(metadata) {
                if (busy) return;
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
                if (slot < 0) return;
                const revision = epoch;
                busy = true;
                try {
                    capture(slot);
                    const c = previous < 0 ? { kind: 'motion' } : await stream.classify(previous, slot);
                    if (!alive || revision !== epoch) return;
                    const now = performance.now();
                    const frame = metadata.presentedFrames;
                    const skipped = Number.isFinite(frame) && lastFrame !== null
                        ? Math.max(0, frame - lastFrame - 1) : 0;
                    generate(now, pacer.sourceFrame(now, {
                        id: slot, ptsMs: pts, kind: c.kind, motion: c.motion, skipped,
                    }));
                    const plan = stream.push(slot, pts);
                    previous = slot;
                    lastPts = pts;
                    lastFrame = Number.isFinite(frame) ? frame : null;
                    recent.push(slot);
                    if (recent.length > (cadence ? 10 : 6)) recent.shift();
                    if (plan.statsPending) {
                        awaitingStats = true;
                        await stream.stats();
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
                return result;
            },
        };
    } catch (error) {
        destroy();
        throw error;
    }
}
