// MONK resonance + SORCERER melt: a WebGL layer that redraws the (mirrored, cover-cropped) video with a ripple
// distortion. It sits above the <video>; the video element itself is never modified.

const VS = `
attribute vec2 a;
void main(){ gl_Position = vec4(a, 0.0, 1.0); }`;

const FS = `
precision mediump float;
uniform sampler2D u_tex;
uniform vec2 u_res;      // canvas px
uniform vec4 u_map;      // ox, oy, dw, dh (canvas px)
uniform vec2 u_c;        // ripple centre (canvas px)
uniform float u_t;
uniform float u_amp;     // MONK ripple strength
uniform float u_melt;    // SORCERER melt strength 0..1
uniform vec2 u_mc;       // melt centre (canvas px)
float hash(float n){ return fract(sin(n * 12.9898) * 43758.5453); }
void main(){
  vec2 p = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y);

  // monk ripple
  vec2 d = p - u_c;
  float r = length(d);
  vec2 n = d / max(r, 1.0);
  float ph = r * 0.045 - u_t * 10.0;
  float wave = sin(ph) * exp(-r / (u_res.y * 0.9));
  vec2 q = p + n * wave * 22.0 * u_amp;
  q += vec2(sin(q.y * 0.025 + u_t * 6.0), cos(q.x * 0.02 + u_t * 5.0)) * 7.0 * u_amp;

  // sorcerer melt: the image wobbles like heat haze, then sags and drips downward.
  // Only geometry changes — no added colour, no pixelation.
  float m = u_melt;
  vec2 dm = p - u_mc;
  float rm = length(dm);
  float wob = sin(rm * 0.03 - u_t * 7.0) * exp(-rm / (u_res.y * 1.2));
  q += (dm / max(rm, 1.0)) * wob * 14.0 * m;
  q += vec2(sin(q.y * 0.03 + u_t * 5.0) * 9.0, cos(q.x * 0.025 + u_t * 4.0) * 5.0) * m;
  float colw = u_res.x / 26.0;
  float ci = floor(q.x / colw);
  float h = mix(hash(ci), hash(ci + 1.0), smoothstep(0.0, 1.0, fract(q.x / colw)));
  float drip = m * m * u_res.y * (0.03 + 0.22 * h * h) * (0.2 + 0.8 * p.y / u_res.y);
  q.y -= drip;

  vec2 uv = vec2(1.0 - (q.x - u_map.x) / u_map.z, (q.y - u_map.y) / u_map.w);
  vec3 col = texture2D(u_tex, clamp(uv, 0.0, 1.0)).rgb;
  float ringv = smoothstep(0.86, 1.0, sin(ph)) * 0.28 * u_amp;
  col = mix(col, vec3(1.0), ringv);
  gl_FragColor = vec4(col, 1.0);
}`;

const MELT_MS = 3400;

export class Warp {
  constructor(canvas) {
    this.c = canvas;
    this.amp = 0;
    this.target = 0;
    this.center = [0, 0];
    this.meltT0 = -1e9;
    this.meltC = [0, 0];
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: false });
    this.gl = gl;
    this.ok = !!gl;
    if (!gl) return;
    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    try {
      const pr = gl.createProgram();
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS));
      gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(pr);
      gl.useProgram(pr);
      this.pr = pr;
    } catch (e) {
      console.warn('warp shader failed', e);
      this.ok = false;
      return;
    }
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(this.pr, 'a');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.u = {};
    for (const k of ['u_res', 'u_map', 'u_c', 'u_t', 'u_amp', 'u_melt', 'u_mc']) this.u[k] = gl.getUniformLocation(this.pr, k);
  }

  resize(W, H) {
    this.c.width = W;
    this.c.height = H;
  }

  // called every frame by MonkFx while active; otherwise target falls back to 0
  want(amp, centerCss) {
    this.target = Math.max(this.target, amp);
    this.center = centerCss;
  }

  // SORCERER: start the melt timeline (≈3.4 s) at centreCss
  melt(now, centerCss) {
    this.meltT0 = now;
    this.meltC = centerCss;
  }

  meltLevel(now) {
    const t = now - this.meltT0;
    if (t < 0 || t > MELT_MS) return 0;
    if (t < 900) return 1 - Math.pow(1 - t / 900, 3);
    if (t < MELT_MS - 1000) return 1;
    const k = (MELT_MS - t) / 1000;
    return k * k;
  }

  off() {
    this.amp = 0;
    this.target = 0;
    this.meltT0 = -1e9;
    this.c.style.opacity = '0';
  }

  render(video, map, now, dt) {
    const tgt = this.target;
    this.target = 0;
    if (!this.ok) return;
    this.amp += (tgt - this.amp) * Math.min(1, dt / 1000 * (tgt > this.amp ? 8 : 14));
    const melt = this.meltLevel(now);
    if ((this.amp < 0.01 && melt < 0.005) || !map || video.readyState < 2) {
      if (this.c.style.opacity !== '0') this.c.style.opacity = '0';
      return;
    }
    const gl = this.gl;
    gl.viewport(0, 0, this.c.width, this.c.height);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
    const k = this.c.width / map.W;
    gl.uniform2f(this.u.u_res, this.c.width, this.c.height);
    gl.uniform4f(this.u.u_map, map.ox * k, map.oy * k, map.dw * k, map.dh * k);
    gl.uniform2f(this.u.u_c, this.center[0] * k, this.center[1] * k);
    gl.uniform1f(this.u.u_t, now / 1000);
    gl.uniform1f(this.u.u_amp, this.amp);
    gl.uniform1f(this.u.u_melt, melt);
    gl.uniform2f(this.u.u_mc, this.meltC[0] * k, this.meltC[1] * k);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.c.style.opacity = String(Math.min(1, Math.max(this.amp * 2, melt > 0.005 ? 1 : 0)));
  }
}
