export const VERT = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main(){ v_uv = a_pos*0.5+0.5; gl_Position = vec4(a_pos,0.,1.); }`

const COMMON = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
float hash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float hash1(float n){ return fract(sin(n*12.9898)*43758.5453); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
mat2 rot(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }
float luma(vec3 c){ return dot(c, vec3(0.299,0.587,0.114)); }
// keep bright/white covers in the dark Dynamic look: compress luminance above ~0.3, keep hue
vec3 tame(vec3 c){ float L = luma(c); return c*mix(1.0, (0.3 + 0.25*(L - 0.3))/max(L, 1e-3), smoothstep(0.3, 0.75, L)); }
`

// Scene: every element is gated by its amount, so a cue only pays for what it shows.
export const SCENE_FRAG =
  COMMON +
  `
uniform vec2 u_res;
uniform float u_time;
uniform sampler2D u_cover;
uniform sampler2D u_prev;
uniform vec3 u_c0, u_c1, u_c2, u_c3, u_bg;
uniform float u_beat, u_beatN, u_bar, u_energy, u_bass, u_mid, u_high, u_kick, u_snare, u_build, u_vocal;
uniform float u_coverAmt, u_coverZoom, u_coverSpin, u_dark, u_desat;
uniform float u_washAmt, u_washAngle, u_washSpeed;
uniform float u_horizonAmt, u_horizonY, u_sunrise, u_spotAmt;
uniform vec2 u_spotPos;
uniform float u_haze, u_feedback, u_fbZoom;
uniform float u_strobe, u_flash, u_duo, u_leak, u_leakAngle;
uniform float u_bA[8];
uniform float u_bB[8];
uniform float u_beamTint;
// graphic / cinematic elements
uniform float u_heroAmt, u_heroSize, u_heroTilt; uniform vec2 u_heroPos;
uniform float u_ledAmt, u_ledCell;
uniform float u_tilesAmt, u_tilesN;
uniform float u_risoAmt, u_chromeAmt;
uniform float u_auroraAmt, u_ribbonAmt, u_causticAmt, u_eclipseAmt, u_inkAmt, u_streakAmt, u_bokehAmt, u_monolithAmt;
uniform float u_prismAmt, u_liquidAmt, u_emberAmt, u_floorAmt, u_stringAmt, u_haloAmt;
uniform float u_crowdAmt, u_crowdArms, u_crowdPhones, u_crowdJump;
uniform float u_riser, u_dropImpact;
uniform float u_ringT, u_ringAmt, u_shutter;

// ---------------------------------------------------------------- base layers
vec2 fillUV(vec2 uv, float asp, float zoom){ vec2 p = (uv-0.5)*vec2(asp,1.0); return p/asp/zoom + 0.5; }

vec3 coverFlow(vec2 uv, float asp){
  vec2 p = (uv-0.5)*vec2(asp,1.0);
  float t = u_time*u_coverSpin;
  float z = u_coverZoom*(1.0 - 0.06*u_bass);
  vec2 q1 = rot(t*0.13)*p*z;
  q1 += 0.16*vec2(sin(q1.y*2.1+t*0.9), cos(q1.x*1.9-t*0.7));
  vec2 q2 = rot(-t*0.09+1.7)*p*z*1.35;
  q2 += 0.2*vec2(sin(q2.y*1.6-t*0.5), cos(q2.x*1.7+t*0.8));
  vec3 a = textureLod(u_cover, q1*0.55+0.5, 4.6).rgb;
  vec3 b = textureLod(u_cover, q2*0.45+0.5, 5.6).rgb;
  vec3 c = mix(a, b, 0.5+0.35*sin(t*0.4+p.x*1.3+p.y));
  float l = luma(c);
  c = max(mix(vec3(l), c, 1.5 - u_desat), vec3(0.0));
  c = pow(c, vec3(1.45)) * 0.72;
  c *= 0.62 + 0.38*smoothstep(-0.1, 0.9, uv.y*0.6 + 0.35*sin(t*0.21 + p.x));
  return tame(c);
}

vec3 washCol(vec2 uv){
  float a = u_washAngle + u_time*u_washSpeed*0.15;
  vec2 d = vec2(cos(a), sin(a));
  float x = dot(uv-0.5, d) + 0.5 + 0.09*sin(u_time*u_washSpeed*0.6 + dot(uv, d.yx)*4.0);
  vec3 c = mix(u_c0, u_c1, smoothstep(0.05, 0.6, x));
  return mix(c, u_c2, smoothstep(0.5, 1.05, x));
}

// ---------------------------------------------------------------- cover treatments
float sdRoundBox(vec2 p, vec2 b, float r){ vec2 q = abs(p)-b+r; return length(max(q,0.0)) + min(max(q.x,q.y),0.0) - r; }

// sharp album art as a lit stage screen (with glow + shadow)
vec3 hero(vec3 col, vec2 uv, float asp){
  vec2 p = (uv - u_heroPos)*vec2(asp,1.0);
  float s = u_heroSize*(1.0 + 0.02*u_beat + 0.01*u_bass);
  vec2 q = rot(u_heroTilt*0.08*sin(u_time*0.3))*p / s;
  q.x += q.y*u_heroTilt*0.05;
  float d = sdRoundBox(q, vec2(0.5), 0.035);
  float inside = smoothstep(0.003, -0.003, d);
  vec3 art = textureLod(u_cover, q + 0.5, 0.0).rgb;
  vec3 glowC = textureLod(u_cover, clamp(q*0.6+0.5, 0.0, 1.0), 5.0).rgb;
  float glow = exp(-max(d, 0.0)*9.0)*(1.0-inside);
  float shadow = exp(-max(d - 0.02, 0.0)*5.0)*(1.0-inside);
  col *= 1.0 - shadow*0.55*u_heroAmt;
  col += glowC*glow*0.55*u_heroAmt*(0.8 + 0.4*u_beat);
  // subtle screen sheen
  float sx = (q.x + q.y*0.6 - (fract(u_time*0.07)*3.0 - 1.5))*5.0;
  float sheen = exp(-sx*sx)*0.12;
  return mix(col, art*(0.92 + 0.12*u_beat) + sheen, inside*u_heroAmt);
}

// LED wall: the cover shown as an array of glowing diodes
vec3 ledWall(vec2 uv, float asp){
  float rows = u_ledCell;
  vec2 g = uv*vec2(rows*asp, rows);
  vec2 cell = floor(g);
  vec2 cuv = fillUV((cell + 0.5)/vec2(rows*asp, rows), asp, 1.0);
  vec3 c = textureLod(u_cover, cuv, 2.5).rgb;
  c = pow(max(c, 0.0), vec3(1.2))*1.5;
  float d = length(fract(g) - 0.5);
  float diode = smoothstep(0.46, 0.18, d);
  float scan = 0.75 + 0.25*sin(cell.y*0.7 - u_time*5.0);
  float flick = 0.9 + 0.2*hash(cell + floor(u_time*12.0))*u_high;
  return c*diode*scan*flick*(0.8 + 0.5*u_beat);
}

// Gawx collage: cover sliced into tiles; tiles flip to ink blocks on the beat
vec3 tiles(vec2 uv, float asp){
  float n = u_tilesN;
  vec2 g = uv*vec2(floor(n*asp + 0.5), n);
  vec2 cell = floor(g);
  vec2 f = fract(g);
  float h = hash(cell + floor(u_beatN));
  vec2 cuv = fillUV(uv, asp, 1.0);
  vec3 art = textureLod(u_cover, cuv, 0.5).rgb;
  vec3 inkC = h < 0.33 ? u_c0 : (h < 0.66 ? u_c1 : u_c3);
  float l = luma(art);
  vec3 tile = art;
  if (h < 0.18) tile = mix(u_bg*0.3, inkC, step(0.5, l));          // two-tone block
  else if (h > 0.9) tile = vec3(1.0) - art;                         // inverted tile
  float edge = min(min(f.x, 1.0-f.x), min(f.y, 1.0-f.y));
  float gap = smoothstep(0.0, 0.012*n, edge);
  return tile*gap;
}

// risograph: two misregistered inks, stochastic grain
vec3 riso(vec2 uv, float asp){
  vec2 cuv = fillUV(uv, asp, 1.05);
  float la = luma(textureLod(u_cover, cuv, 1.0).rgb);
  float lb = luma(textureLod(u_cover, cuv + vec2(0.006, -0.004)*(1.0+u_beat), 1.0).rgb);
  float gr = hash(floor(uv*u_res/1.5) + floor(u_time*8.0));
  float a = step(gr, smoothstep(0.75, 0.15, la));
  float b = step(gr, smoothstep(0.35, 0.95, lb)*0.85);
  vec3 paper = mix(u_bg, vec3(0.09, 0.085, 0.08), 0.6);
  vec3 c = paper;
  c = mix(c, c*0.25 + mix(u_c0, u_c2, 0.3)*0.75, a*0.85);
  c = mix(c, c + mix(u_c1, u_c3, 0.4)*0.55, b*0.7);
  return c*0.72;
}

// noir chrome: high-contrast mono cover with a travelling specular band
vec3 chrome(vec2 uv, float asp){
  vec2 cuv = fillUV(uv, asp, 1.0);
  float l = smoothstep(0.18, 0.82, luma(textureLod(u_cover, cuv, 0.8).rgb));
  float band = uv.x + uv.y*0.35 - (fract(u_time*0.11)*2.6 - 0.8);
  float spec = exp(-band*band*40.0);
  vec3 c = vec3(pow(l, 1.4))*0.75 + spec*l*0.9;
  c = mix(c, c*mix(vec3(1.0), u_c0*1.6, 0.35), step(0.75, l));
  return c*(0.85 + 0.25*u_beat);
}

// ---------------------------------------------------------------- light elements
vec3 aurora(vec2 uv, float asp){
  // real aurora structure: a crisp lower hem that ripples, fine vertical rays rising from it, fading upward
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 3; i++){
    float fi = float(i);
    float t = u_time*(0.05 + fi*0.02);
    float x = uv.x*asp;
    float hem = 0.34 + fi*0.12 + 0.07*sin(x*1.6 + t*2.2 + fi*2.0) + 0.03*sin(x*4.3 - t*3.1 + u_riser*1.4);
    float above = uv.y - hem;
    float band = smoothstep(-0.006, 0.01, above)*exp(-max(above, 0.0)*(5.0 + fi*1.5));
    float rays = pow(vnoise(vec2(x*46.0 + fi*9.0, uv.y*1.4 - t*3.0)), 2.2)*1.6 + 0.25;
    float fold = 0.55 + 0.45*sin(x*3.0 + t*1.7 + fi);
    vec3 c = i == 0 ? u_c0 : (i == 1 ? u_c1 : u_c2);
    acc += c*band*rays*fold;
  }
  return acc*(0.38 + 0.45*u_mid + 0.22*u_energy + 0.35*u_dropImpact);
}

vec3 ribbons(vec2 uv, float asp){
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 4; i++){
    float fi = float(i);
    float t = u_time*(0.25 + fi*0.07);
    float y = 0.5 + (0.2 + 0.06*u_mid)*sin(uv.x*asp*(1.2 + fi*0.4) + t + fi*1.7) + (0.06 + 0.04*u_high)*sin(uv.x*asp*4.0 - t*1.6);
    float d = abs(uv.y - y);
    float w = 0.005 + 0.022*u_bass + 0.008*u_dropImpact;
    vec3 c = mod(fi, 2.0) < 1.0 ? u_c0 : u_c1;
    acc += c*(exp(-d/w)*0.6 + exp(-d*d/(w*w*0.6))*0.8);
  }
  return acc*(0.38 + 0.65*u_energy + 0.35*u_mid + 0.45*u_dropImpact);
}

float causticField(vec2 p){
  float t = u_time*0.35;
  vec2 i = p;
  float c = 1.0;
  float inten = 0.005;
  for (int n = 0; n < 4; n++){
    float tt = t*(1.0 - 3.5/float(n+1));
    i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0/length(vec2(p.x/(sin(i.x + tt)/inten), p.y/(cos(i.y + tt)/inten)));
  }
  c /= 4.0;
  c = 1.17 - pow(max(c, 0.0), 1.4);
  return pow(abs(c), 7.0);
}
vec3 caustics(vec2 uv, float asp){
  vec2 p = mod(uv*vec2(asp, 1.0)*5.0, 6.2832) - 250.0;
  float c = clamp(causticField(p), 0.0, 1.5);
  return mix(u_c1, u_c3, 0.4)*c*(0.6 + 0.6*u_mid);
}

vec3 eclipse(vec2 uv, float asp){
  vec2 p = (uv - vec2(0.5, 0.52))*vec2(asp, 1.0);
  float r = length(p);
  float R = 0.2*(1.0 + 0.06*u_bass + 0.03*u_beat);
  float a = atan(p.y, p.x);
  float rays = vnoise(vec2(a*6.0, r*3.0 - u_time*0.6))*0.7 + vnoise(vec2(a*17.0, -u_time*0.4))*0.3;
  float corona = exp(-max(r - R, 0.0)*(9.0 - rays*5.0))*step(R, r);
  float rim = exp(-abs(r - R)*90.0);
  vec3 c = mix(u_c0, u_c3, 0.3)*corona*(0.6 + 0.6*u_energy) + u_c3*rim*1.4;
  float disc = smoothstep(R + 0.002, R - 0.002, r);
  return c*(1.0 - disc) - vec3(disc*2.0);
}

vec3 ink(vec2 uv, float asp){
  vec2 p = vec2(uv.x*asp, uv.y)*2.2;
  float t = u_time*0.06;
  vec2 w = vec2(vnoise(p + t), vnoise(p - t + 7.3))*(1.0 + 0.35*u_mid);
  float n = vnoise(p*1.4 + w*2.2 + vec2(t*2.0, -t))*0.7 + vnoise(p*3.1 - w)*0.3;
  float edge = smoothstep(0.52, 0.56, n) - smoothstep(0.62, 0.7, n);
  float fill = smoothstep(0.55, 0.7, n);
  return mix(u_c0, u_c2, n)*fill*(0.34 + 0.48*u_mid) + mix(u_c1, u_c3, 0.5)*edge*(0.55 + 0.65*u_vocal + 0.45*u_dropImpact);
}

vec3 streaks(vec2 uv, float asp){
  float rows = 70.0;
  float row = floor(uv.y*rows);
  float h = hash(vec2(row, 3.1));
  float speed = 1.5 + h*5.0;
  float x = fract(uv.x*0.6 - u_time*speed*0.25 + h*9.0);
  float len = 0.08 + h*0.3;
  float s = smoothstep(0.0, len, x)*smoothstep(len + 0.02, len, x);
  float on = step(0.82 - 0.25*u_energy, h);
  float fy = fract(uv.y*rows);
  float thin = smoothstep(0.5, 0.15, abs(fy - 0.5));
  return mix(u_c3, u_c0, h)*s*on*thin*(0.8 + u_high);
}

vec3 bokeh(vec2 uv, float asp){
  vec3 acc = vec3(0.0);
  for (int L = 0; L < 2; L++){
    float fl = float(L);
    float sc = 5.0 + fl*3.0;
    vec2 g = vec2(uv.x*asp, uv.y)*sc + vec2(u_time*(0.03 + fl*0.02), u_time*0.015);
    vec2 cell = floor(g);
    for (int dx = -1; dx <= 1; dx++) for (int dy = -1; dy <= 1; dy++){
      vec2 c = cell + vec2(float(dx), float(dy));
      float h = hash(c + fl*13.0);
      if (h > 0.55) continue;
      vec2 ctr = c + vec2(hash(c + 1.7), hash(c + 4.1));
      vec2 d = (g - ctr)*vec2(0.7, 1.0);
      float r = 0.18 + 0.25*hash(c + 9.2);
      float disc = smoothstep(r, r*0.82, length(d));
      float pulse = 0.55 + 0.45*sin(u_time*(0.6 + h) + h*20.0);
      vec3 col = h < 0.18 ? u_c0 : (h < 0.36 ? u_c1 : u_c3);
      acc += col*disc*pulse*(0.35 - fl*0.12);
    }
  }
  return acc*(0.42 + 0.65*u_vocal + 0.42*u_mid + 0.35*u_dropImpact);
}

vec3 monolith(vec2 uv, float asp){
  vec2 p = (uv - vec2(0.5, 0.0))*vec2(asp, 1.0);
  float w = 0.06*(1.0 + 0.1*u_bass);
  float h = 0.78;
  float slab = smoothstep(w + 0.004, w - 0.004, abs(p.x))*smoothstep(h + 0.004, h - 0.004, p.y)*step(0.12, p.y);
  float bleed = exp(-max(abs(p.x) - w, 0.0)*7.0)*smoothstep(h + 0.25, 0.1, p.y);
  float floorRefl = exp(-abs(p.x)*6.0)*smoothstep(0.12, 0.0, p.y)*0.6;
  vec3 c = mix(u_c3, u_c0, 0.35);
  float grad = 0.45 + 0.55*smoothstep(0.12, h, p.y);
  float tex = 0.82 + 0.18*vnoise(vec2(p.x*60.0, p.y*5.0 - u_time*0.8));
  float edge = smoothstep(w*0.55, w, abs(p.x));
  float slabL = slab*(grad*tex*0.75 + edge*0.7)*(0.85 + 0.3*u_beat);
  return c*(slabL + bleed*0.35*(0.7 + 0.6*u_beat) + floorRefl);
}

// optical prism split-diopter refraction
vec3 prism(vec2 uv, float asp){
  float sp = 0.018*(1.0 + 1.4*u_vocal + 0.6*u_beat);
  vec2 d = rot(u_time*0.18 + 0.5)*vec2(sp, sp*0.55);
  vec2 c0 = fillUV(uv, asp, 1.04);
  vec3 r = textureLod(u_cover, c0 + d, 1.2).rgb;
  vec3 g = textureLod(u_cover, c0, 1.2).rgb;
  vec3 b = textureLod(u_cover, c0 - d, 1.2).rgb;
  vec3 split = vec3(r.r, g.g, b.b);
  float fz = sin((uv.x*asp - uv.y)*7.0 + u_time*0.4);
  float facet = 0.8 + 0.2*fz + 0.25*smoothstep(0.92, 1.0, fz)*(0.5 + u_beat);
  return tame(mix(g, split, 0.72))*facet*(0.55 + 0.45*u_mid);
}

// ferrofluid / liquid chrome ripples
vec3 liquid(vec2 uv, float asp){
  vec2 p = vec2((uv.x - 0.5)*asp, uv.y - 0.5)*3.2;
  float t = u_time*0.35;
  vec2 w = vec2(vnoise(p + vec2(t, -t*0.6)), vnoise(p*1.4 + vec2(-t*0.7, t)));
  float n = vnoise(p*1.8 + w*2.4);
  float gx = vnoise(p*1.8 + w*2.4 + vec2(0.05, 0.0)) - n;
  float gy = vnoise(p*1.8 + w*2.4 + vec2(0.0, 0.05)) - n;
  vec3 norm = normalize(vec3(gx*14.0, gy*14.0, 1.0));
  float spec = pow(max(dot(norm, normalize(vec3(0.4, 0.65, 0.7))), 0.0), 18.0);
  float rim = max(0.0, 1.0 - norm.z);
  return mix(u_c0, u_c3, spec)*spec*(0.8 + 0.9*u_kick) + u_c1*rim*(0.35 + 0.5*u_bass);
}

// warm concert stage embers rising
vec3 embers(vec2 uv, float asp){
  vec3 acc = vec3(0.0);
  for (int L = 0; L < 2; L++){
    float fl = float(L);
    float sc = 10.0 + fl*6.0;
    vec2 g = vec2(uv.x*asp*sc + sin(uv.y*4.0 + u_time + fl)*0.4, uv.y*sc - u_time*(1.4 + fl*0.6) - u_riser*1.8);
    vec2 cell = floor(g);
    vec2 f = fract(g) - 0.5;
    float h = hash(cell + fl*19.0);
    if (h > 0.72){
      vec2 off = vec2(hash(cell + 3.1) - 0.5, hash(cell + 7.7) - 0.5)*0.5;
      float d = length(f - off);
      float sz = mix(60.0, 18.0, hash(cell + 11.3));
      float spark = exp(-d*d*sz);
      float flick = 0.55 + 0.45*sin(u_time*(6.0 + h*9.0) + h*40.0);
      float fade = smoothstep(0.95, 0.05, uv.y);
      vec3 warm = mix(vec3(1.0, 0.55, 0.22), vec3(1.0, 0.86, 0.6), hash(cell + 5.9));
      acc += mix(warm, u_c0, 0.25)*spark*fade*flick;
    }
  }
  return acc*(0.3 + 0.8*u_energy + 0.55*u_kick + 0.5*u_dropImpact);
}

// harmonic acoustic / orchestral strings resonating across bass, mid & treble
vec3 strings(vec2 uv, float asp){
  vec3 acc = vec3(0.0);
  float x = (uv.x - 0.5)*asp;
  float damp = exp(-x*x*0.65);
  for (int i = 0; i < 4; i++){
    float fi = float(i);
    float baseY = 0.26 + fi*0.16;
    float wave = sin(x*(2.4 + fi*0.9) + u_time*(1.6 + fi*0.35))*(0.025 + 0.045*u_bass)
               + sin(x*(5.8 + fi*1.6) - u_time*(3.1 + fi*0.5))*(0.012 + 0.028*u_mid)
               + sin(x*13.0 + u_time*6.0)*(0.003 + 0.012*u_high);
    float d = abs(uv.y - (baseY + wave*damp));
    float w = 0.0022 + 0.0035*u_vocal + 0.002*u_dropImpact;
    vec3 col = mod(fi, 2.0) < 1.0 ? mix(u_c0, u_c3, 0.35) : mix(u_c1, u_c3, 0.45);
    acc += col*(exp(-d/w)*0.55 + exp(-d*d/(w*w*2.0))*0.9)*damp;
  }
  return acc*(0.35 + 0.6*u_mid + 0.45*u_vocal + 0.45*u_dropImpact);
}

// tilted overhead concert halo ring (contracts on risers, expands on drops)
vec3 stageHalo(vec2 uv, float asp){
  vec2 p = vec2((uv.x - 0.5)*asp, uv.y - (0.62 + u_riser*0.05));
  vec2 q = vec2(p.x, p.y*2.45);
  float r = length(q);
  float a = atan(q.y, q.x);
  float ripple = sin(a*6.0 + u_time*1.4)*0.012*u_mid + sin(a*12.0 - u_time*2.6)*0.006*u_high;
  float R = 0.34*(1.0 - 0.2*u_riser + 0.12*u_dropImpact + 0.05*u_beat) + ripple;
  float ring = exp(-abs(r - R)*(55.0 - 15.0*u_bass));
  float haloGlow = exp(-abs(r - R)*9.5)*0.32;
  vec3 col = mix(u_c0, u_c3, 0.55 + 0.25*sin(a*2.0 + u_time*0.5));
  return col*(ring*1.15 + haloGlow)*(0.4 + 0.55*u_energy + 0.65*u_dropImpact);
}

// wet reflective concert stage floor
vec3 stageFloor(vec3 col, vec2 uv, float asp){
  float fy = clamp(0.24 - uv.y, 0.0, 0.24)/0.24;
  if (fy <= 0.001) return col;
  float rip = sin(uv.x*asp*22.0 + u_time*3.2)*0.008*(0.3 + u_bass);
  vec2 ruv = vec2(clamp(uv.x + rip*fy, 0.0, 1.0), clamp(0.24 + (0.24 - uv.y)*1.2, 0.0, 1.0));
  vec3 refl = (u_c0*0.45 + u_c1*0.35 + u_c3*0.2)*pow(max(vnoise(ruv*6.0 + vec2(0.0, -u_time*0.4)), 0.0), 1.6);
  float sheen = exp(-fy*3.2)*0.55 + fy*0.35;
  return mix(col, col*0.45 + refl*(0.65 + 0.5*u_beat), fy*sheen*u_floorAmt);
}

// ---------------------------------------------------------------- beams + rigs
float beam(vec2 p, vec2 orig, float ang, float w, float seed){
  vec2 d = vec2(cos(ang), sin(ang));
  vec2 r = p - orig;
  float along = dot(r, d);
  if (along < 0.0) return 0.0;
  float perp = abs(r.x*d.y - r.y*d.x);
  // real fixtures: a crisp hot core + a faint haze cone that widens with distance and is broken up by smoke
  // (the old wide gaussian bar read as a cheap "light saber")
  float ww = w*(0.35 + along*1.7);
  float x = perp/(ww + 1e-5);
  float core = exp(-x*x*16.0);
  float cone = exp(-x*x*1.4);
  float smoke = 0.3 + 1.05*vnoise(vec2(along*2.6 - u_time*0.35 + seed*7.0, perp*9.0 + seed));
  float fall = exp(-along*1.15) * smoothstep(0.0, 0.05, along);
  return (core*0.85 + cone*0.2*smoke)*fall;
}

vec3 beamSet(vec2 p, float asp, float P[8]){
  float amt = P[0];
  if (amt < 0.002) return vec3(0.0);
  int n = int(clamp(P[1], 1.0, 14.0));
  float spread = P[2], sweep = P[3], speed = P[4], w = P[5], rig = P[6], chase = P[7];
  float t = u_time*speed;
  vec3 acc = vec3(0.0);

  if (rig > 4.5 && rig < 5.5) {          // god rays from above (cathedral)
    vec2 src = vec2(sweep*0.3*sin(t*0.2), 1.35);
    vec2 d = p - src;
    float a = atan(d.x, -d.y);
    float rays = vnoise(vec2(a*float(n)*2.0 + t*0.3, 0.0))*0.6 + vnoise(vec2(a*float(n)*5.0 - t*0.2, 1.0))*0.4;
    rays = pow(rays, 2.0 - spread*0.5);
    float fall = smoothstep(1.4, 0.2, length(d))*smoothstep(0.0, 0.4, p.y + 0.1);
    return mix(u_c3, u_c0, 0.4)*rays*fall*amt*1.3;
  }
  if (rig > 5.5 && rig < 6.5) {          // spotlight cones with floor pools
    for (int i = 0; i < 6; i++){
      if (i >= n) break;
      float fi = float(i);
      float k = n > 1 ? fi/float(n-1) - 0.5 : 0.0;
      float tx = k*asp*0.8 + sweep*0.25*sin(t*0.6 + fi*1.9);
      vec2 top = vec2(k*asp*0.6, 1.05);
      vec2 floorPt = vec2(tx, 0.08);
      vec2 ax = floorPt - top;
      float L = length(ax);
      vec2 dir = ax/L;
      vec2 r = p - top;
      float along = clamp(dot(r, dir)/L, 0.0, 1.0);
      float perp = abs(r.x*dir.y - r.y*dir.x);
      float radius = mix(0.01, 0.16*spread, along);
      float cone = smoothstep(radius, radius*0.4, perp)*step(0.0, dot(r, dir))*step(dot(r, dir), L)*(0.25 + 0.5*along);
      vec2 pool = (p - floorPt)*vec2(1.0, 3.2);
      float poolL = exp(-dot(pool, pool)*40.0/(spread*spread));
      vec3 col = mod(fi, 2.0) < 1.0 ? u_c3 : mix(u_c0, u_c3, 0.5);
      acc += col*(cone*0.55 + poolL*0.9);
    }
    return acc*amt;
  }
  if (rig > 6.5 && rig < 7.5) {          // blinders: lamp row with halation, kick-driven
    for (int i = 0; i < 8; i++){
      if (i >= n) break;
      float fi = float(i);
      float k = n > 1 ? fi/float(n-1) - 0.5 : 0.0;
      vec2 lamp = vec2(k*asp*0.85, mod(fi, 2.0) < 1.0 ? 0.06 : 0.94);
      vec2 d = (p - lamp)*vec2(1.0, 1.0);
      float r = length(d);
      float on = 0.25 + 0.75*u_kick*step(0.4, hash(vec2(fi, floor(u_beatN))));
      acc += mix(u_c3, vec3(1.0, 0.85, 0.65), 0.5)*(smoothstep(0.03, 0.022, r)*1.5 + exp(-r*14.0)*0.45)*on;
    }
    return acc*amt;
  }
  if (rig > 7.5) {                        // laser sheet: dense plane of thin rays from one side
    float side = sin(t*0.3) > 0.0 ? -1.0 : 1.0;
    vec2 orig = vec2(side*asp*0.52, 0.45 + 0.2*sin(t*0.5));
    vec2 r = p - orig;
    float a = atan(r.y, r.x*(-side));
    float dens = 26.0 + spread*30.0;
    float lines = pow(abs(sin(a*dens + t)), 60.0);
    float pa = (a - 0.25*sin(t*0.7))*3.2;
    float plane = exp(-pa*pa);
    float fall = exp(-length(r)*0.9);
    return mix(u_c0, u_c3, 0.3)*lines*plane*fall*amt*2.0;
  }

  for (int i = 0; i < 14; i++){
    if (i >= n) break;
    float fi = float(i);
    float k = n > 1 ? fi/float(n-1) - 0.5 : 0.0;
    vec2 orig; float ang;
    if (rig < 0.5) {
      orig = vec2(0.0, -0.04);
      ang = 1.5708 + k*spread + sweep*0.55*sin(t + fi*0.35);
    } else if (rig < 1.5) {
      float side = mod(fi, 2.0) < 0.5 ? -1.0 : 1.0;
      float kk = floor(fi*0.5)/max(1.0, float(n/2) - 1.0) - 0.5;
      orig = vec2(side*asp*0.47, -0.03);
      ang = 1.5708 + side*(0.42 + kk*spread*0.55 + sweep*0.45*sin(t*0.9 + fi*0.7));
    } else if (rig < 2.5) {
      orig = vec2(k*asp*0.92, 1.03);
      ang = -1.5708 + sweep*0.75*sin(t*0.8 + fi*1.1) + k*spread*0.25;
    } else if (rig < 3.5) {
      float q = mod(fi, 4.0);
      vec2 c = vec2(q < 1.5 ? -1.0 : 1.0, mod(q, 2.0) < 0.5 ? 0.0 : 1.0);
      orig = vec2(c.x*asp*0.5, c.y*1.04 - 0.02);
      vec2 tgt = vec2(-c.x*asp*0.12*(1.0+sweep*sin(t+fi)), 0.5 + 0.25*sin(t*0.7+fi*1.3)*sweep);
      vec2 dd = tgt - orig;
      ang = atan(dd.y, dd.x) + (floor(fi/4.0))*spread*0.12;
    } else {
      orig = vec2(0.0, 1.04);
      ang = -1.5708 + sweep*1.1*sin(t*0.5) + k*0.08;
    }
    float on = 1.0;
    if (chase > 0.0) {
      float idx = mod(u_beatN, float(n));
      on = mix(1.0, (abs(fi - idx) < 0.5 || abs(fi - (float(n)-1.0-idx)) < 0.5) ? 1.4 : 0.15, chase);
    }
    vec3 col = mod(fi, 3.0) < 1.0 ? u_c0 : (mod(fi, 3.0) < 2.0 ? u_c1 : u_c2);
    col = mix(col, u_c3, u_beamTint);
    float b = beam(p, orig, ang, w, fi);
    acc += col*b*on + u_c3*b*b*0.25*on;
    vec2 fr = (p - orig)*vec2(1.0, 1.6);
    float lamp = dot(fr, fr);
    acc += (vec3(1.0)*exp(-lamp*5200.0)*1.4 + mix(col, u_c3, 0.5)*exp(-lamp*420.0)*0.45)*on;
  }
  return acc*amt;
}


// ---------------------------------------------------------------- concert crowd (foreground silhouettes)
// Two rows of heads + shoulders backlit by the stage; arms go up with the energy / on drops, phone lights in
// ballads. Real concert language: it puts the viewer IN the audience instead of in front of a screensaver.
float capsuleD(vec2 p, vec2 a, vec2 b, float r){
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba)/dot(ba, ba), 0.0, 1.0);
  return length(pa - ba*h) - r;
}
// returns (silhouette coverage, phone light)
vec2 crowdRow(vec2 q, float row){
  float cw = row < 0.5 ? 0.052 : 0.078;
  float base = row < 0.5 ? 0.115 : 0.05;
  float x = q.x/cw;
  float m = 0.0;
  float ph = 0.0;
  for (int k = -1; k <= 1; k++){
    float ci = floor(x) + float(k);
    float h1 = hash(vec2(ci, row*17.0 + 1.0));
    float h2 = hash(vec2(ci, row*17.0 + 5.0));
    float h3 = hash(vec2(ci, row*17.0 + 9.0));
    float cx = (ci + 0.5 + (h1 - 0.5)*0.45)*cw;
    float bounce = (h2 > 0.35 ? 1.0 : 0.0)*(u_beat*0.006 + u_crowdJump*0.012*(0.5 + h1))*(row < 0.5 ? 0.7 : 1.0);
    float sh = base + (h2 - 0.5)*0.018 + bounce;
    float hr = cw*(0.27 + 0.07*h3);
    // head + neck + shoulders
    float dHead = length((q - vec2(cx, sh + hr*1.75))*vec2(1.0, 0.92)) - hr;
    float dBody = length((q - vec2(cx, sh))*vec2(1.0/(cw*0.62), 1.0/(cw*0.42))) - 1.0;
    float body = max(smoothstep(0.004, -0.004, dHead), max(smoothstep(0.08, -0.08, dBody), step(q.y, sh)));
    m = max(m, body);
    // raised arm (more of them as the music lifts)
    float armP = u_crowdArms*(0.12 + 0.55*u_energy) + u_crowdJump*0.4;
    if (h3 < armP){
      float side = h1 > 0.5 ? 1.0 : -1.0;
      vec2 sA = vec2(cx + side*cw*0.38, sh + cw*0.12);
      float sway = sin(u_time*(1.2 + h2) + ci)*cw*0.18 + (h2 > 0.6 ? u_beat*cw*0.08 : 0.0);
      vec2 hand = vec2(cx + side*cw*(0.6 + h1*0.45) + sway, sh + cw*(1.55 + h2*0.6) + bounce*1.5);
      // forearm + fist: tapered so it reads as an arm, not a pole
      vec2 elbow = mix(sA, hand, 0.45) + vec2(side*cw*0.22, -cw*0.05);
      float dArm = min(capsuleD(q, sA, elbow, cw*0.15), capsuleD(q, elbow, hand, cw*0.12));
      dArm = min(dArm, length((q - hand)*vec2(1.0, 0.85)) - cw*0.15);
      m = max(m, smoothstep(0.004, -0.004, dArm));
      if (u_crowdPhones > 0.01 && h2 < 0.7){
        float pd = length((q - hand - vec2(0.0, cw*0.12))*vec2(1.0, 0.7));
        ph = max(ph, exp(-pd*pd*90000.0)*(0.8 + 0.2*sin(u_time*3.0 + ci)) + exp(-pd*55.0)*0.12);
      }
    }
  }
  return vec2(m, ph);
}
vec3 crowd(vec3 col, vec2 uv, float asp){
  if (uv.y > 0.45) return col;
  vec2 q = vec2(uv.x*asp, uv.y);
  vec3 back = (u_c0*0.6 + u_c3*0.4);
  float light = 0.35 + 0.65*clamp(u_energy + u_beat*0.3, 0.0, 1.0);
  // back row: smaller, softer (haze between rows)
  vec2 b = crowdRow(q + vec2(0.37, 0.0), 0.0);
  vec2 f = crowdRow(q, 1.0);
  vec3 backSil = mix(col, col*0.22 + back*0.025, b.x*0.8);
  // rim light: silhouette edge facing the stage catches the beams
  float rimB = clamp(b.x - crowdRow(q + vec2(0.37, -0.004), 0.0).x, 0.0, 1.0);
  backSil += back*rimB*0.35*light;
  vec3 o = mix(backSil, vec3(0.006, 0.006, 0.008), f.x);
  float rimF = clamp(f.x - crowdRow(q + vec2(0.0, -0.005), 1.0).x, 0.0, 1.0);
  o += back*rimF*0.5*light;
  vec3 phoneC = vec3(1.0, 0.97, 0.9);
  o += phoneC*(b.y*0.55 + f.y)*u_crowdPhones;
  return mix(col, o, u_crowdAmt);
}

vec3 duotone(vec2 uv, float asp){
  vec2 cuv = fillUV(uv, asp, 1.0/(1.08*(1.0 - 0.05*u_beat)));
  float l = luma(textureLod(u_cover, cuv, 1.5).rgb);
  l = smoothstep(0.12, 0.88, l);
  vec2 g = uv*u_res/6.5;
  vec2 cell = fract(rot(0.6)*g) - 0.5;
  float r = sqrt(l)*0.64;
  float dotm = smoothstep(r+0.07, r-0.07, length(cell));
  vec3 inkA = mix(u_bg, u_c1, 0.25)*0.35;
  vec3 inkB = mix(u_c0, u_c3, 0.35);
  return mix(inkA, inkB, dotm);
}

void main(){
  vec2 uv = v_uv;
  float asp = u_res.x/u_res.y;
  vec2 p = (uv - vec2(0.5, 0.0))*vec2(asp, 1.0);

  vec3 col = u_bg;
  if (u_coverAmt > 0.002) col = mix(col, coverFlow(uv, asp), u_coverAmt);
  if (u_risoAmt > 0.002) col = mix(col, riso(uv, asp), u_risoAmt);
  if (u_chromeAmt > 0.002) col = mix(col, chrome(uv, asp), u_chromeAmt);
  if (u_prismAmt > 0.002) col = mix(col, prism(uv, asp), u_prismAmt);
  if (u_ledAmt > 0.002) col = mix(col, col*0.25 + ledWall(uv, asp), u_ledAmt);
  if (u_tilesAmt > 0.002) col = mix(col, tiles(uv, asp), u_tilesAmt);
  if (u_washAmt > 0.002) {
    float washMask = 0.35 + 0.65*smoothstep(1.05, 0.0, uv.y);
    col = mix(col, washCol(uv)*(0.32 + 0.45*u_energy + 0.35*u_beat)*washMask, u_washAmt);
  }
  if (u_inkAmt > 0.002) col += ink(uv, asp)*u_inkAmt;
  if (u_liquidAmt > 0.002) col += liquid(uv, asp)*u_liquidAmt;
  if (u_auroraAmt > 0.002) col += aurora(uv, asp)*u_auroraAmt;
  if (u_ribbonAmt > 0.002) col += ribbons(uv, asp)*u_ribbonAmt;
  if (u_causticAmt > 0.002) col += caustics(uv, asp)*u_causticAmt;
  if (u_bokehAmt > 0.002) col += bokeh(uv, asp)*u_bokehAmt;
  if (u_emberAmt > 0.002) col += embers(uv, asp)*u_emberAmt;
  if (u_stringAmt > 0.002) col += strings(uv, asp)*u_stringAmt;
  if (u_haloAmt > 0.002) col += stageHalo(uv, asp)*u_haloAmt;

  if (u_horizonAmt > 0.002) {
    float hzd = (uv.y - u_horizonY)/(0.035 + 0.08*u_energy);
    float hzWide = exp(-abs(uv.y - u_horizonY)*5.0);
    col += (u_c0*hzWide*0.5 + u_c3*exp(-hzd*hzd)*0.9)*u_horizonAmt*(0.7 + 0.5*u_bass);
  }
  if (u_sunrise > 0.002) col += mix(u_c1, u_c3, 0.3)*exp(-uv.y*3.2)*u_sunrise*(0.6+0.4*u_energy);
  if (u_spotAmt > 0.002) {
    vec2 sp = (uv - u_spotPos)*vec2(asp, 1.0);
    col += mix(u_c0, u_c3, 0.35)*exp(-dot(sp, sp)*7.5)*u_spotAmt*(0.4 + 0.2*u_vocal + 0.15*u_beat);
  }

  float vig = smoothstep(1.2, 0.15, length((uv-0.5)*vec2(asp*0.75, 1.0)));
  col *= mix(0.92, vig*0.95, u_dark);
  col *= 1.0 - u_build*0.45*(1.0-uv.y*0.6);

  if (u_monolithAmt > 0.002) col += monolith(uv, asp)*u_monolithAmt;
  if (u_eclipseAmt > 0.002) col = max(col + eclipse(uv, asp)*u_eclipseAmt, vec3(0.0));
  if (u_heroAmt > 0.002) col = hero(col, uv, asp);

  vec3 beams = beamSet(p, asp, u_bA) + beamSet(p, asp, u_bB);
  float hz2 = vnoise(p*2.3 + vec2(u_time*0.06, -u_time*0.11))*0.65 + vnoise(p*5.1 - vec2(u_time*0.13, 0.0))*0.35;
  beams *= mix(1.0, 0.3 + 1.2*hz2, u_haze);
  col += beams*(0.7 + 0.55*u_beat);
  col += (u_c0*0.5 + u_c1*0.5)*hz2*u_haze*0.05*(0.4 + u_energy);
  if (u_streakAmt > 0.002) col += streaks(uv, asp)*u_streakAmt;
  if (u_floorAmt > 0.002) col = stageFloor(col, uv, asp);
  if (u_crowdAmt > 0.002) col = crowd(col, uv, asp);

  if (u_leak > 0.001) {
    vec2 ld = vec2(cos(u_leakAngle), sin(u_leakAngle));
    float lk = smoothstep(0.2, 1.2, dot(uv-0.5, ld) + 0.7);
    col += mix(u_c1, vec3(1.0, 0.78, 0.55), 0.5)*lk*lk*u_leak*1.4;
  }
  if (u_duo > 0.001) col = mix(col, duotone(uv, asp), clamp(u_duo, 0.0, 1.0));

  // shockwave ring on hits
  if (u_ringAmt > 0.001) {
    float rr = length((uv - 0.5)*vec2(asp, 1.0));
    float R = u_ringT*1.6;
    col += mix(u_c3, u_c0, 0.3)*exp(-abs(rr - R)*60.0)*u_ringAmt*1.6;
  }

  if (u_feedback > 0.001) {
    vec2 fuv = (uv-0.5)*(1.0 - 0.012*u_fbZoom) + 0.5;
    col = max(col, texture(u_prev, fuv).rgb*u_feedback);
  }

  // diamond shutter wipe (cuts)
  if (u_shutter > 0.001) {
    float dd = abs(uv.x - 0.5)*asp + abs(uv.y - 0.5);
    col *= smoothstep(u_shutter*1.6 - 0.01, u_shutter*1.6 + 0.01, dd*1.0) ;
  }

  vec3 stro = mix(vec3(1.0), u_c3, 0.25);
  col += stro*(u_strobe*1.5 + u_flash*u_flash*1.8);
  o = vec4(max(col, 0.0), 1.0);
}`

export const BRIGHT_FRAG =
  COMMON +
  `
uniform sampler2D u_src;
uniform vec2 u_texel;
void main(){
  vec3 c = vec3(0.0);
  c += texture(u_src, v_uv + u_texel*vec2(-1.0,-1.0)).rgb;
  c += texture(u_src, v_uv + u_texel*vec2( 1.0,-1.0)).rgb;
  c += texture(u_src, v_uv + u_texel*vec2(-1.0, 1.0)).rgb;
  c += texture(u_src, v_uv + u_texel*vec2( 1.0, 1.0)).rgb;
  c *= 0.25;
  float l = max(c.r, max(c.g, c.b));
  c *= smoothstep(0.55, 1.4, l);
  o = vec4(c, 1.0);
}`

export const BLUR_FRAG =
  COMMON +
  `
uniform sampler2D u_src;
uniform vec2 u_dir;
void main(){
  vec3 c = texture(u_src, v_uv).rgb*0.227027;
  c += texture(u_src, v_uv + u_dir*1.384615).rgb*0.316216;
  c += texture(u_src, v_uv - u_dir*1.384615).rgb*0.316216;
  c += texture(u_src, v_uv + u_dir*3.230769).rgb*0.070270;
  c += texture(u_src, v_uv - u_dir*3.230769).rgb*0.070270;
  o = vec4(c, 1.0);
}`

export const COMPOSITE_FRAG =
  COMMON +
  `
uniform sampler2D u_scene;
uniform sampler2D u_bloom;
uniform vec2 u_res;
uniform float u_time, u_zoom, u_chroma, u_grain, u_bloomAmt, u_slice, u_invert, u_master, u_exposure;
uniform float u_letterbox, u_impact, u_halftone, u_scan, u_centerDim, u_djFilter, u_djRoll;
uniform vec2 u_shake, u_shotOff;
uniform float u_shot, u_toneAmt;
uniform vec3 u_toneLo, u_toneHi;
vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14), 0.0, 1.0); }
void main(){
  float rollZoom = u_djRoll*0.035;
  // camera: shot size (wide / medium / close) + framing offset, changed on cuts, slow push-in within a section
  vec2 uv = (v_uv - 0.5)/(1.0 + u_zoom + rollZoom + u_shot) + 0.5 + u_shotOff + u_shake;
  if (u_slice > 0.001) {
    float band = floor(uv.y*18.0) + floor(u_time*24.0)*7.0;
    float r = hash1(band);
    if (r < u_slice*0.7) uv.x += (hash1(band + 3.1) - 0.5)*0.16*u_slice;
  }
  vec2 dir = uv - 0.5;
  float ca = u_chroma*0.014;
  vec3 c;
  c.r = texture(u_scene, uv + dir*ca).r;
  c.g = texture(u_scene, uv).g;
  c.b = texture(u_scene, uv - dir*ca).b;
  c += texture(u_bloom, uv).rgb*u_bloomAmt;
  if (u_djFilter > 0.001) {
    float fl = luma(c);
    c = mix(c, vec3(fl)*1.12 + vec3(0.03, 0.035, 0.05), u_djFilter*0.42);
  }
  c *= u_master*u_exposure;
  // legibility: soften the centre behind lyrics
  if (u_centerDim > 0.001) {
    vec2 q = (v_uv - vec2(0.5, 0.5))*vec2(u_res.x/u_res.y, 1.6);
    c *= 1.0 - u_centerDim*exp(-dot(q, q)*2.2)*0.45;
  }
  c = aces(c);
  // cinematic split-tone grade: shadows lean to one hue, highlights to another, gentle S-curve
  if (u_toneAmt > 0.001) {
    float l = luma(c);
    vec3 tinted = c + (u_toneLo - luma(u_toneLo))*(1.0 - l)*(1.0 - l)*0.42 + (u_toneHi - luma(u_toneHi))*l*l*0.3;
    tinted = mix(tinted, smoothstep(0.0, 1.0, tinted), 0.3);
    c = mix(c, max(tinted, 0.0), u_toneAmt);
  }
  // halftone print overlay
  if (u_halftone > 0.001) {
    vec2 g = v_uv*u_res/5.0;
    vec2 cell = fract(rot(0.785)*g) - 0.5;
    float l = luma(c);
    float dotm = smoothstep(sqrt(l)*0.62 + 0.06, sqrt(l)*0.62 - 0.06, length(cell));
    c = mix(c, c*dotm*1.25, u_halftone);
  }
  // ink impact frame: stark two-tone print for a couple of frames
  if (u_impact > 0.001) {
    float l = luma(c);
    vec3 inkC = step(0.42, l) > 0.5 ? vec3(0.96, 0.95, 0.92) : vec3(0.02);
    c = mix(c, inkC, u_impact);
  }
  c = mix(c, 1.0 - c, u_invert);
  if (u_scan > 0.001) c *= 1.0 - u_scan*0.22*(0.5 + 0.5*sin(v_uv.y*u_res.y*1.6));
  float g = hash(v_uv*u_res + fract(u_time*7.13)*100.0) - 0.5;
  c += g*u_grain;
  c += (hash(v_uv*u_res*1.7) - 0.5)/255.0;
  // cinematic letterbox
  if (u_letterbox > 0.001) {
    float bar = u_letterbox*0.125;
    c *= smoothstep(bar - 0.002, bar + 0.002, v_uv.y)*smoothstep(bar - 0.002, bar + 0.002, 1.0 - v_uv.y);
  }
  o = vec4(c, 1.0);
}`
