const MOTION_VERTEX = `#version 300 es
out vec2 uv;
void main() {
    vec2 point = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    uv = vec2(point.x, 1.0 - point.y);
    gl_Position = vec4(point * 2.0 - 1.0, 0.0, 1.0);
}
`;

const FLOW_FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 result;
uniform sampler2D previousFrame;
uniform sampler2D currentFrame;
uniform vec2 pixel;

float luma(vec3 color) {
    return dot(color, vec3(0.2126, 0.7152, 0.0722));
}

float matchCost(vec2 q, vec2 dx, vec2 dy, float center, vec4 refs) {
    float middle = abs(center - luma(texture(currentFrame, q).rgb));
    vec4 candidates = vec4(
        luma(texture(currentFrame, q + dx).rgb),
        luma(texture(currentFrame, q - dx).rgb),
        luma(texture(currentFrame, q + dy).rgb),
        luma(texture(currentFrame, q - dy).rgb)
    );
    return (2.0 * middle + dot(abs(refs - candidates), vec4(1.0))) / 6.0;
}

void main() {
    vec2 tap = pixel * 3.0;
    float center = luma(texture(previousFrame, uv).rgb);
    vec2 dx = vec2(tap.x, 0.0);
    vec2 dy = vec2(0.0, tap.y);
    vec4 refs = vec4(
        luma(texture(previousFrame, uv + dx).rgb),
        luma(texture(previousFrame, uv - dx).rgb),
        luma(texture(previousFrame, uv + dy).rgb),
        luma(texture(previousFrame, uv - dy).rgb)
    );
    vec2 best = vec2(0.0);
    float bestCost = 2.0;
    float stillCost = matchCost(uv, dx, dy, center, refs);
    for (int y = -2; y <= 2; y++) {
        for (int x = -2; x <= 2; x++) {
            vec2 shift = vec2(x, y);
            float cost = matchCost(uv + shift * pixel * 6.0, dx, dy, center, refs)
                + 0.003 * dot(shift, shift);
            if (cost < bestCost) {
                bestCost = cost;
                best = shift;
            }
        }
    }
    // Refine the coarse result so slow pans can move by less than six pixels.
    vec2 coarse = best;
    for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
            vec2 shift = coarse + vec2(x, y) / 3.0;
            if (any(greaterThan(abs(shift), vec2(2.0)))) continue;
            float cost = matchCost(uv + shift * pixel * 6.0, dx, dy, center, refs)
                + 0.003 * dot(shift, shift);
            if (cost < bestCost) {
                bestCost = cost;
                best = shift;
            }
        }
    }
    // Store vectors in RGBA8 so floating-point framebuffer support is unnecessary.
    // On held drawings, several offsets can match the same line. Keep still
    // regions in place unless the chosen vector is clearly more convincing.
    float improvement = smoothstep(0.006, 0.030, stillCost - bestCost);
    best *= improvement * (1.0 - smoothstep(0.045, 0.16, bestCost));
    result = vec4(0.5 + best * 0.25, bestCost, 1.0);
}
`;

const MOTION_FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 result;
uniform sampler2D previousFrame;
uniform sampler2D currentFrame;
uniform sampler2D flowField;
uniform vec2 pixel;
uniform float phase;
uniform float sharpen;
uniform bool protectTexture;

vec4 detail(sampler2D frame, vec2 p) {
    vec4 color = texture(frame, p);
    if (sharpen == 0.0) return color;
    vec2 dx = vec2(pixel.x, 0.0);
    vec2 dy = vec2(0.0, pixel.y);
    vec3 blur = (texture(frame, p + dx).rgb + texture(frame, p - dx).rgb
        + texture(frame, p + dy).rgb + texture(frame, p - dy).rgb) * 0.25;
    return vec4(clamp(color.rgb + clamp(color.rgb - blur, -0.10, 0.10) * sharpen,
        0.0, 1.0), color.a);
}

void main() {
    if (phase <= 0.0) {
        result = detail(previousFrame, uv);
        return;
    }
    if (phase >= 1.0) {
        result = detail(currentFrame, uv);
        return;
    }
    vec3 flow = texture(flowField, vec2(uv.x, 1.0 - uv.y)).rgb;
    vec2 displacement = (flow.rg * 4.0 - 2.0) * pixel * 6.0;
    vec4 a = texture(previousFrame, uv - phase * displacement);
    vec4 b = texture(currentFrame, uv + (1.0 - phase) * displacement);
    float amount = mix(phase, step(0.5, phase), smoothstep(0.10, 0.22, flow.b));
    float unreliable = 0.0;
    if (protectTexture) {
        vec3 mismatch = abs(a.rgb - b.rgb);
        float disagreement = max(max(mismatch.r, mismatch.g), mismatch.b);
        unreliable = max(smoothstep(0.07, 0.22, disagreement),
            smoothstep(0.06, 0.15, flow.b));
        amount = phase;
    }
    result = mix(a, b, amount);
    if (protectTexture) {
        vec4 original = mix(texture(previousFrame, uv), texture(currentFrame, uv), amount);
        result = mix(result, original, unreliable);
    }
    if (sharpen > 0.0) {
        vec2 anchor = phase < 0.5 ? uv - phase * displacement : uv + (1.0 - phase) * displacement;
        vec3 residual = phase < 0.5
            ? detail(previousFrame, anchor).rgb - a.rgb
            : detail(currentFrame, anchor).rgb - b.rgb;
        result.rgb = clamp(result.rgb + residual * (1.0 - unreliable), 0.0, 1.0);
    }
}
`;

function makeProgram(gl, fragment) {
    const program = gl.createProgram();
    try {
        for (const [type, source] of [[gl.VERTEX_SHADER, MOTION_VERTEX], [gl.FRAGMENT_SHADER, fragment]]) {
            const shader = gl.createShader(type);
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            const compiled = gl.getShaderParameter(shader, gl.COMPILE_STATUS);
            if (compiled) gl.attachShader(program, shader);
            const error = compiled ? '' : gl.getShaderInfoLog(shader);
            gl.deleteShader(shader);
            if (!compiled) throw new Error(error || 'WebGL shader failed');
        }
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            throw new Error(gl.getProgramInfoLog(program) || 'WebGL program failed');
        }
        return program;
    } catch (error) {
        gl.deleteProgram(program);
        throw error;
    }
}

function makeGpuTimer(gl) {
    const extension = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    if (!extension) return null;
    const query = gl.createQuery();
    if (!query) return null;
    let pending = false;
    let valid = true;
    let calls = 0;
    let milliseconds = null;
    let expires = 0;
    return {
        begin() {
            if (++calls % 23 !== 0) return false;
            if (gl.getParameter(extension.GPU_DISJOINT_EXT)) {
                milliseconds = null;
                valid = false;
                if (pending && gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) pending = false;
                return false;
            }
            if (pending) {
                if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return false;
                const elapsed = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
                pending = false;
                if (valid && Number.isFinite(elapsed) && elapsed >= 0) {
                    milliseconds = milliseconds == null ? elapsed : milliseconds * 0.8 + elapsed * 0.2;
                    expires = performance.now() + 1500;
                }
            }
            valid = true;
            gl.beginQuery(extension.TIME_ELAPSED_EXT, query);
            return true;
        },
        end() {
            gl.endQuery(extension.TIME_ELAPSED_EXT);
            pending = true;
        },
        read() { return performance.now() <= expires ? milliseconds : null; },
        destroy() { gl.deleteQuery(query); },
    };
}

function makeQueueProbe(gl) {
    let fence;
    let submittedAt;
    let measuredAt = -Infinity;
    let milliseconds = null;
    let frames = 0;

    function clear() {
        if (fence) gl.deleteSync(fence);
        fence = null;
    }

    return {
        sample() {
            const now = performance.now();
            if (fence) {
                const status = gl.clientWaitSync(fence, 0, 0);
                if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) {
                    milliseconds = now - submittedAt;
                    measuredAt = now;
                    clear();
                } else if (status === gl.WAIT_FAILED || now - submittedAt > 250) {
                    clear();
                }
            }
            if (++frames % 37 === 0 && !fence) {
                fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
                if (fence) {
                    submittedAt = performance.now();
                    gl.flush();
                }
            }
        },
        read() { return performance.now() - measuredAt < 1800 ? milliseconds : null; },
        destroy: clear,
    };
}

function makeMotionBackend(canvas, video, onError, optimizeYouTube = false, economical = false,
    neuralWeights = null, compactNeural = false) {
    const gl = canvas.getContext('webgl2', {
        alpha: false, antialias: false, depth: false, stencil: false,
    });
    if (!gl) throw new Error('WebGL2 недоступен.');
    const programs = [];
    const textures = [];
    const framebuffers = [];
    let staging;
    let timer;
    const queue = makeQueueProbe(gl);
    const inFlight = [];

    function destroy() {
        canvas.removeEventListener('webglcontextlost', contextLost);
        inFlight.forEach(({ fence }) => gl.deleteSync(fence));
        programs.forEach(program => gl.deleteProgram(program));
        textures.forEach(texture => gl.deleteTexture(texture));
        framebuffers.forEach(buffer => gl.deleteFramebuffer(buffer));
        timer?.destroy();
        queue.destroy();
        if (staging) staging.width = staging.height = 1;
        gl.getExtension('WEBGL_lose_context')?.loseContext();
    }

    function contextLost(event) {
        event.preventDefault();
        onError(new Error('Контекст WebGL2 потерян.'));
    }

    try {
        const step = economical ? 22 : optimizeYouTube ? 20 : 12;
        const flowWidth = Math.max(12, Math.round(canvas.width / step));
        const flowHeight = Math.max(12, Math.round(canvas.height / step));

        function makeTexture(width, height, format = gl.RGBA8, filter = gl.LINEAR) {
            const texture = gl.createTexture();
            textures.push(texture);
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
            return texture;
        }

        function makeBuffer(texture) {
            const buffer = gl.createFramebuffer();
            framebuffers.push(buffer);
            gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
            if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
                throw new Error('WebGL2 не создал буфер движения.');
            }
            return buffer;
        }
        const resized = video.videoWidth !== canvas.width || video.videoHeight !== canvas.height;
        const frames = Array.from({ length: ANCHOR_SLOTS },
            () => makeTexture(canvas.width, canvas.height));
        let scaled;
        if (resized) {
            staging = document.createElement('canvas');
            staging.width = canvas.width;
            staging.height = canvas.height;
            scaled = staging.getContext('2d', { alpha: false });
            if (!scaled) throw new Error('Буфер масштабирования недоступен.');
        }
        function compile(fragment) {
            const program = makeProgram(gl, fragment);
            programs.push(program);
            return program;
        }

        function configure(fragment, withFlow) {
            const program = compile(fragment);
            gl.useProgram(program);
            gl.uniform1i(gl.getUniformLocation(program, 'previousFrame'), 0);
            gl.uniform1i(gl.getUniformLocation(program, 'currentFrame'), 1);
            gl.uniform2f(gl.getUniformLocation(program, 'pixel'), 1 / canvas.width, 1 / canvas.height);
            if (withFlow) gl.uniform1i(gl.getUniformLocation(program, 'flowField'), 2);
            return program;
        }

        const neural = neuralWeights && makeNeuralGlRenderer(gl, canvas, neuralWeights,
            { makeTexture, makeBuffer, bind, compile }, compactNeural);
        const flow = neural ? null : makeTexture(flowWidth, flowHeight);
        const framebuffer = flow && makeBuffer(flow);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        const estimate = neural ? null : configure(FLOW_FRAGMENT, false);
        const interpolate = neural ? null : configure(MOTION_FRAGMENT, true);
        if (interpolate) {
            gl.uniform1f(gl.getUniformLocation(interpolate, 'sharpen'), optimizeYouTube && !economical ? 0.48 : 0);
        }
        const phaseLocation = interpolate && gl.getUniformLocation(interpolate, 'phase');
        const protectLocation = interpolate && gl.getUniformLocation(interpolate, 'protectTexture');
        if (gl.getError() !== gl.NO_ERROR) throw new Error('WebGL2 не настроил обработку.');
        canvas.addEventListener('webglcontextlost', contextLost);
        timer = makeGpuTimer(gl);

        function bind(unit, texture) {
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(gl.TEXTURE_2D, texture);
        }

        let checkedUpload = false;
        return {
            label: neural ? `ИИ · WebGL2 · модель ${neural.width}×${neural.height}` : 'Движение · WebGL2',
            gpuTimerAvailable: Boolean(timer),
            capture(slot) {
                if (scaled) scaled.drawImage(video, 0, 0, canvas.width, canvas.height);
                bind(0, frames[slot]);
                gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, staging || video);
                if (!checkedUpload) {
                    checkedUpload = true;
                    if (gl.getError() !== gl.NO_ERROR) throw new Error('WebGL2 не загрузил кадр.');
                }
            },
            gpuMilliseconds: () => timer?.read() ?? null,
            queueMilliseconds: () => queue.read(),
            draw(pair, phase, protectTexture) {
                if (neural) {
                    while (inFlight.length) {
                        const { fence, submitted } = inFlight[0];
                        const status = gl.clientWaitSync(fence, 0, 0);
                        if (status === gl.WAIT_FAILED || (status === gl.TIMEOUT_EXPIRED
                            && performance.now() - submitted > 250)) {
                            throw new Error('WebGL2: neural rendering queue stalled');
                        }
                        if (status === gl.TIMEOUT_EXPIRED) break;
                        gl.deleteSync(fence);
                        inFlight.shift();
                    }
                    if (inFlight.length >= 2) return false;
                    const measuring = timer?.begin();
                    try {
                        neural.draw(frames[pair.previous], frames[pair.current], pair, phase);
                    } finally {
                        if (measuring) timer.end();
                    }
                    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
                    if (!fence) throw new Error('WebGL2: unable to track neural rendering');
                    inFlight.push({ fence, submitted: performance.now() });
                    gl.flush();
                    if (timer?.read() == null) queue.sample();
                    return;
                }
                const measuring = timer?.begin();
                try {
                    bind(0, frames[pair.previous]);
                    bind(1, frames[pair.current]);
                    if (phase > 0 && phase < 1 && !pair.prepared) {
                        bind(2, null);
                        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
                        gl.viewport(0, 0, flowWidth, flowHeight);
                        gl.useProgram(estimate);
                        gl.drawArrays(gl.TRIANGLES, 0, 3);
                        pair.prepared = true;
                    }
                    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                    gl.viewport(0, 0, canvas.width, canvas.height);
                    bind(2, flow);
                    gl.useProgram(interpolate);
                    gl.uniform1f(phaseLocation, phase);
                    gl.uniform1i(protectLocation, protectTexture ? 1 : 0);
                    gl.drawArrays(gl.TRIANGLES, 0, 3);
                } finally {
                    if (measuring) timer.end();
                }
                if (timer?.read() == null) queue.sample();
            },
            destroy,
        };
    } catch (error) {
        destroy();
        throw error;
    }
}

function makeBlendBackend(canvas, video) {
    const context = canvas.getContext('2d', { alpha: false });
    const frames = Array.from({ length: ANCHOR_SLOTS }, () => document.createElement('canvas'));
    const copies = frames.map(frame => {
        frame.width = canvas.width;
        frame.height = canvas.height;
        return frame.getContext('2d', { alpha: false });
    });
    if (!context || copies.some(copy => !copy)) throw new Error('Canvas недоступен.');
    return {
        label: 'Смешивание · Canvas',
        capture(slot) {
            copies[slot].drawImage(video, 0, 0, canvas.width, canvas.height);
        },
        draw(pair, phase) {
            context.globalAlpha = 1;
            context.drawImage(frames[phase === 1 ? pair.current : pair.previous], 0, 0);
            if (phase > 0 && phase < 1) {
                context.globalAlpha = phase;
                context.drawImage(frames[pair.current], 0, 0);
            }
        },
        destroy() {
            frames.forEach(frame => { frame.width = frame.height = 1; });
        },
    };
}
