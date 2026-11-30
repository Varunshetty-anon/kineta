/**
 * FieldRenderer — WebGL2 Cinema & Concert Lighting Engine (36 Visual Scenes)
 *
 * Strictly flat 2D LED-wall, volumetric haze, light-cone, and silk-gradient
 * visual choreography. Driven by monotonic forward flowTime + spring-damped
 * kick/snare/vocal envelopes so motion stays silky-smooth like 60fps video
 * while reacting instantaneously to every musical hit.
 */

export const FIELD_STATE_NAMES = [
  'COLOR_WASH',
  'BLACKOUT',
  'WHITEOUT',
  'PULSE_WALL',
  'LIGHT_BREATHING',
  'COMPRESSION',
  'SCREEN_EXPANSION',
  'SCREEN_COLLAPSE',
  'HORIZON_GLOW',
  'HORIZON_BREAK',
  'FRACTURE',
  'ASCENSION_FIELD',
  'NEGATIVE_SPACE',
  'SILHOUETTE',
  'RELEASE',
  'TENSION_HOLD',
  'DIGITAL_SUNRISE',
  'OPEN_FIELD',
  'SHADOW_FIELD',
  'DARK_VOID',
  'PLASMA_RIBBONS',
  'PRISM_CAUSTICS',
  'CONCERT_BLINDERS',
  'VELOCITY_STREAKS',
  'MOLTEN_GOLD',
  'STADIUM_STROBE_SHUTTER',
  'AURORA_CURTAIN',
  'CHROMA_WAVE_INTERFERENCE',
  'LASER_HAZE_CHAMBER',
  'NEON_HEARTBEAT_GRID',
  'ECLIPSE_CORONA',
  'LIQUID_INK_BLOOM',
  'CYBER_SCANLINES',
  'DIAMOND_SHUTTER',
  'SOLAR_FLARE_CINEMA',
  'HYPER_PULSE_CORE'
]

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

uniform float u_time;
uniform float u_flowTime;
uniform float u_bassFlowTime;
uniform vec2 u_resolution;
uniform float u_intensity;
uniform float u_subBass;
uniform float u_bass;
uniform float u_mid;
uniform float u_vocalMid;
uniform float u_treble;
uniform float u_rms;
uniform float u_beatPhase;
uniform float u_barPhase;
uniform float u_beatPulse;
uniform float u_kickEnv;
uniform float u_snareEnv;
uniform float u_spectralCentroid;
uniform float u_spectralFlux;
uniform float u_lyricAccent;
uniform float u_centerDim;
uniform float u_atmosphereMode;
uniform float u_varSpeed;
uniform float u_varAngle;
uniform float u_varDensity;
uniform vec3 u_color1;
uniform vec3 u_color2;
uniform vec3 u_color3;
uniform vec3 u_color4;
uniform float u_grainAmount;
uniform int u_prevFieldState;
uniform int u_fieldState;
uniform float u_transitionProgress;

in vec2 v_uv;
out vec4 fragColor;

float saturate(float x) { return clamp(x, 0.0, 1.0); }

float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
        f.y
    );
}

vec2 aspectUv(vec2 uv) {
    float aspect = u_resolution.x / max(1.0, u_resolution.y);
    vec2 p = uv - 0.5;
    p.x *= aspect;
    return p;
}

vec2 rotate2d(vec2 p, float a) {
    float c = cos(a), s = sin(a);
    return vec2(p.x * c - p.y * s, p.x * s + p.y * c);
}

float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    vec2 shift = vec2(19.3, 41.7);
    for (int i = 0; i < 3; i++) {
        v += a * noise(p);
        p = rotate2d(p, 0.55) * 2.02 + shift;
        a *= 0.5;
    }
    return v;
}

vec3 computeAtmosphere(vec2 uv, float mode) {
    if (mode < 0.5) return vec3(0.0);
    vec2 p = aspectUv(uv);
    float ft = u_flowTime * 0.45 * u_varSpeed;
    vec3 col = vec3(0.0);

    if (mode < 1.5) {
        // 1: Soft Cinema Out-of-Focus Bokeh Orbs
        for (int i = 0; i < 6; i++) {
            float fi = float(i);
            vec2 c = vec2(sin(ft * (0.4 + fi * 0.07) + fi * 2.1) * 0.58,
                          cos(ft * (0.35 + fi * 0.06) + fi * 1.7) * 0.34);
            float r = length(p - c);
            float rad = 0.09 + fract(fi * 0.37) * 0.11 + u_vocalMid * 0.03;
            float orb = 1.0 - smoothstep(rad * 0.2, rad, r);
            vec3 oc = (mod(fi, 2.0) < 0.5) ? u_color1 : u_color2;
            col += oc * orb * (0.14 + u_vocalMid * 0.12);
        }
    } else if (mode < 2.5) {
        // 2: Warm Sunbeam Mist Veil
        float diag = p.x * 0.72 + p.y * 0.68;
        float mist = fbm(uv * 2.6 + vec2(ft * 0.22, -ft * 0.14));
        float rays = pow(0.5 + 0.5 * sin(diag * 7.5 - ft * 0.65 + mist * 2.2), 2.5);
        float topFade = smoothstep(-0.6, 0.55, uv.y * 1.2 - 0.1);
        col = mix(u_color1, u_color3, 0.35) * rays * topFade * (0.2 + u_vocalMid * 0.16);
    } else if (mode < 3.5) {
        // 3: Silky Volumetric God-Rays from overhead
        vec2 o = vec2(sin(ft * 0.35) * 0.25, 0.72);
        vec2 dp = p - o;
        float ang = atan(dp.y, dp.x);
        float mist = fbm(vec2(ang * 3.5, length(dp) * 2.0 - ft * 0.4));
        float shaft = pow(0.5 + 0.5 * sin(ang * 10.0 + mist * 1.8), 3.0);
        float atten = exp(-length(dp) * 1.1);
        col = mix(u_color1, u_color2, mist) * shaft * atten * (0.35 + u_kickEnv * 0.45);
    } else {
        // 4: Anamorphic Cinema Flare Streak
        float yGlow = exp(-abs(p.y - sin(ft * 0.4) * 0.08) * (14.0 - u_kickEnv * 6.0));
        float xFade = exp(-abs(p.x) * 1.15);
        col = mix(u_color1, u_color3, 0.45) * yGlow * xFade * (0.28 + u_snareEnv * 0.4 + u_beatPulse * 0.25);
    }
    return col;
}

vec3 paletteGrad(float t) {
    t = fract(t);
    if (t < 0.28) return mix(u_color4, u_color1, smoothstep(0.0, 0.28, t));
    if (t < 0.58) return mix(u_color1, u_color2, smoothstep(0.28, 0.58, t));
    if (t < 0.84) return mix(u_color2, u_color3, smoothstep(0.58, 0.84, t));
    return mix(u_color3, u_color4, smoothstep(0.84, 1.0, t));
}

// 0. COLOR_WASH — Domain-warped velvet silk washes with vocal shimmer
vec3 colorWash(vec2 uv) {
    float ft = u_flowTime * 0.35 * u_varSpeed;
    vec2 p = rotate2d(uv - 0.5, u_varAngle + ft * 0.22);
    float w1 = sin(p.x * 3.1 + ft + cos(p.y * 2.4 - ft * 0.7));
    float w2 = cos(p.y * 2.8 - ft * 0.8 + sin(p.x * 3.4 + ft * 0.5));
    float t = 0.5 + 0.28 * w1 + 0.22 * w2;
    vec3 col = paletteGrad(t + u_barPhase * 0.25);
    float sheen = smoothstep(0.35, 0.95, 0.5 + 0.5 * sin((p.x + p.y) * 5.0 - ft * 2.0));
    col += u_color3 * sheen * (0.14 + u_vocalMid * 0.35);
    return col * (0.55 + u_intensity * 0.45 + u_kickEnv * 0.32);
}

// 1. BLACKOUT — Deep atmospheric stage floor with faint breathing embers
vec3 blackout(vec2 uv) {
    float fog = noise(uv * 4.0 + vec2(u_flowTime * 0.15, -u_flowTime * 0.1));
    return u_color4 * (0.06 + fog * 0.08) + u_color1 * (u_beatPulse * 0.04 * (1.0 - length(uv - 0.5)));
}

// 2. WHITEOUT — Blinding stadium floodlight flash with subtle warm/cool rim
vec3 whiteout(vec2 uv) {
    float vignette = 1.0 - length(uv - 0.5) * 0.35;
    vec3 flash = mix(u_color3, vec3(1.0), 0.72 + u_beatPulse * 0.28);
    return flash * vignette;
}

// 3. PULSE_WALL — Concentric kinetic energy waves radiating forward cleanly
vec3 pulseWall(vec2 uv) {
    vec2 p = aspectUv(uv);
    float r = length(p);
    float freq = 10.0 + u_varDensity * 6.0;
    float wave = pow(0.5 + 0.5 * sin(r * freq - u_bassFlowTime * 5.5), 3.0);
    float core = exp(-r * (2.6 - u_kickEnv * 1.1));
    vec3 col = mix(u_color4 * 0.25, u_color1, wave * (0.55 + u_intensity * 0.45));
    col += u_color2 * core * (0.55 + u_kickEnv * 0.85);
    col += u_color3 * wave * u_snareEnv * 0.55;
    return col;
}

// 4. LIGHT_BREATHING — Soft breathing volumetric stage haze
vec3 lightBreathing(vec2 uv) {
    vec2 p = aspectUv(uv);
    float breath = 0.5 + 0.5 * sin(u_flowTime * 1.4 * u_varSpeed);
    float radial = exp(-length(p * vec2(0.85, 1.25)) * (1.8 - breath * 0.7));
    float silk = noise(uv * 3.5 + vec2(0.0, -u_flowTime * 0.25));
    vec3 col = mix(u_color4 * 0.35, u_color2 * 0.75, uv.y * 0.65 + silk * 0.2);
    col += u_color1 * radial * (0.5 + u_intensity * 0.55 + u_kickEnv * 0.35);
    col += u_color3 * radial * u_vocalMid * 0.32;
    return col;
}

// 5. COMPRESSION — Cinematic letterbox squeeze + glowing slit core
vec3 compression(vec2 uv) {
    vec2 p = rotate2d(uv - 0.5, u_varAngle * 0.14);
    float dist = abs(p.y) * 2.0;
    float aperture = clamp(0.75 - u_intensity * 0.48 - u_kickEnv * 0.2, 0.1, 0.85);
    float mask = 1.0 - smoothstep(aperture * 0.85, aperture + 0.08, dist);
    float slitGlow = exp(-abs(dist - aperture) * 18.0);
    vec3 inner = mix(u_color1, u_color2, fract(uv.x + u_flowTime * 0.18));
    vec3 col = mix(u_color4 * 0.16, inner, mask);
    col += u_color3 * slitGlow * (0.7 + u_snareEnv * 0.8);
    return col;
}

// 6. SCREEN_EXPANSION — Multi-layered expanding shockwave frames
vec3 screenExpansion(vec2 uv) {
    vec2 p = abs(uv - 0.5) * 2.0;
    float d = max(p.x, p.y);
    float phase1 = fract(u_bassFlowTime * 0.45);
    float phase2 = fract(phase1 + 0.5);
    float ring1 = exp(-abs(d - phase1 * 1.35) * 22.0) * (1.0 - phase1);
    float ring2 = exp(-abs(d - phase2 * 1.35) * 22.0) * (1.0 - phase2);
    vec3 bg = mix(u_color4 * 0.22, u_color1 * 0.45, (1.0 - d) * (0.4 + u_intensity * 0.6));
    return bg + u_color2 * ring1 * 1.1 + u_color3 * ring2 * (0.8 + u_kickEnv * 0.7);
}

// 7. SCREEN_COLLAPSE — Dramatic inward closing aperture & halo
vec3 screenCollapse(vec2 uv) {
    vec2 p = abs(uv - 0.5) * 2.0;
    float d = max(p.x, p.y);
    float size = 1.05 - fract(u_flowTime * 0.55) * 0.9;
    float inside = 1.0 - smoothstep(size - 0.06, size + 0.06, d);
    float rim = exp(-abs(d - size) * 26.0);
    vec3 col = mix(u_color4 * 0.12, mix(u_color2, u_color1, uv.y), inside);
    col += u_color3 * rim * (0.75 + u_beatPulse * 0.6);
    return col;
}

// 8. HORIZON_GLOW — Atmospheric stadium horizon sunbeams
vec3 horizonGlow(vec2 uv) {
    float horizonY = 0.48 + sin(u_flowTime * 0.45) * 0.06;
    float dy = abs(uv.y - horizonY);
    float beam = exp(-dy * (5.5 - u_kickEnv * 2.2));
    float rays = 0.5 + 0.5 * sin(uv.x * 16.0 + u_flowTime * 1.6);
    vec3 sky = mix(u_color4 * 0.2, u_color2 * 0.4, 1.0 - uv.y);
    vec3 horizon = mix(u_color1, u_color3, beam);
    return sky + horizon * beam * (0.65 + u_intensity * 0.55 + rays * u_vocalMid * 0.28);
}

// 9. HORIZON_BREAK — High-voltage split horizon tearing open on bass
vec3 horizonBreak(vec2 uv) {
    vec2 p = uv * 2.0 - 1.0;
    float gap = 0.08 + u_kickEnv * 0.34 + u_intensity * 0.15;
    float tear = (noise(vec2(p.x * 9.0, u_flowTime * 6.0)) - 0.5) * 0.14 * (0.3 + u_snareEnv);
    float d = abs(p.y + tear);
    float core = 1.0 - smoothstep(gap * 0.5, gap + 0.04, d);
    float halo = exp(-d * 7.0);
    vec3 bg = u_color4 * 0.15 + u_color2 * halo * 0.45;
    vec3 coreCol = mix(u_color1, u_color3, smoothstep(0.0, 1.0, abs(p.x)));
    return mix(bg, coreCol * (1.0 + u_beatPulse * 0.6), core);
}

// 10. FRACTURE — Soft layered cinema prism ribbons sliding smoothly
vec3 fractureField(vec2 uv) {
    vec2 p = aspectUv(uv);
    float ft = u_flowTime * 0.7 * u_varSpeed;
    float w1 = fbm(p * 2.1 + vec2(ft * 0.4, -ft * 0.25));
    float w2 = fbm(p * 3.4 - vec2(ft * 0.3, w1));
    float ribbon = smoothstep(0.28, 0.75, sin(p.y * 5.0 + w1 * 3.8 + ft * 0.5) * 0.5 + 0.5);
    vec3 col = mix(u_color4 * 0.2, mix(u_color1, u_color2, w2), ribbon);
    col += u_color3 * pow(w2, 3.0) * (0.28 + u_snareEnv * 0.45);
    return col * (0.62 + u_intensity * 0.45 + u_kickEnv * 0.22);
}

// 11. ASCENSION_FIELD — Uplifting rising ribbons of concert light
vec3 ascensionField(vec2 uv) {
    float ft = u_flowTime * 2.2 * u_varSpeed;
    float waveX = uv.x + sin(uv.y * 4.0 - ft * 0.7) * 0.08;
    float bands = pow(0.5 + 0.5 * sin(uv.y * (14.0 + u_varDensity * 6.0) - ft), 3.0);
    float pillars = pow(0.5 + 0.5 * sin(waveX * 12.0), 2.0);
    vec3 grad = mix(u_color4 * 0.3, u_color2 * 0.75, 1.0 - uv.y);
    return grad + u_color1 * bands * (0.45 + u_intensity * 0.55) + u_color3 * pillars * bands * (0.3 + u_kickEnv * 0.6);
}

// 12. NEGATIVE_SPACE — Tension blackout ring with razor-sharp silhouette halo
vec3 negativeSpace(vec2 uv) {
    vec2 p = aspectUv(uv);
    float r = length(p);
    float radius = 0.26 + u_kickEnv * 0.1;
    float ring = exp(-abs(r - radius) * 32.0);
    float outside = smoothstep(radius, radius + 0.03, r);
    vec3 col = mix(u_color4 * 0.04, mix(u_color1, u_color2, uv.y) * 0.35, 1.0 - outside);
    col += u_color3 * ring * (0.9 + u_beatPulse * 0.8);
    return col;
}

// 13. SILHOUETTE — High-contrast backlit stage rim for vocal focus
vec3 silhouette(vec2 uv) {
    vec2 p = aspectUv(uv);
    float back = exp(-length(p * vec2(0.75, 1.1)) * 1.9);
    float rim = smoothstep(0.28, 0.92, length(p));
    vec3 col = mix(u_color4 * 0.14, mix(u_color1, u_color2, uv.x), back * (0.6 + u_intensity * 0.5));
    col += u_color3 * rim * u_vocalMid * 0.38;
    return col;
}

// 14. RELEASE — Warm euphoric cool-down sweep
vec3 releaseField(vec2 uv) {
    vec2 p = rotate2d(uv - 0.5, u_flowTime * 0.15);
    vec3 col = mix(u_color1, u_color2, smoothstep(-0.5, 0.5, p.y));
    col = mix(col, u_color3, 0.25 + 0.25 * sin(u_flowTime * 0.9 + p.x * 3.0));
    return col * (0.48 + u_intensity * 0.45 + u_beatPulse * 0.25);
}

// 15. TENSION_HOLD — Suspenseful pulsing horizontal radar & dark ember core
vec3 tensionHold(vec2 uv) {
    float pulse = 0.35 + 0.65 * (0.5 + 0.5 * sin(u_flowTime * 4.5));
    float bar = exp(-abs(uv.y - fract(u_flowTime * 0.7)) * 28.0);
    vec3 col = u_color4 * 0.16 + u_color1 * pulse * (0.28 + u_intensity * 0.35);
    col += u_color3 * bar * (0.45 + u_snareEnv * 0.6);
    return col;
}

// 16. DIGITAL_SUNRISE — Layered warm/neon dawn arc across lower horizon
vec3 digitalSunrise(vec2 uv) {
    vec2 p = aspectUv(uv - vec2(0.0, -0.18));
    float r = length(p);
    float sun = 1.0 - smoothstep(0.22, 0.26 + u_kickEnv * 0.08, r);
    float glow = exp(-r * 2.8);
    float scan = smoothstep(0.2, 0.8, sin(uv.y * 90.0) * 0.5 + 0.5);
    vec3 sky = mix(u_color4 * 0.25, u_color2 * 0.65, 1.0 - uv.y);
    vec3 sunCol = mix(u_color1, u_color3, 1.0 - uv.y);
    return sky + sunCol * (glow * 0.8 + sun * scan * 0.75) * (0.6 + u_intensity * 0.5);
}

// 17. OPEN_FIELD — Sweeping sky-panoramic stage wash
vec3 openField(vec2 uv) {
    vec2 ruv = rotate2d(uv - 0.5, u_varAngle + u_flowTime * 0.08) + 0.5;
    vec3 col = paletteGrad(ruv.x * 0.55 + ruv.y * 0.35 + u_flowTime * 0.04);
    float mist = noise(uv * 3.2 + vec2(u_flowTime * 0.2, 0.0));
    return col * (0.58 + u_intensity * 0.4 + mist * 0.22 + u_beatPulse * 0.25);
}

// 18. SHADOW_FIELD — Moody volumetric drifting spotlights in darkness
vec3 shadowField(vec2 uv) {
    float n1 = noise(uv * 3.5 + vec2(u_flowTime * 0.25, -u_flowTime * 0.18));
    float n2 = noise(uv * 6.0 - vec2(u_flowTime * 0.3, u_flowTime * 0.2));
    float plume = smoothstep(0.32, 0.85, n1 * 0.65 + n2 * 0.35);
    return u_color4 * 0.18 + mix(u_color1, u_color2, plume) * plume * (0.45 + u_intensity * 0.65 + u_kickEnv * 0.3);
}

// 19. DARK_VOID — Deep obsidian vignette with subtle vocal heart glow
vec3 darkVoid(vec2 uv) {
    vec2 p = aspectUv(uv);
    float glow = exp(-length(p) * (3.2 - u_vocalMid * 1.2));
    return u_color4 * 0.14 + u_color1 * glow * (0.25 + u_intensity * 0.4 + u_beatPulse * 0.28);
}

// 20. PLASMA_RIBBONS — Flowing silk light ribbons twisting across stage
vec3 plasmaRibbons(vec2 uv) {
    vec2 p = aspectUv(uv);
    float ft = u_flowTime * 1.4 * u_varSpeed;
    vec3 col = u_color4 * 0.18;
    for (int i = 0; i < 4; i++) {
        float fi = float(i);
        float yOff = sin(p.x * (2.2 + fi * 0.7) + ft * (0.8 + fi * 0.2) + fi * 1.4) * (0.22 + u_vocalMid * 0.12);
        float dist = abs(p.y - yOff);
        float ribbon = exp(-dist * (16.0 - u_kickEnv * 6.0));
        vec3 rc = (i == 0 || i == 2) ? u_color1 : u_color2;
        col += rc * ribbon * (0.55 + u_intensity * 0.45);
        col += u_color3 * exp(-dist * 45.0) * (0.4 + u_beatPulse * 0.6);
    }
    return col;
}

// 21. PRISM_CAUSTICS — Shimmering optical water/crystal light caustics
vec3 prismCaustics(vec2 uv) {
    vec2 p = aspectUv(uv) * (2.6 + u_varDensity);
    float ft = u_flowTime * 0.85;
    float a = sin(p.x + sin(p.y * 1.4 + ft)) + cos(p.y + cos(p.x * 1.3 - ft * 0.8));
    float b = sin(p.x * 1.7 - ft * 0.6 + cos(p.y * 1.9 + ft));
    float caustic = pow(1.0 - saturate(abs(a + b) * 0.35), 4.0);
    vec3 col = mix(u_color4 * 0.25, u_color1 * 0.75, 0.5 + 0.5 * sin(a));
    col += mix(u_color2, u_color3, caustic) * caustic * (0.85 + u_snareEnv * 0.75 + u_kickEnv * 0.5);
    return col;
}

// 22. CONCERT_BLINDERS — 8-pod stadium LED blinder bank firing on kick & snare!
vec3 concertBlinders(vec2 uv) {
    vec3 col = u_color4 * 0.15;
    for (int r = 0; r < 2; r++) {
        for (int c = 0; c < 4; c++) {
            vec2 center = vec2((float(c) + 0.5) / 4.0, (float(r) + 0.5) / 2.0);
            vec2 d = (uv - center) * vec2(u_resolution.x / max(1.0, u_resolution.y), 1.0);
            float dist = length(d);
            float idx = float(r * 4 + c);
            float chase = 0.5 + 0.5 * sin(u_barPhase * 6.28318 + idx * 0.85);
            float fire = saturate(0.2 + chase * 0.45 + u_kickEnv * 0.85 + ((r == 0) ? u_snareEnv * 0.6 : 0.0));
            float lamp = exp(-dist * 7.5);
            float hotspot = exp(-dist * 24.0);
            vec3 lampCol = (mod(idx, 2.0) < 0.5) ? u_color1 : u_color2;
            col += lampCol * lamp * fire * 0.75 + u_color3 * hotspot * fire * 0.85;
        }
    }
    return col;
}

// 23. VELOCITY_STREAKS — High-speed cinema warp-streak light curtains
vec3 velocityStreaks(vec2 uv) {
    vec2 p = aspectUv(uv);
    float angle = atan(p.y, p.x) + u_varAngle;
    float r = length(p);
    float rays = pow(0.5 + 0.5 * sin(angle * (18.0 + u_varDensity * 8.0) + sin(u_flowTime * 0.6) * 2.0), 5.0);
    float radial = smoothstep(0.06, 0.9, r) * (0.5 + 0.5 * sin(r * 10.0 - u_bassFlowTime * 5.0));
    vec3 col = u_color4 * 0.14;
    col += mix(u_color1, u_color2, fract(angle / 6.28318 + u_flowTime * 0.1)) * rays * radial * (0.8 + u_kickEnv * 1.1);
    col += u_color3 * exp(-r * 4.5) * (0.4 + u_beatPulse * 0.6);
    return col;
}

// 24. MOLTEN_GOLD — Liquid metallic interference ridges flowing smoothly
vec3 moltenGold(vec2 uv) {
    vec2 p = aspectUv(uv) * 2.4;
    float ft = u_flowTime * 0.75;
    float v = sin(p.x * 2.1 + ft) + sin(p.y * 2.3 - ft * 0.8) + sin((p.x + p.y) * 1.8 + ft * 0.5);
    float ridge = pow(1.0 - abs(sin(v * 1.7)), 6.0);
    vec3 base = mix(u_color4 * 0.25, u_color2 * 0.65, saturate(v * 0.25 + 0.5));
    return base + mix(u_color1, u_color3, ridge) * ridge * (0.85 + u_kickEnv * 0.75);
}

// 25. STADIUM_STROBE_SHUTTER — Soft feathered luminous horizon drapes
vec3 stadiumStrobeShutter(vec2 uv) {
    vec2 p = aspectUv(uv);
    float ft = u_flowTime * 0.85 * u_varSpeed;
    float n = fbm(vec2(p.x * 2.4 + ft * 0.3, p.y * 1.4 - ft * 0.2));
    float curtain = smoothstep(0.25, 0.88, sin(p.x * 4.5 + n * 3.5 + u_barPhase * 6.28318) * 0.5 + 0.5);
    vec3 col = mix(u_color4 * 0.14, mix(u_color1, u_color2, n), curtain);
    col += u_color3 * pow(curtain, 3.0) * (0.25 + u_snareEnv * 0.65 + u_kickEnv * 0.45);
    return col * (0.65 + u_intensity * 0.45);
}

// 26. AURORA_CURTAIN — Domain-warped folded concert aurora silk
vec3 auroraCurtain(vec2 uv) {
    float ft = u_flowTime * 0.55 * u_varSpeed;
    float n1 = fbm(vec2(uv.x * 2.4 + ft * 0.2, uv.y * 1.5 - ft * 0.15));
    float fold = sin(uv.x * 5.2 + n1 * 3.2 + ft * 0.6);
    float curtain = exp(-abs(uv.y - (0.5 + fold * 0.16)) * (3.6 - u_vocalMid * 1.2));
    vec3 sky = mix(u_color4 * 0.16, u_color2 * 0.36, 1.0 - uv.y);
    return sky + mix(u_color1, u_color3, n1 * 0.6) * curtain * (0.72 + u_intensity * 0.42 + u_kickEnv * 0.28);
}

// 27. CHROMA_WAVE_INTERFERENCE — Velvet iridescent pearl interference
vec3 chromaWaveInterference(vec2 uv) {
    vec2 p = aspectUv(uv);
    float ft = u_flowTime * 0.5 * u_varSpeed;
    float w1 = fbm(p * 1.9 + vec2(ft * 0.25, -ft * 0.18));
    float w2 = fbm(p * 2.3 - vec2(w1 * 1.4, ft * 0.22));
    vec3 col = mix(u_color4 * 0.16, paletteGrad(w1 * 0.7 + w2 * 0.5 + u_barPhase * 0.2), 0.75 + u_intensity * 0.25);
    col += u_color3 * pow(w2, 3.2) * (0.25 + u_kickEnv * 0.55);
    return col;
}

// 28. LASER_HAZE_CHAMBER — Deep Volumetric Stage Fog & Soft Haze Plumes
vec3 laserHazeChamber(vec2 uv) {
    vec2 p = aspectUv(uv);
    float ft = u_flowTime * 0.55 * u_varSpeed;
    float haze = fbm(p * 2.2 + vec2(ft * 0.28, -ft * 0.16));
    float core = exp(-length(p * vec2(0.75, 1.25)) * (1.85 - u_kickEnv * 0.5));
    vec3 col = mix(u_color4 * 0.15, mix(u_color1, u_color2, haze), haze * 0.85);
    col += u_color3 * core * haze * (0.35 + u_intensity * 0.55 + u_beatPulse * 0.35);
    return col;
}

// 29. NEON_HEARTBEAT_GRID — Fluid Bioluminescent Pulse Mesh (no rigid grid)
vec3 neonHeartbeatGrid(vec2 uv) {
    vec2 p = aspectUv(uv);
    float ft = u_bassFlowTime * 0.65 * u_varSpeed;
    float f = fbm(p * 2.8 + vec2(ft * 0.3, -ft * 0.2));
    float swell = exp(-length(p * (1.1 + f * 0.5)) * (2.2 - u_kickEnv * 0.9));
    vec3 col = mix(u_color4 * 0.14, mix(u_color1, u_color2, f), swell + f * 0.35);
    col += u_color3 * pow(swell, 2.0) * (0.35 + u_beatPulse * 0.65);
    return col;
}

// 30. ECLIPSE_CORONA — Glowing solar eclipse ring expanding softly
vec3 eclipseCorona(vec2 uv) {
    vec2 p = aspectUv(uv);
    float r = length(p);
    float rad = 0.27 + u_kickEnv * 0.04;
    float ang = atan(p.y, p.x);
    float flare = fbm(vec2(cos(ang) * 2.2, sin(ang) * 2.2 + u_flowTime * 0.45)) * (0.08 + u_vocalMid * 0.1);
    float corona = exp(-abs(r - (rad + flare)) * 14.0);
    float inside = 1.0 - smoothstep(rad - 0.02, rad + 0.02, r);
    vec3 col = u_color4 * 0.12 + mix(u_color1, u_color2, 0.5 + 0.5 * sin(ang + u_flowTime * 0.4)) * corona * (0.9 + u_intensity * 0.45);
    col += u_color3 * exp(-abs(r - rad) * 36.0) * (0.45 + u_beatPulse * 0.55);
    return col * (1.0 - inside * 0.9);
}

// 31. LIQUID_INK_BLOOM — Soft painterly silk blooms drifting seamlessly
vec3 liquidInkBloom(vec2 uv) {
    vec2 p = uv * 2.2;
    float ft = u_flowTime * 0.3 * u_varSpeed;
    float n1 = fbm(p + vec2(ft * 0.5, -ft * 0.35));
    float n2 = fbm(p * 1.4 - vec2(ft * 0.4, n1));
    vec3 col = mix(u_color4 * 0.24, u_color1 * 0.85, smoothstep(0.2, 0.8, n1));
    col = mix(col, u_color2 * 0.9, smoothstep(0.3, 0.85, n2));
    col += u_color3 * pow(n2, 3.0) * (0.28 + u_vocalMid * 0.38 + u_beatPulse * 0.2);
    return col;
}

// 32. CYBER_SCANLINES — Smooth Anamorphic Atmospheric Bands
vec3 cyberScanlines(vec2 uv) {
    vec2 p = aspectUv(uv);
    float ft = u_flowTime * 0.5 * u_varSpeed;
    float cloud = fbm(p * 2.4 + vec2(ft * 0.4, -ft * 0.2));
    float band1 = exp(-abs(uv.y - (0.35 + sin(ft * 0.8) * 0.18)) * 7.5);
    float band2 = exp(-abs(uv.y - (0.65 - cos(ft * 0.7) * 0.18)) * 9.0);
    vec3 col = u_color4 * 0.14 + u_color1 * band1 * (0.55 + cloud * 0.5 + u_kickEnv * 0.45);
    col += u_color2 * band2 * (0.5 + u_snareEnv * 0.55);
    return col;
}

// 33. DIAMOND_SHUTTER — Soft Radial Iridescent Vignette Waves
vec3 diamondShutter(vec2 uv) {
    vec2 p = aspectUv(uv);
    float ft = u_bassFlowTime * 0.7 * u_varSpeed;
    float n = fbm(p * 2.0 + vec2(ft * 0.2, -ft * 0.2));
    float r = length(p * vec2(0.85, 1.15)) + n * 0.18;
    float ripple = pow(0.5 + 0.5 * sin(r * 10.0 - ft * 3.0), 2.5);
    vec3 col = u_color4 * 0.14 + mix(u_color1, u_color2, n) * ripple * (0.6 + u_intensity * 0.45);
    return col + u_color3 * exp(-r * 3.4) * (0.35 + u_beatPulse * 0.65);
}

// 34. SOLAR_FLARE_CINEMA — Warm Anamorphic Lens Bokeh & Sunset Silk
vec3 solarFlareCinema(vec2 uv) {
    vec2 p = aspectUv(uv);
    float n = fbm(p * 1.8 + vec2(u_flowTime * 0.18, 0.0));
    float core = exp(-length(p * vec2(0.6, 1.4)) * 2.6);
    float streak = exp(-abs(p.y) * (15.0 - u_kickEnv * 6.0)) * exp(-abs(p.x) * 1.0);
    vec3 col = u_color4 * 0.16 + u_color2 * core * (0.7 + n * 0.35 + u_intensity * 0.3);
    col += u_color1 * streak * (0.75 + u_snareEnv * 0.6);
    col += u_color3 * streak * 0.4 * (0.5 + u_beatPulse * 0.5);
    return col;
}

// 35. HYPER_PULSE_CORE — Smooth Deep Shockwave Horizon (Zero cross-saber lines)
vec3 hyperPulseCore(vec2 uv) {
    vec2 p = aspectUv(uv);
    float n = fbm(p * 2.4 + vec2(u_flowTime * 0.4, -u_flowTime * 0.3));
    float r = length(p) + n * 0.12;
    float core = exp(-r * (3.2 - u_kickEnv * 1.4));
    float ring = exp(-abs(r - (0.24 + u_kickEnv * 0.26)) * 12.0);
    vec3 col = u_color4 * 0.12 + mix(u_color1, u_color2, n) * core * (0.75 + u_intensity * 0.45);
    col += u_color3 * ring * (0.65 + u_snareEnv * 0.7 + u_beatPulse * 0.4);
    return col;
}

vec3 getFieldState(int stateId, vec2 uv) {
    switch (stateId) {
        case 0: return colorWash(uv);
        case 1: return blackout(uv);
        case 2: return whiteout(uv);
        case 3: return pulseWall(uv);
        case 4: return lightBreathing(uv);
        case 5: return compression(uv);
        case 6: return screenExpansion(uv);
        case 7: return screenCollapse(uv);
        case 8: return horizonGlow(uv);
        case 9: return horizonBreak(uv);
        case 10: return fractureField(uv);
        case 11: return ascensionField(uv);
        case 12: return negativeSpace(uv);
        case 13: return silhouette(uv);
        case 14: return releaseField(uv);
        case 15: return tensionHold(uv);
        case 16: return digitalSunrise(uv);
        case 17: return openField(uv);
        case 18: return shadowField(uv);
        case 19: return darkVoid(uv);
        case 20: return plasmaRibbons(uv);
        case 21: return prismCaustics(uv);
        case 22: return concertBlinders(uv);
        case 23: return velocityStreaks(uv);
        case 24: return moltenGold(uv);
        case 25: return stadiumStrobeShutter(uv);
        case 26: return auroraCurtain(uv);
        case 27: return chromaWaveInterference(uv);
        case 28: return laserHazeChamber(uv);
        case 29: return neonHeartbeatGrid(uv);
        case 30: return eclipseCorona(uv);
        case 31: return liquidInkBloom(uv);
        case 32: return cyberScanlines(uv);
        case 33: return diamondShutter(uv);
        case 34: return solarFlareCinema(uv);
        case 35: return hyperPulseCore(uv);
        default: return colorWash(uv);
    }
}

void main() {
    vec2 uv = v_uv;

    // 50% GPU Fragment Optimization: single-branch evaluation on steady state, double-branch smooth mix on transition
    vec3 color;
    if (u_transitionProgress >= 0.999 || u_prevFieldState == u_fieldState) {
        color = getFieldState(u_fieldState, uv);
    } else {
        vec3 colorA = getFieldState(u_prevFieldState, uv);
        vec3 colorB = getFieldState(u_fieldState, uv);
        color = mix(colorA, colorB, smoothstep(0.0, 1.0, saturate(u_transitionProgress)));
    }

    // Native GPU volumetric atmosphere (Soft Cinema Bokeh / Sunbeams / Volumetric Rays / Anamorphic Flares)
    color += computeAtmosphere(uv, u_atmosphereMode);

    if (u_lyricAccent > 0.01) {
        float edgeGlow = smoothstep(0.22, 0.96, length(uv - 0.5) * 1.4);
        color += u_color3 * edgeGlow * u_lyricAccent * 0.24;
    }

    if (u_centerDim > 0.001) {
        vec2 cp = (v_uv - 0.5) * vec2(1.15, 1.65);
        float centerMask = exp(-dot(cp, cp) * 2.6);
        color *= 1.0 - u_centerDim * centerMask;
    }

    float grain = (hash(gl_FragCoord.xy + vec2(fract(u_time * 137.0))) - 0.5) * 2.0;
    color += grain * (0.014 + u_grainAmount * 0.06);
    color = clamp(color, 0.0, 1.0);
    fragColor = vec4(color, 1.0);
}
`

export class FieldRenderer {
  constructor(canvas) {
    this._canvas = canvas
    this._gl = null
    this._program = null
    this._vao = null
    this._uniformLocations = {}
    this._initialized = false
  }

  init() {
    const gl = this._canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false
    })

    if (!gl) {
      console.error('[FieldRenderer] WebGL2 not available')
      return false
    }

    this._gl = gl

    const vertShader = this._compileShader(gl.VERTEX_SHADER, VERT_SRC)
    const fragShader = this._compileShader(gl.FRAGMENT_SHADER, FRAG_SRC)
    if (!vertShader || !fragShader) return false

    this._program = gl.createProgram()
    gl.attachShader(this._program, vertShader)
    gl.attachShader(this._program, fragShader)
    gl.linkProgram(this._program)

    if (!gl.getProgramParameter(this._program, gl.LINK_STATUS)) {
      console.error('[FieldRenderer] Program link error:', gl.getProgramInfoLog(this._program))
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
      'u_time',
      'u_flowTime',
      'u_bassFlowTime',
      'u_resolution',
      'u_intensity',
      'u_subBass',
      'u_bass',
      'u_mid',
      'u_vocalMid',
      'u_treble',
      'u_rms',
      'u_beatPhase',
      'u_barPhase',
      'u_beatPulse',
      'u_kickEnv',
      'u_snareEnv',
      'u_spectralCentroid',
      'u_spectralFlux',
      'u_lyricAccent',
      'u_centerDim',
      'u_atmosphereMode',
      'u_varSpeed',
      'u_varAngle',
      'u_varDensity',
      'u_color1',
      'u_color2',
      'u_color3',
      'u_color4',
      'u_grainAmount',
      'u_fieldState',
      'u_prevFieldState',
      'u_transitionProgress'
    ]
    for (const name of uniforms) {
      this._uniformLocations[name] = gl.getUniformLocation(this._program, name)
    }

    this._initialized = true
    return true
  }

  get gl() {
    return this._gl
  }

  resize(width, height) {
    if (!this._gl) return
    const scale = Math.min(window.devicePixelRatio || 1, 1.25)
    const rw = Math.max(1, Math.round(width * scale))
    const rh = Math.max(1, Math.round(height * scale))
    this._canvas.width = rw
    this._canvas.height = rh
    this._gl.viewport(0, 0, rw, rh)
  }

  render(state, time) {
    if (!this._initialized) return
    const gl = this._gl
    const loc = this._uniformLocations

    gl.useProgram(this._program)

    gl.uniform1f(loc.u_time, time)
    gl.uniform1f(loc.u_flowTime, state.flowTime || time)
    gl.uniform1f(loc.u_bassFlowTime, state.bassFlowTime || time)
    gl.uniform2f(loc.u_resolution, this._canvas.width, this._canvas.height)
    gl.uniform1f(loc.u_intensity, state.intensity || 0)
    gl.uniform1f(loc.u_subBass, state.smoothSubBass ?? state.normSubBass ?? 0)
    gl.uniform1f(loc.u_bass, state.smoothBass ?? state.normBass ?? 0)
    gl.uniform1f(loc.u_mid, state.smoothMid ?? state.normMid ?? 0)
    gl.uniform1f(loc.u_vocalMid, state.smoothVocal ?? state.normVocalMid ?? 0)
    gl.uniform1f(loc.u_treble, state.smoothTreble ?? state.normTreble ?? 0)
    gl.uniform1f(loc.u_rms, state.normRms || 0)
    gl.uniform1f(loc.u_beatPhase, state.beatPhase || 0)
    gl.uniform1f(loc.u_barPhase, state.barPhase || 0)
    gl.uniform1f(loc.u_beatPulse, state.beatPulse || 0)
    gl.uniform1f(loc.u_kickEnv, state.kickEnv || 0)
    gl.uniform1f(loc.u_snareEnv, state.snareEnv || 0)
    gl.uniform1f(loc.u_spectralCentroid, state.spectralCentroid || 0)
    gl.uniform1f(loc.u_spectralFlux, state.normFlux || 0)
    gl.uniform1f(loc.u_lyricAccent, state.lyricAccent || 0)
    gl.uniform1f(loc.u_centerDim, state.centerDim || 0)
    gl.uniform1f(loc.u_atmosphereMode, state.atmosphereMode ?? 1)

    const v = state.variation || {}
    gl.uniform1f(loc.u_varSpeed, v.speed || 1.0)
    gl.uniform1f(loc.u_varAngle, v.angle || 0.0)
    gl.uniform1f(loc.u_varDensity, v.density || 1.0)
    gl.uniform1f(loc.u_grainAmount, state.postFx?.grainAmount ?? 0.045)

    let stateId = FIELD_STATE_NAMES.indexOf(state.fieldState)
    if (stateId === -1) stateId = 0

    let prevStateId = FIELD_STATE_NAMES.indexOf(state.prevFieldState)
    if (prevStateId === -1) prevStateId = stateId

    gl.uniform1i(loc.u_fieldState, stateId)
    gl.uniform1i(loc.u_prevFieldState, prevStateId)
    gl.uniform1f(
      loc.u_transitionProgress,
      state.transitionProgress !== undefined ? state.transitionProgress : 1.0
    )

    const p = state.palette
    gl.uniform3fv(loc.u_color1, p[0])
    gl.uniform3fv(loc.u_color2, p[1])
    gl.uniform3fv(loc.u_color3, p[2])
    gl.uniform3fv(loc.u_color4, p[3])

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
      const typeStr = type === gl.VERTEX_SHADER ? 'vertex' : 'fragment'
      console.error(`[FieldRenderer] ${typeStr} shader compile error:`, gl.getShaderInfoLog(shader))
      gl.deleteShader(shader)
      return null
    }
    return shader
  }

  destroy() {
    if (this._gl && this._program) {
      this._gl.deleteProgram(this._program)
    }
    this._initialized = false
  }
}
