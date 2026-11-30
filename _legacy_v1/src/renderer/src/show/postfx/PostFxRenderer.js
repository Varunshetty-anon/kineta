/**
 * PostFxRenderer — WebGL2 Cinema Edit & Halation Post-Processing Pipeline
 *
 * Implements:
 * - S-curve Velocity Zoom Punch
 * - 6-tap Radial Speed-Ramp Blur
 * - Radial Chromatic Dispersion
 * - Horizontal Slice RGB Glitch
 * - Camera Shake
 * - Multi-tap Cinema Halation Bloom
 * - Warm Anamorphic Light Leak & Beat Exposure Pop
 * - Dynamic Corner Vignette & 35mm Film Grain
 */

const VERT_SRC = `#version 300 es
in vec2 a_position;
out vec2 v_uv;
void main() {
    v_uv = a_position * 0.5 + 0.5;
    gl_Position = vec4(a_position, 0.0, 1.0);
}
`

const FRAG_SRC = `#version 300 es
precision highp float;

uniform sampler2D u_scene;
uniform float u_time;
uniform vec2 u_resolution;
uniform float u_zoomPunch;
uniform float u_chromaAmount;
uniform vec2 u_shake;
uniform float u_bloomAmount;
uniform float u_glitchAmount;
uniform float u_speedBlur;
uniform float u_lightLeak;
uniform float u_invertFlash;
uniform float u_halftoneAmount;
uniform float u_impactFrame;
uniform float u_grainAmount;

in vec2 v_uv;
out vec4 fragColor;

float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

vec3 fastBlur(sampler2D tex, vec2 uv, vec2 dir) {
    vec3 color = vec3(0.0);
    vec2 off1 = vec2(1.3846153846) * dir;
    vec2 off2 = vec2(3.2307692308) * dir;
    color += texture(tex, clamp(uv, 0.001, 0.999)).rgb * 0.2270270270;
    color += texture(tex, clamp(uv + off1, 0.001, 0.999)).rgb * 0.3162162162;
    color += texture(tex, clamp(uv - off1, 0.001, 0.999)).rgb * 0.3162162162;
    color += texture(tex, clamp(uv + off2, 0.001, 0.999)).rgb * 0.0702702703;
    color += texture(tex, clamp(uv - off2, 0.001, 0.999)).rgb * 0.0702702703;
    return color;
}

void main() {
    // 1. S-curve Zoom Punch + Camera Shake
    float zoom = 1.0 + clamp(u_zoomPunch, 0.0, 0.18);
    vec2 uv = (v_uv - 0.5) / zoom + 0.5 + u_shake;

    // 2. Horizontal RGB Slice Glitch
    if (u_glitchAmount > 0.01) {
        float sliceY = floor(uv.y * 26.0);
        float randSlice = hash(vec2(sliceY, floor(u_time * 36.0)));
        if (randSlice > (1.0 - u_glitchAmount * 0.48)) {
            uv.x += (randSlice - 0.5) * 0.11 * u_glitchAmount;
        }
    }

    vec2 clampedUv = clamp(uv, 0.001, 0.999);

    // 3. Radial Chromatic Dispersion + Glitch Split
    vec2 fromCenter = clampedUv - 0.5;
    vec2 chromaOffset = fromCenter * (u_chromaAmount * 0.009) + vec2(u_glitchAmount * 0.016, 0.0);
    float r = texture(u_scene, clamp(clampedUv + chromaOffset, 0.001, 0.999)).r;
    float g = texture(u_scene, clampedUv).g;
    float b = texture(u_scene, clamp(clampedUv - chromaOffset, 0.001, 0.999)).b;
    vec3 color = vec3(r, g, b);

    // 4. 6-tap Speed-Ramp Radial Zoom Blur
    if (u_speedBlur > 0.01) {
        vec3 accum = color;
        for (int s = 1; s <= 5; s++) {
            float factor = 1.0 - float(s) * 0.016 * u_speedBlur;
            vec2 suv = clamp((clampedUv - 0.5) * factor + 0.5, 0.001, 0.999);
            accum += texture(u_scene, suv).rgb;
        }
        color = mix(color, accum / 6.0, clamp(u_speedBlur * 0.78, 0.0, 0.85));
    }

    // 5. Cinema Halation Bloom
    float brightness = dot(color, vec3(0.2126, 0.7152, 0.0722));
    if (brightness > 0.34 && u_bloomAmount > 0.0) {
        vec2 px = 1.0 / max(u_resolution, vec2(1.0));
        vec3 blurX = fastBlur(u_scene, clampedUv, vec2(px.x * 3.8, 0.0));
        vec3 blurY = fastBlur(u_scene, clampedUv, vec2(0.0, px.y * 3.8));
        color += (blurX + blurY) * u_bloomAmount * 0.45;
    }

    // 6. Warm Anamorphic Light Leak Flash
    if (u_lightLeak > 0.01) {
        float diag = smoothstep(0.18, 1.0, 1.0 - abs((clampedUv.x * 0.8 + clampedUv.y * 0.5) - 0.35));
        float streak = exp(-abs(clampedUv.y - 0.5) * 16.0);
        vec3 warmLeak = mix(vec3(1.0, 0.38, 0.14), vec3(1.0, 0.88, 0.6), clampedUv.x);
        color += warmLeak * (diag * 0.55 + streak * 0.35) * u_lightLeak * 0.65;
    }

    // 7. Brief Impact Invert Flash & Shonen B&W Ink Impact Frame
    if (u_invertFlash > 0.01) {
        color = mix(color, vec3(1.0) - color, clamp(u_invertFlash, 0.0, 0.85));
    }

    if (u_impactFrame > 0.01) {
        float lum = dot(color, vec3(0.299, 0.587, 0.114));
        vec3 ink = vec3(step(0.38, lum));
        color = mix(color, ink, clamp(u_impactFrame, 0.0, 0.92));
    }

    // 8. Gawx / Risograph Graphic Halftone Shading
    if (u_halftoneAmount > 0.01) {
        vec2 cell = fract(gl_FragCoord.xy / 7.0) - 0.5;
        float dotDist = length(cell);
        float lum = dot(color, vec3(0.299, 0.587, 0.114));
        float dotMask = smoothstep(0.18, 0.45, lum) * (1.0 - smoothstep(0.22, 0.36, dotDist));
        color = mix(color, color * 1.18 + vec3(0.06), dotMask * clamp(u_halftoneAmount, 0.0, 0.65));
    }

    // 9. Subtle Cinema Vignette + Micro Film Grain
    float vig = 1.0 - dot(fromCenter, fromCenter) * 0.42;
    color *= vig;
    float scanline = sin(clampedUv.y * u_resolution.y * 3.14159) * 0.018;
    color -= scanline;
    float grain = (hash(gl_FragCoord.xy + vec2(fract(u_time * 91.7) * 500.0)) - 0.5) * 2.0;
    color += grain * u_grainAmount * 0.42;

    fragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`

export class PostFxRenderer {
  constructor(gl) {
    this._gl = gl
    this._program = null
    this._vao = null
    this._fbo = null
    this._texture = null
    this._uniformLocations = {}
    this._initialized = false
    this._width = gl.canvas.width || 1280
    this._height = gl.canvas.height || 720
  }

  init() {
    const gl = this._gl

    const vertShader = this._compileShader(gl.VERTEX_SHADER, VERT_SRC)
    const fragShader = this._compileShader(gl.FRAGMENT_SHADER, FRAG_SRC)
    if (!vertShader || !fragShader) return false

    this._program = gl.createProgram()
    gl.attachShader(this._program, vertShader)
    gl.attachShader(this._program, fragShader)
    gl.linkProgram(this._program)

    if (!gl.getProgramParameter(this._program, gl.LINK_STATUS)) {
      console.error('[PostFxRenderer] Program link error:', gl.getProgramInfoLog(this._program))
      return false
    }

    gl.deleteShader(vertShader)
    gl.deleteShader(fragShader)

    const quadVerts = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1])

    this._vao = gl.createVertexArray()
    gl.bindVertexArray(this._vao)

    const vbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
    gl.bufferData(gl.ARRAY_BUFFER, quadVerts, gl.STATIC_DRAW)

    const posLoc = gl.getAttribLocation(this._program, 'a_position')
    gl.enableVertexAttribArray(posLoc)
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0)
    gl.bindVertexArray(null)

    gl.useProgram(this._program)
    const uniforms = [
      'u_scene',
      'u_time',
      'u_resolution',
      'u_zoomPunch',
      'u_chromaAmount',
      'u_shake',
      'u_bloomAmount',
      'u_glitchAmount',
      'u_speedBlur',
      'u_lightLeak',
      'u_invertFlash',
      'u_halftoneAmount',
      'u_impactFrame',
      'u_grainAmount'
    ]
    for (const name of uniforms) {
      this._uniformLocations[name] = gl.getUniformLocation(this._program, name)
    }

    this._setupFbo()
    this._initialized = true
    return true
  }

  _setupFbo() {
    const gl = this._gl
    this._width = Math.max(1, gl.canvas.width)
    this._height = Math.max(1, gl.canvas.height)

    if (this._texture) gl.deleteTexture(this._texture)
    if (this._fbo) gl.deleteFramebuffer(this._fbo)

    this._texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this._texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, this._width, this._height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)

    this._fbo = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, this._fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this._texture, 0)

    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER)
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      console.error('[PostFxRenderer] Framebuffer is incomplete:', status)
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  resize(width, height) {
    if (width <= 0 || height <= 0) return
    const scale = Math.min(window.devicePixelRatio || 1, 1.25)
    const rw = Math.max(1, Math.round(width * scale))
    const rh = Math.max(1, Math.round(height * scale))
    if (this._width !== rw || this._height !== rh) {
      this._gl.canvas.width = rw
      this._gl.canvas.height = rh
      this._setupFbo()
    }
  }

  bind() {
    if (!this._initialized) return
    const gl = this._gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, this._fbo)
    gl.viewport(0, 0, this._width, this._height)
    gl.clearColor(0, 0, 0, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
  }

  unbind() {
    if (!this._initialized) return
    const gl = this._gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height)
  }

  render(state, time) {
    if (!this._initialized) return
    const gl = this._gl
    const loc = this._uniformLocations

    gl.useProgram(this._program)

    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this._texture)
    gl.uniform1i(loc.u_scene, 0)

    gl.uniform1f(loc.u_time, time)
    gl.uniform2f(loc.u_resolution, this._width, this._height)

    const fx = state.postFx
    gl.uniform1f(loc.u_zoomPunch, fx.zoomPunch || 0)
    gl.uniform1f(loc.u_chromaAmount, fx.chromaAmount || 0)
    gl.uniform2f(loc.u_shake, fx.shakeX || 0, fx.shakeY || 0)
    gl.uniform1f(loc.u_glitchAmount, fx.glitchAmount || 0)
    gl.uniform1f(loc.u_speedBlur, fx.speedBlur || 0)
    gl.uniform1f(loc.u_lightLeak, fx.lightLeak || 0)
    gl.uniform1f(loc.u_invertFlash, fx.invertFlash || 0)
    gl.uniform1f(loc.u_halftoneAmount, fx.halftoneAmount || 0)
    gl.uniform1f(loc.u_impactFrame, fx.impactFrame || 0)
    gl.uniform1f(loc.u_grainAmount, fx.grainAmount ?? 0.045)

    const dynamicBloom = state.kickEnv > 0.65 || state.beatPulse > 0.7 ? 0.92 : 0.46
    gl.uniform1f(loc.u_bloomAmount, dynamicBloom)

    gl.bindVertexArray(this._vao)
    gl.drawArrays(gl.TRIANGLES, 0, 6)
    gl.bindVertexArray(null)
  }

  _compileShader(type, source) {
    const gl = this._gl
    const shader = gl.createShader(type)
    gl.shaderSource(shader, source)
    gl.compileShader(shader)

    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error('[PostFxRenderer] shader compile error:', gl.getShaderInfoLog(shader))
      gl.deleteShader(shader)
      return null
    }
    return shader
  }
}
