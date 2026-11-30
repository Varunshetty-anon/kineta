import { VERT, SCENE_FRAG, BRIGHT_FRAG, BLUR_FRAG, COMPOSITE_FRAG } from './shaders.js'

function compile(gl, type, src) {
  const s = gl.createShader(type)
  gl.shaderSource(s, src)
  gl.compileShader(s)
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s)
    console.error('[show] shader error\n' + log)
    throw new Error(log)
  }
  return s
}

function program(gl, frag) {
  const p = gl.createProgram()
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VERT))
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, frag))
  gl.bindAttribLocation(p, 0, 'a_pos')
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p))
  const uniforms = {}
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS)
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(p, i)
    const name = info.name.replace(/\[0\]$/, '')
    uniforms[name] = gl.getUniformLocation(p, info.name)
  }
  return { p, u: uniforms }
}

export class ShowRenderer {
  constructor(canvas) {
    this.canvas = canvas
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      powerPreference: 'high-performance',
      desynchronized: false,
      preserveDrawingBuffer: false
    })
    if (!gl) throw new Error('WebGL2 not available')
    this.gl = gl
    this.hdr = !!gl.getExtension('EXT_color_buffer_float')
    gl.getExtension('OES_texture_float_linear')
    this.progScene = program(gl, SCENE_FRAG)
    this.progBright = program(gl, BRIGHT_FRAG)
    this.progBlur = program(gl, BLUR_FRAG)
    this.progComp = program(gl, COMPOSITE_FRAG)
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)
    const vbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    this.vao = vao
    this.scale = 0.8 // measured: the 3050 Ti holds ~130 fps at 0.5 and 0.8 alike (CPU-bound), so start sharp
    this.fbos = null
    this.coverTex = this.makeTexture(2, 2, new Uint8Array([40, 40, 50, 255, 60, 50, 70, 255, 30, 30, 40, 255, 50, 40, 60, 255]))
    this.ping = 0
    this.frameTimes = []
    this.lastAdapt = 0
  }

  makeTexture(w, h, data = null, float = false) {
    const gl = this.gl
    const t = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, t)
    if (float && this.hdr) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null)
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return t
  }

  makeTarget(w, h) {
    const gl = this.gl
    const tex = this.makeTexture(w, h, null, true)
    const fb = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    return { tex, fb, w, h }
  }

  freeTargets() {
    if (!this.fbos) return
    const gl = this.gl
    for (const t of Object.values(this.fbos)) {
      gl.deleteTexture(t.tex)
      gl.deleteFramebuffer(t.fb)
    }
    this.fbos = null
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const W = Math.max(2, Math.floor(this.canvas.clientWidth * dpr))
    const H = Math.max(2, Math.floor(this.canvas.clientHeight * dpr))
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W
      this.canvas.height = H
    }
    // Retina (Mac) panels: CSS pixels are half the real ones, so render a bit denser there (adaptive scale still guards fps)
    const dens = (window.devicePixelRatio || 1) >= 2 ? 1.35 : 1
    const sw = Math.max(64, Math.floor(this.canvas.clientWidth * this.scale * dens))
    const sh = Math.max(36, Math.floor(this.canvas.clientHeight * this.scale * dens))
    if (this.fbos && this.fbos.a.w === sw && this.fbos.a.h === sh) return
    this.freeTargets()
    const bw = Math.max(16, sw >> 1)
    const bh = Math.max(16, sh >> 1)
    this.fbos = {
      a: this.makeTarget(sw, sh),
      b: this.makeTarget(sw, sh),
      b1: this.makeTarget(bw, bh),
      b2: this.makeTarget(bw, bh)
    }
  }

  setCover(img, palette = null) {
    const gl = this.gl
    const S = 512
    const cv = document.createElement('canvas')
    cv.width = S
    cv.height = S
    const g = cv.getContext('2d')
    if (img) g.drawImage(img, 0, 0, S, S)
    else {
      // procedural mesh-gradient "cover" from the palette so the flow always has depth
      const col = (c, a = 1) => `rgba(${c.map((v) => Math.round(v * 255)).join(',')},${a})`
      const P = palette || { c0: [0.35, 0.3, 0.75], c1: [0.2, 0.55, 0.7], c2: [0.7, 0.3, 0.55], bg: [0.05, 0.05, 0.08] }
      g.fillStyle = col(P.bg)
      g.fillRect(0, 0, S, S)
      const blobs = [
        [0.25, 0.3, 0.55, P.c0],
        [0.75, 0.25, 0.45, P.c1],
        [0.6, 0.75, 0.6, P.c2],
        [0.15, 0.8, 0.35, P.c1],
        [0.5, 0.5, 0.3, P.c3 || P.c0]
      ]
      for (const [x, y, r, c] of blobs) {
        const grd = g.createRadialGradient(x * S, y * S, 0, x * S, y * S, r * S)
        grd.addColorStop(0, col(c, 0.9))
        grd.addColorStop(1, col(c, 0))
        g.fillStyle = grd
        g.fillRect(0, 0, S, S)
      }
    }
    const t = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT)
    if (this.coverTex) gl.deleteTexture(this.coverTex)
    this.coverTex = t
  }

  // adaptive resolution from real frame intervals (works on 60/120/144 Hz panels)
  adapt(dtMs) {
    if (!(dtMs > 0) || dtMs > 250) return
    this.frameTimes.push(dtMs)
    if (this.frameTimes.length > 90) this.frameTimes.shift()
    this.period = Math.min(this.period || 1000, dtMs)
    const now = performance.now()
    if (now - this.lastAdapt < 1500 || this.frameTimes.length < 60) return
    const sorted = [...this.frameTimes].sort((a, b) => a - b)
    const p80 = sorted[Math.floor(sorted.length * 0.8)]
    // hold the PANEL rate (6.9 ms on 144 Hz): the old 18 ms floor let it sit at 60-100 fps on a 144 Hz screen,
    // which reads as "sluggish" even though nothing stutters
    const budget = Math.max(this.period * 1.3, 7.2)
    let s = this.scale
    // only trade resolution for speed when it actually helps: if the last drop did not make frames faster the
    // bottleneck is the CPU (DOM / audio), so restore the sharper scale and hold it for a while
    if (this._probe) {
      if (p80 > this._probe.p80 * 0.92) {
        s = this._probe.scale
        this.floor = s
        this.floorUntil = now + 30000
      }
      this._probe = null
    }
    const floor = now < (this.floorUntil || 0) ? this.floor : 0.5
    if (p80 > budget && s - 0.06 >= floor && s === this.scale) {
      this._probe = { scale: s, p80 }
      s = Math.max(0.5, s - 0.06)
    } else if (p80 < this.period * 1.08 && s < 0.85) s = Math.min(0.85, s + 0.04)
    if (s !== this.scale) {
      this.scale = s
      this.lastAdapt = now
      this.frameTimes = []
      this.resize()
    }
  }

  draw(U) {
    const gl = this.gl
    this.resize()
    const { a, b, b1, b2 } = this.fbos
    const src = this.ping ? b : a
    const dst = this.ping ? a : b
    this.ping ^= 1

    // ---- scene
    let P = this.progScene
    gl.useProgram(P.p)
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb)
    gl.viewport(0, 0, dst.w, dst.h)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.coverTex)
    gl.uniform1i(P.u.u_cover, 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, src.tex)
    gl.uniform1i(P.u.u_prev, 1)
    gl.uniform2f(P.u.u_res, dst.w, dst.h)
    for (const [k, v] of Object.entries(U)) {
      const loc = P.u['u_' + k]
      if (loc == null) continue
      if (typeof v === 'number') gl.uniform1f(loc, v)
      else if (v.length === 3) gl.uniform3fv(loc, v)
      else if (v.length === 2) gl.uniform2fv(loc, v)
      else if (v.length === 8) gl.uniform1fv(loc, v)
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

    // ---- bloom (bright pass + separable blur x2)
    P = this.progBright
    gl.useProgram(P.p)
    gl.bindFramebuffer(gl.FRAMEBUFFER, b1.fb)
    gl.viewport(0, 0, b1.w, b1.h)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, dst.tex)
    gl.uniform1i(P.u.u_src, 0)
    gl.uniform2f(P.u.u_texel, 1 / dst.w, 1 / dst.h)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    P = this.progBlur
    gl.useProgram(P.p)
    gl.uniform1i(P.u.u_src, 0)
    for (let i = 0; i < 2; i++) {
      const r = 1 + i * 1.5
      gl.bindFramebuffer(gl.FRAMEBUFFER, b2.fb)
      gl.bindTexture(gl.TEXTURE_2D, b1.tex)
      gl.uniform2f(P.u.u_dir, r / b1.w, 0)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      gl.bindFramebuffer(gl.FRAMEBUFFER, b1.fb)
      gl.bindTexture(gl.TEXTURE_2D, b2.tex)
      gl.uniform2f(P.u.u_dir, 0, r / b1.h)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    }

    // ---- composite to screen
    P = this.progComp
    gl.useProgram(P.p)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, dst.tex)
    gl.uniform1i(P.u.u_scene, 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, b1.tex)
    gl.uniform1i(P.u.u_bloom, 1)
    gl.uniform2f(P.u.u_res, this.canvas.width, this.canvas.height)
    for (const k of ['time', 'zoom', 'chroma', 'grain', 'bloomAmt', 'slice', 'invert', 'master', 'exposure', 'letterbox', 'impact', 'halftone', 'scan', 'centerDim', 'djFilter', 'djRoll']) {
      if (P.u['u_' + k] != null) gl.uniform1f(P.u['u_' + k], U[k] ?? 0)
    }
    gl.uniform2fv(P.u.u_shake, U.shake || [0, 0])
    if (P.u.u_shotOff != null) gl.uniform2fv(P.u.u_shotOff, U.shotOff || [0, 0])
    if (P.u.u_shot != null) gl.uniform1f(P.u.u_shot, U.shot || 0)
    if (P.u.u_toneAmt != null) gl.uniform1f(P.u.u_toneAmt, U.toneAmt || 0)
    if (P.u.u_toneLo != null) gl.uniform3fv(P.u.u_toneLo, U.toneLo || [0.5, 0.5, 0.5])
    if (P.u.u_toneHi != null) gl.uniform3fv(P.u.u_toneHi, U.toneHi || [0.5, 0.5, 0.5])
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  destroy() {
    this.freeTargets()
  }
}
