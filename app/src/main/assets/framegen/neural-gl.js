// RT-v7s on WebGL2. Four feature channels share each RGBA texel, with groups
// stacked vertically. Keep inference at low resolution and warp the full
// presentation textures so the model grid does not dictate picture sharpness.
const NEURAL_GL_HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

const NEURAL_GL_PREP = NEURAL_GL_HEADER + `
uniform sampler2D previousFrame;
uniform sampler2D currentFrame;
uniform vec2 size;
out vec4 result;
void main() {
    vec2 pixel = gl_FragCoord.xy;
    bool first = pixel.y < size.y;
    pixel.y = mod(pixel.y, size.y);
    vec2 uv = pixel / size;
    vec3 a = texture(previousFrame, uv).bgr;
    vec3 b = texture(currentFrame, uv).bgr;
    result = first ? vec4(a, b.x) : vec4(b.yz, 0.0, 0.0);
}
`;

const NEURAL_GL_CONV = NEURAL_GL_HEADER + `
uniform sampler2D features;
uniform sampler2D weights;
uniform sampler2D params;
uniform sampler2D residual;
uniform sampler2D film;
uniform ivec2 inputSize;
uniform int outputHeight, inputGroups, stride;
uniform bool addResidual, applyFilm;
out vec4 result;
void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    int group = p.y / outputHeight;
    p.y %= outputHeight;
    int channel = group * 4;
    ivec2 center = p * stride;
    vec4 sum = texelFetch(params, ivec2(group, 0), 0);
    for (int y = 0; y < 3; ++y) {
        for (int x = 0; x < 3; ++x) {
            ivec2 q = center + ivec2(x - 1, y - 1);
            if (any(lessThan(q, ivec2(0))) || any(greaterThanEqual(q, inputSize))) continue;
            int base = (y * 3 + x) * inputGroups;
            for (int i = 0; i < inputGroups; ++i) {
                vec4 v = texelFetch(features, q + ivec2(0, i * inputSize.y), 0);
                if (applyFilm) {
                    v = v * (1.0 + texelFetch(film, ivec2(i, 0), 0))
                        + texelFetch(film, ivec2(i, 1), 0);
                }
                int col = base + i;
                sum += vec4(dot(v, texelFetch(weights, ivec2(col, channel), 0)),
                    dot(v, texelFetch(weights, ivec2(col, channel + 1), 0)),
                    dot(v, texelFetch(weights, ivec2(col, channel + 2), 0)),
                    dot(v, texelFetch(weights, ivec2(col, channel + 3), 0)));
            }
        }
    }
    result = max(sum, 0.0) + min(sum, 0.0) * texelFetch(params, ivec2(group, 1), 0);
    if (addResidual) result += texelFetch(residual, ivec2(gl_FragCoord.xy), 0);
}
`;

const NEURAL_GL_DECONV = NEURAL_GL_HEADER + `
uniform sampler2D features;
uniform sampler2D weights;
uniform sampler2D params;
uniform ivec2 inputSize;
uniform int inputGroups;
layout(location=0) out vec4 flow;
layout(location=1) out vec4 mask;
void main() {
    ivec2 p = ivec2(gl_FragCoord.xy) + 1;
    ivec2 parity = p & 1;
    vec4 sum = texelFetch(params, ivec2(0, 0), 0);
    float logit = texelFetch(params, ivec2(1, 0), 0).x;
    for (int y = parity.y; y < 4; y += 2) {
        for (int x = parity.x; x < 4; x += 2) {
            ivec2 q = p - ivec2(x, y);
            if (any(lessThan(q, ivec2(0))) || any(greaterThanEqual(q / 2, inputSize))) continue;
            q /= 2;
            int base = (y * 4 + x) * inputGroups;
            for (int i = 0; i < inputGroups; ++i) {
                vec4 v = texelFetch(features, q + ivec2(0, i * inputSize.y), 0);
                int col = base + i;
                sum += vec4(dot(v, texelFetch(weights, ivec2(col, 0), 0)),
                    dot(v, texelFetch(weights, ivec2(col, 1), 0)),
                    dot(v, texelFetch(weights, ivec2(col, 2), 0)),
                    dot(v, texelFetch(weights, ivec2(col, 3), 0)));
                logit += dot(v, texelFetch(weights, ivec2(col, 4), 0));
            }
        }
    }
    flow = sum;
    mask = vec4(logit, 0.0, 0.0, 0.0);
}
`;

const NEURAL_GL_WARP = `
uniform sampler2D previousFrame;
uniform sampler2D currentFrame;
uniform sampler2D flowField;
uniform sampler2D maskField;
uniform vec2 modelSize;
float sigmoid(float value) { return 1.0 / (1.0 + exp(-value)); }
vec4 sampleFlow(vec2 uv) { return texture(flowField, uv) * 8.0; }
`;

const NEURAL_GL_REFINE = NEURAL_GL_HEADER + NEURAL_GL_WARP + `
out vec4 result;
void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    int group = p.y / (int(modelSize.y) / 4);
    p.y %= int(modelSize.y) / 4;
    vec3 a = vec3(0.0), b = vec3(0.0);
    vec4 flow = vec4(0.0);
    float mask = 0.0;
    for (int y = 1; y <= 2; ++y) {
        for (int x = 1; x <= 2; ++x) {
            vec2 uv = (vec2(p * 4 + ivec2(x, y)) + 0.5) / modelSize;
            vec4 f = sampleFlow(uv);
            if (group == 0) a += texture(previousFrame, uv + f.xy / modelSize).bgr;
            if (group < 2) b += texture(currentFrame, uv + f.zw / modelSize).bgr;
            if (group == 1) mask += sigmoid(texture(maskField, uv).x);
            flow += f;
        }
    }
    flow *= 0.25 * (0.25 / 20.0);
    if (group == 0) result = vec4(a, b.x) * 0.25;
    else if (group == 1) result = vec4(b.yz * 0.25, mask * 0.25, flow.x);
    else result = vec4(flow.yzw, 0.0);
}
`;

const NEURAL_GL_PRESENT = NEURAL_GL_HEADER + NEURAL_GL_WARP + `
uniform sampler2D repair;
uniform float phase;
in vec2 uv;
out vec4 result;
float colorDelta(vec2 point) {
    vec3 d = abs(texture(previousFrame, point).rgb - texture(currentFrame, point).rgb);
    return max(d.r, max(d.g, d.b));
}
void main() {
    if (phase <= 0.0 || phase >= 1.0) {
        result = phase <= 0.0 ? texture(previousFrame, uv) : texture(currentFrame, uv);
        return;
    }
    vec3 a = texture(previousFrame, uv).rgb;
    vec3 b = texture(currentFrame, uv).rgb;
    vec3 original = mix(a, b, phase);
    vec2 pixel = 1.0 / vec2(textureSize(previousFrame, 0));
    vec3 d = abs(a - b);
    float change = (max(d.r, max(d.g, d.b))
        + colorDelta(uv + vec2(pixel.x, 0.0)) + colorDelta(uv - vec2(pixel.x, 0.0))
        + colorDelta(uv + vec2(0.0, pixel.y)) + colorDelta(uv - vec2(0.0, pixel.y))) / 5.0;
    float moving = smoothstep(0.035, 0.09, change);
    if (moving <= 0.0) {
        result = vec4(original, 1.0);
        return;
    }
    vec4 flow = sampleFlow(uv);
    vec3 warpedA = texture(previousFrame, uv + flow.xy / modelSize).rgb;
    vec3 warpedB = texture(currentFrame, uv + flow.zw / modelSize).rgb;
    float mask = sigmoid(texture(maskField, uv).x);
    vec3 rgb = clamp(mix(warpedB, warpedA, mask) + texture(repair, uv).bgr, 0.0, 1.0);
    result = vec4(mix(original, rgb, moving), 1.0);
}
`;

function makeNeuralGlRenderer(gl, canvas, weights, gpu, compact) {
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) {
        throw new Error('WebGL2: floating-point render targets unavailable');
    }
    const [bin, manifest] = weights;
    const data = new Float32Array(bin);
    const weight = name => new Float32Array(bin, manifest[name].offset * 4,
        manifest[name].shape.reduce((count, size) => count * size, 1));
    const scale = Math.min((compact ? 96 : 144) / Math.max(canvas.width, canvas.height),
        (compact ? 64 : 80) / Math.min(canvas.width, canvas.height), 1);
    const fit = size => Math.max(16, Math.floor(size * scale / 16 + 1e-5) * 16);
    const w = fit(canvas.width), h = fit(canvas.height);
    const groups = channels => Math.ceil(channels / 4);
    const { makeTexture, makeBuffer, bind, compile } = gpu;

    function program(code, samplers, ...uniforms) {
        const shader = compile(code);
        gl.useProgram(shader);
        samplers.forEach((name, unit) => gl.uniform1i(gl.getUniformLocation(shader, name), unit));
        return { shader, ...Object.fromEntries(uniforms.map(name => [name, gl.getUniformLocation(shader, name)])) };
    }
    const prep = program(NEURAL_GL_PREP, ['previousFrame', 'currentFrame'], 'size');
    const conv = program(NEURAL_GL_CONV, ['features', 'weights', 'params', 'residual', 'film'],
        'inputSize', 'outputHeight', 'inputGroups', 'stride', 'addResidual', 'applyFilm');
    const deconv = program(NEURAL_GL_DECONV, ['features', 'weights', 'params'], 'inputSize', 'inputGroups');
    const refine = program(NEURAL_GL_REFINE, ['previousFrame', 'currentFrame', 'flowField', 'maskField'], 'modelSize');
    const present = program(NEURAL_GL_PRESENT, ['previousFrame', 'currentFrame', 'flowField', 'maskField', 'repair'],
        'modelSize', 'phase');

    function atlas(width, height, channels, filter = gl.NEAREST) {
        const texture = makeTexture(width, height * groups(channels), gl.RGBA16F, filter);
        return { texture, framebuffer: makeBuffer(texture), width, height, channels };
    }
    function values(width, height, samples) {
        const texture = makeTexture(width, height, gl.RGBA32F, gl.NEAREST);
        if (samples) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.FLOAT, samples);
        return texture;
    }
    function layer(name, biasName, alphaName, transpose = false) {
        const entry = manifest[name];
        const [inputs, outputs] = transpose ? entry.shape : [entry.shape[1], entry.shape[0]];
        const taps = entry.shape[2] * entry.shape[3];
        const columns = taps * groups(inputs);
        const paddedOutputs = groups(outputs) * 4;
        const packed = new Float32Array(columns * paddedOutputs * 4);
        for (let o = 0; o < outputs; ++o) {
            for (let i = 0; i < inputs; ++i) {
                const src = entry.offset + taps * (transpose ? i * outputs + o : o * inputs + i);
                for (let k = 0; k < taps; ++k) {
                    packed[(o * columns + k * groups(inputs) + (i >> 2)) * 4 + (i & 3)] = data[src + k];
                }
            }
        }
        const parameters = new Float32Array(paddedOutputs * 2);
        parameters.set(weight(biasName));
        if (alphaName) parameters.set(weight(alphaName), paddedOutputs);
        else parameters.fill(1, paddedOutputs);
        return { weights: values(columns, paddedOutputs, packed),
            params: values(groups(outputs), 2, parameters) };
    }
    const block = 'block0.';
    const buildTrunkLayer = name => layer(block + name + '.0.weight', block + name + '.0.bias',
        block + name + '.1.weight');
    const first = buildTrunkLayer('conv0.0');
    const second = buildTrunkLayer('conv0.1');
    const blocks = Array.from({ length: 8 }, (_, i) => buildTrunkLayer('convblock.' + i));
    const last = layer(block + 'lastconv.weight', block + 'lastconv.bias', null, true);
    const repairLayers = Array.from({ length: 4 }, (_, i) =>
        layer(`refine.c${i}.weight`, `refine.c${i}.bias`, i === 3 ? null : `refine.a${i}.weight`));
    const c1 = manifest[block + 'conv0.0.0.weight'].shape[0];
    const c2 = manifest[block + 'conv0.1.0.weight'].shape[0];
    const a = atlas(w / 4, h / 4, 6);
    const b = atlas(w / 8, h / 8, c1);
    const base = atlas(w / 16, h / 16, c2);
    const trunk = [atlas(w / 16, h / 16, c2), atlas(w / 16, h / 16, c2)];
    const tail = atlas(w / 16, h / 16, c2);
    const flow = atlas(w / 8, h / 8, 4, gl.LINEAR);
    const mask = makeTexture(w / 8, h / 8, gl.RGBA16F, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, flow.framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, mask, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error('WebGL2: incomplete neural flow buffers');
    }
    const refineInput = atlas(w / 4, h / 4, 11);
    const refineBuffer = [atlas(w / 4, h / 4, 16), atlas(w / 4, h / 4, 16)];
    const repair = atlas(w / 4, h / 4, 3, gl.LINEAR);
    const filmTexture = values(groups(c2), 2);
    const filmHidden = new Float32Array(weight('film.0.bias').length);
    const filmOut = new Float32Array(c2 * 2);
    const filmW0 = weight('film.0.weight'), filmB0 = weight('film.0.bias');
    const filmW2 = weight('film.2.weight'), filmB2 = weight('film.2.bias');
    let prepared;
    let checkedDraw = false;

    function pass(program, dst) {
        gl.useProgram(program.shader);
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst?.framebuffer ?? null);
        gl.viewport(0, 0, dst?.width ?? canvas.width,
            dst ? dst.height * groups(dst.channels) : canvas.height);
    }
    function convolution(input, parameters, output, stride = 1, residual = null, applyFilm = false) {
        pass(conv, output);
        bind(0, input.texture);
        bind(1, parameters.weights);
        bind(2, parameters.params);
        bind(3, (residual || input).texture);
        bind(4, filmTexture);
        gl.uniform2i(conv.inputSize, input.width, input.height);
        gl.uniform1i(conv.outputHeight, output.height);
        gl.uniform1i(conv.inputGroups, groups(input.channels));
        gl.uniform1i(conv.stride, stride);
        gl.uniform1i(conv.applyFilm, applyFilm ? 1 : 0);
        gl.uniform1i(conv.addResidual, residual ? 1 : 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    function prepare(previous, current) {
        pass(prep, a);
        bind(0, previous);
        bind(1, current);
        gl.uniform2f(prep.size, a.width, a.height);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        convolution(a, first, b, 2);
        convolution(b, second, base, 2);
        for (let i = 0; i < 6; ++i) convolution(i ? trunk[(i - 1) % 2] : base, blocks[i], trunk[i % 2]);
    }
    function synthesize(previous, current, phase) {
        for (let i = 0; i < filmHidden.length; ++i) filmHidden[i] = Math.max(0, filmW0[i] * phase + filmB0[i]);
        for (let c = 0; c < filmOut.length; ++c) {
            let value = filmB2[c];
            for (let i = 0; i < filmHidden.length; ++i) value += filmW2[c * filmHidden.length + i] * filmHidden[i];
            filmOut[c] = value;
        }
        bind(4, filmTexture);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, groups(c2), 2, gl.RGBA, gl.FLOAT, filmOut);
        convolution(trunk[1], blocks[6], tail, 1, null, true);
        convolution(tail, blocks[7], trunk[0], 1, base);
        pass(deconv, flow);
        bind(0, trunk[0].texture);
        bind(1, last.weights);
        bind(2, last.params);
        gl.uniform2i(deconv.inputSize, base.width, base.height);
        gl.uniform1i(deconv.inputGroups, groups(c2));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        pass(refine, refineInput);
        bind(0, previous);
        bind(1, current);
        bind(2, flow.texture);
        bind(3, mask);
        gl.uniform2f(refine.modelSize, w, h);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        for (let i = 0; i < 4; ++i) {
            convolution(i ? refineBuffer[(i - 1) % 2] : refineInput, repairLayers[i],
                i === 3 ? repair : refineBuffer[i % 2]);
        }
    }
    return {
        width: w, height: h,
        draw(previous, current, pair, phase) {
            const synthetic = phase > 0 && phase < 1;
            if (synthetic) {
                if (pair !== prepared) {
                    prepare(previous, current);
                    prepared = pair;
                }
                synthesize(previous, current, phase);
            }
            pass(present);
            bind(0, previous);
            bind(1, current);
            bind(2, flow.texture);
            bind(3, mask);
            bind(4, repair.texture);
            gl.uniform2f(present.modelSize, w, h);
            gl.uniform1f(present.phase, phase);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            if (synthetic && !checkedDraw) {
                const error = gl.getError();
                if (error !== gl.NO_ERROR) throw new Error('WebGL2 neural draw: 0x' + error.toString(16));
                checkedDraw = true;
            }
        },
    };
}
