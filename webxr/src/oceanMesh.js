import * as THREE from 'three';

const OCEAN_VERTEX_SHADER = /* glsl */ `
uniform float u_time;
uniform float u_break_dir;
uniform float u_base_height;
uniform float u_steepness;
uniform float u_wave_speed;
uniform float u_set_period;
uniform float u_wave_spacing;
uniform float u_z_spawn;
uniform float u_z_fade_out;
uniform vec2 u_reef_origin;
uniform float u_reef_slope;
uniform vec3 u_swell_amps;

varying vec3 v_world_pos;
varying vec3 v_world_normal;
varying float v_foam;
varying float v_face_energy;
varying float v_wave_height;

struct OceanEval {
  vec3 pos;
  float foam;
  float face_energy;
};

OceanEval evaluate_ocean_3d(float world_x, float world_z, float t) {
  float bx = world_x * u_break_dir;
  float steep = max(u_steepness, 0.8);
  float size_stretch = clamp(u_base_height / 2.5, 0.78, 1.75);

  float ph1 = world_z * 0.088 + bx * 0.020 - t * 0.78;
  float ph2 = world_z * 0.158 - bx * 0.075 - t * 1.14;
  float ph3 = world_z * 0.255 + bx * 0.120 + t * 1.42;
  float h =
    sin(ph1) * u_swell_amps.x +
    sin(ph2) * u_swell_amps.y +
    sin(ph3) * u_swell_amps.z;

  float dz_total = 0.0;
  float foam = 0.0;
  float face_energy = 0.0;

  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float age = mod(t - fi * u_wave_spacing, u_set_period);
    float z_crest = u_z_spawn + age * u_wave_speed;

    float crest_wobble = sin(bx * 0.048 - t * 0.36 + fi * 1.8) * 0.65;
    float wrap_offset = clamp((bx - (u_reef_origin.x - 10.0)) * 0.042, -4.5, 4.5) + crest_wobble;
    float local_z_crest = z_crest - wrap_offset;
    float u = world_z - local_z_crest;

    if (u < -68.0 || u > 58.0) {
      continue;
    }

    float entry_env = smoothstep(u_z_spawn + 6.0, u_z_spawn + 24.0, z_crest);
    float exit_env = 1.0 - smoothstep(u_z_fade_out - 36.0, u_z_fade_out, z_crest);
    float life_env = entry_env * exit_env;
    if (life_env <= 0.001) {
      continue;
    }

    float bx_peel = (u_reef_origin.x - 5.0) - (z_crest - u_reef_origin.y) / u_reef_slope;
    float shoal = smoothstep(-36.0, 12.0, z_crest - u_reef_origin.y);

    float p = bx - bx_peel;
    float crest_spill = smoothstep(-2.8, 8.0, p) * shoal;
    float pocket = exp(-pow((p + 4.8) / (15.5 * size_stretch), 2.0)) * shoal;
    float shoulder_env = smoothstep(-138.0, -18.0, p);

    float section_pulse = 1.0 + 0.09 * sin(bx * 0.085 - t * 0.56 + fi * 2.1) * shoal;
    float line_amp = mix(0.55, 1.0, shoulder_env) * section_pulse;
    line_amp += 0.16 * pocket;
    line_amp = mix(line_amp, 0.82, crest_spill * 0.60);
    float wave_amp = u_base_height * mix(0.52, 1.0, shoal) * line_amp * life_env;

    float w_front = (mix(10.0, 6.8, shoal) * size_stretch) / steep;
    w_front = mix(w_front, (6.2 * size_stretch) / steep, pocket * 0.50);
    float w_back = 15.2 * size_stretch;
    float width = mix(w_back, w_front, smoothstep(-3.4, 3.4, u));

    float crest_bell = exp(-pow(u / width, 2.0));
    float trough_depth = 0.20 * clamp(steep, 0.95, 1.35);
    float trough = -trough_depth * shoal * exp(-pow((u - 1.48 * w_front) / (0.96 * w_front), 2.0));
    float peak_lift = (0.10 * steep) * pocket * exp(-pow((u - 0.26 * size_stretch) / (2.2 * size_stretch / steep), 2.0));
    float face_rib = sin(bx * 0.20 - u * 0.32 + t * 1.25) * 0.042 * crest_bell * shoal;

    h += wave_amp * (crest_bell + trough + peak_lift) + face_rib;
    dz_total += crest_bell * shoal * life_env * 0.42 * clamp(wave_amp / 2.5, 0.5, 1.6);

    float foam_width = (1.42 * size_stretch) / sqrt(steep);
    float top_band = exp(-pow((u - 0.40 * size_stretch / steep) / foam_width, 2.0));
    float spill_foam = smoothstep(-5.2, 2.2, p) * (1.0 - smoothstep(14.0, 38.0, p)) * top_band * shoal * 0.84;
    float trail_lace = crest_spill * exp(-pow((u - 1.10 * size_stretch / steep) / (foam_width * 1.28), 2.0)) * 0.42;
    foam = max(foam, max(spill_foam, trail_lace) * life_env);

    float on_front_face = smoothstep(-1.1, 1.8, u) * (1.0 - smoothstep(w_front * 1.14, w_front * 1.92, u));
    float clean_face = (1.0 - crest_spill * 0.14) * on_front_face * shoal * life_env * line_amp;
    face_energy = max(face_energy, clean_face);
  }

  OceanEval out_eval;
  out_eval.pos = vec3(world_x, h, world_z + dz_total);
  out_eval.foam = clamp(foam, 0.0, 1.0);
  out_eval.face_energy = clamp(face_energy, 0.0, 1.0);
  return out_eval;
}

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  OceanEval center = evaluate_ocean_3d(wp.x, wp.z, u_time);

  const float eps = 0.26;
  vec3 p_xp = evaluate_ocean_3d(wp.x + eps, wp.z, u_time).pos;
  vec3 p_xm = evaluate_ocean_3d(wp.x - eps, wp.z, u_time).pos;
  vec3 p_zp = evaluate_ocean_3d(wp.x, wp.z + eps, u_time).pos;
  vec3 p_zm = evaluate_ocean_3d(wp.x, wp.z - eps, u_time).pos;

  vec3 dPdx = p_xp - p_xm;
  vec3 dPdz = p_zp - p_zm;
  v_world_normal = normalize(cross(dPdz, dPdx));

  v_world_pos = center.pos;
  v_foam = center.foam;
  v_face_energy = center.face_energy;
  v_wave_height = center.pos.y;

  gl_Position = projectionMatrix * viewMatrix * vec4(center.pos, 1.0);
}
`;

// Trade Wind — Luminous Golden-Morning Jade-Aqua Bay Water Shader:
// - Warm golden-morning light shimmering across rhythmic trade-wind corduroy
// - Clear tropical jade-aqua revealing golden sand & emerald reef patches + morning caustics
// - Two-Tone Golden-Morning Sky-Gradient Fresnel Reflections (champagne-gold -> morning cerulean)
const OCEAN_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float u_time;
uniform float u_break_dir;
uniform float u_base_height;
uniform vec2 u_reef_origin;
uniform float u_reef_slope;
uniform sampler2D u_normal_map;
uniform vec3 u_sun_dir;
uniform vec3 u_sun_color;
uniform vec3 u_deep_color;
uniform vec3 u_mid_color;
uniform vec3 u_jade_color;
uniform vec3 u_sky_reflect_color;
uniform vec3 u_sky_zenith_color;
uniform vec3 u_haze_color;

varying vec3 v_world_pos;
varying vec3 v_world_normal;
varying float v_foam;
varying float v_face_energy;
varying float v_wave_height;

vec2 rot2(vec2 p, float c, float s) {
  return vec2(p.x * c - p.y * s, p.x * s + p.y * c);
}

void main() {
  vec3 N = gl_FrontFacing ? normalize(v_world_normal) : -normalize(v_world_normal);
  vec3 L = normalize(u_sun_dir);
  vec3 V = normalize(cameraPosition - v_world_pos);
  vec3 H = normalize(L + V);

  float dist = length(v_world_pos.xz - cameraPosition.xz);
  float detail_fade = 1.0 - smoothstep(55.0, 220.0, dist);

  // 3 rotated seamless ocean normal-map tiles tuned for silky golden-morning trade-wind corduroy
  vec2 p = v_world_pos.xz;
  vec2 uv1 = p * 0.038 + vec2(u_time * 0.012, -u_time * 0.030);
  vec2 uv2 = rot2(p, 0.7986, 0.6018) * 0.080 + vec2(-u_time * 0.018, -u_time * 0.038);
  vec2 uv3 = rot2(p * vec2(1.30, 0.88), 0.8746, -0.4848) * 0.165 + vec2(u_time * 0.020, u_time * 0.085);

  vec3 n1 = texture2D(u_normal_map, uv1).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(u_normal_map, uv2).xyz * 2.0 - 1.0;
  vec3 n3 = texture2D(u_normal_map, uv3).xyz * 2.0 - 1.0;

  vec2 bump_xz = (n1.xy * 0.38 + n2.xy * 0.30 + n3.xy * 0.22 * detail_fade) * (0.34 + 0.28 * detail_fade);
  vec3 N_rip = normalize(N + vec3(bump_xz.x, 0.0, bump_xz.y));

  float ndotl = clamp(dot(N_rip, L), 0.0, 1.0);
  float ndotv = clamp(dot(N_rip, V), 0.0, 1.0);
  float fresnel = 0.022 + 0.978 * pow(1.0 - ndotv, 4.5);

  // --- Clear Tropical Bay Floor: Warm Golden Coral Sand & Emerald Reef Patches ---
  float bx = v_world_pos.x * u_break_dir;
  float bx_shelf = (u_reef_origin.x - 5.0) - (v_world_pos.z - u_reef_origin.y) / u_reef_slope;
  float shelf_mask = smoothstep(-30.0, 12.0, bx - bx_shelf) * smoothstep(-32.0, 18.0, v_world_pos.z - u_reef_origin.y);
  float seabed_depth = mix(12.5, 1.45, shelf_mask) + max(v_wave_height, 0.0) * 0.62;

  vec2 bed_p = p + N_rip.xz * min(seabed_depth * 0.35, 1.6);
  float bed_a = texture2D(u_normal_map, rot2(bed_p, 0.90, 0.44) * 0.046).r;
  float bed_b = texture2D(u_normal_map, rot2(bed_p, 0.60, -0.80) * 0.120).g;
  float reef_mask = smoothstep(0.38, 0.68, bed_a * 0.62 + bed_b * 0.38);

  vec3 sand_col = vec3(0.95, 0.88, 0.68);
  vec3 reef_col = mix(vec3(0.18, 0.38, 0.30), vec3(0.34, 0.30, 0.22), smoothstep(0.30, 0.72, bed_b));
  vec3 seabed_col = mix(sand_col, reef_col, reef_mask * 0.80);

  float caustic_a = abs(n1.x - n2.y);
  float caustic_b = abs(n2.x + n3.y);
  float caustics = pow(clamp(1.0 - min(caustic_a, caustic_b) * 1.45, 0.0, 1.0), 3.6);
  seabed_col += vec3(0.54, 0.68, 0.46) * caustics * (0.48 + 0.52 * detail_fade) * smoothstep(7.5, 1.5, seabed_depth);

  vec3 absorb = exp(-seabed_depth * vec3(0.42, 0.12, 0.10));
  float height_grad = clamp((v_wave_height + 0.55) / max(u_base_height * 1.08, 2.6), 0.0, 1.0);
  vec3 water_body = mix(u_deep_color, u_mid_color, smoothstep(0.05, 0.72, height_grad));
  water_body = mix(water_body, u_jade_color, shelf_mask * 0.48);

  // Luminous sunlit jade-emerald crest translucency
  float back_scatter = pow(clamp(dot(V, -L + N_rip * 0.46), 0.0, 1.0), 2.4);
  float thin_crest = smoothstep(0.22, 0.94, height_grad) * (0.45 + 0.55 * v_face_energy);
  float sss = clamp(thin_crest * (0.64 + 0.56 * back_scatter), 0.0, 1.0);
  water_body = mix(water_body, u_jade_color * 1.18, sss * 0.82);

  float clarity = clamp((1.0 - fresnel) * smoothstep(11.0, 1.3, seabed_depth) * (0.46 + 0.52 * detail_fade), 0.0, 0.85);
  vec3 water_col = mix(water_body, seabed_col * absorb + water_body * (1.0 - absorb) * 0.54, clarity);

  float fluid_tone = (n1.z + n2.z) * 0.5;
  water_col *= (0.79 + 0.29 * ndotl + (fluid_tone - 0.85) * 0.24);

  // Two-Tone Golden-Morning Sky-Gradient Fresnel Reflection
  vec3 R = reflect(-V, N_rip);
  float refl_elev = clamp(R.y, 0.0, 1.0);
  vec3 sky_refl = mix(u_sky_reflect_color, u_sky_zenith_color, pow(refl_elev, 0.52));
  vec3 col = mix(water_col, sky_refl, clamp(fresnel * 0.90, 0.0, 0.88));

  // Warm champagne-gold morning sun shimmer path dancing across the bay
  float spec_broad = pow(clamp(dot(N_rip, H), 0.0, 1.0), 32.0);
  float spec_sparkle = pow(clamp(dot(N_rip, H), 0.0, 1.0), 270.0);
  col += u_sun_color * (spec_broad * 0.34 + spec_sparkle * 1.60 * (0.45 + 0.55 * detail_fade));

  // --- Soft Sun-Kissed Whitewater & Aerated Jade Boil ---
  float foam_pat = clamp(
    (n1.x * 0.34 + n2.y * 0.34 + n3.x * 0.32) * 0.55 + 0.52,
    0.0,
    1.0
  );
  float foam_val = v_foam + (foam_pat - 0.48) * 0.46;

  float aerated = smoothstep(0.16, 0.46, foam_val);
  col = mix(col, vec3(0.48, 0.90, 0.84), aerated * 0.54);

  float foam_core = smoothstep(0.42, 0.62, foam_val);
  float foam_lace = smoothstep(0.62, 0.80, foam_pat) * smoothstep(0.12, 0.42, v_foam) * 0.78;
  float total_foam = clamp(max(foam_core, foam_lace), 0.0, 1.0);
  vec3 foam_lit = mix(vec3(0.90, 0.92, 0.89), vec3(1.00, 0.98, 0.92), 0.45 + 0.55 * ndotl);
  col = mix(col, foam_lit, total_foam);

  float haze = smoothstep(135.0, 278.0, dist);
  col = mix(col, u_haze_color, haze * 0.86);

  gl_FragColor = vec4(clamp(col, 0.02, 1.0), 1.0);
}
`;

export class OceanMesh {
  constructor(waveField, settings) {
    this.waveField = waveField;
    this.settings = settings;
    this.group = new THREE.Group();
    this.gridSegments = 176;
    this.halfExtent = 280.0;
    this.snapStep = 2.0;

    let normalTex = null;
    if (typeof document !== 'undefined') {
      const loader = new THREE.TextureLoader();
      normalTex = loader.load('./ocean-normal.png');
      normalTex.wrapS = THREE.RepeatWrapping;
      normalTex.wrapT = THREE.RepeatWrapping;
      normalTex.minFilter = THREE.LinearMipmapLinearFilter;
      normalTex.magFilter = THREE.LinearFilter;
      normalTex.generateMipmaps = true;
      normalTex.anisotropy = 4;
    }

    this.uniforms = {
      u_time: { value: 0.0 },
      u_break_dir: { value: 1.0 },
      u_base_height: { value: 2.40 },
      u_steepness: { value: 1.06 },
      u_wave_speed: { value: 5.9 },
      u_set_period: { value: 66.0 },
      u_wave_spacing: { value: 13.6 },
      u_z_spawn: { value: -88.0 },
      u_z_fade_out: { value: 242.0 },
      u_reef_origin: { value: new THREE.Vector2(24.0, -14.0) },
      u_reef_slope: { value: 0.66 },
      u_swell_amps: { value: new THREE.Vector3(0.20, 0.12, 0.065) },
      u_normal_map: { value: normalTex },
      // Warm golden-morning sun rising ahead-left over the open Pacific!
      u_sun_dir: { value: new THREE.Vector3(-0.42, 0.24, 0.875).normalize() },
      u_sun_color: { value: new THREE.Color(0xfff0c4) },
      u_deep_color: { value: new THREE.Color(0x06314c) },
      u_mid_color: { value: new THREE.Color(0x0a7c82) },
      u_jade_color: { value: new THREE.Color(0x30d8b6) },
      u_sky_reflect_color: { value: new THREE.Color(0xf8e4c2) },
      u_sky_zenith_color: { value: new THREE.Color(0x2a72b0) },
      u_haze_color: { value: new THREE.Color(0xefe2ca) },
    };

    this._buildMesh();
    this._buildLipSpray();
    this.waveField.bindUniforms(this.uniforms);
  }

  _buildMesh() {
    const n = this.gridSegments;
    const count = (n + 1) * (n + 1);
    const positions = new Float32Array(count * 3);
    const indices = [];

    let ptr = 0;
    for (let iz = 0; iz <= n; iz++) {
      const tz = (iz / n) * 2.0 - 1.0;
      const z = Math.sign(tz) * Math.pow(Math.abs(tz), 1.85) * this.halfExtent;
      for (let ix = 0; ix <= n; ix++) {
        const tx = (ix / n) * 2.0 - 1.0;
        const x = Math.sign(tx) * Math.pow(Math.abs(tx), 1.85) * this.halfExtent;
        positions[ptr++] = x;
        positions[ptr++] = 0.0;
        positions[ptr++] = z;
      }
    }

    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        const i00 = iz * (n + 1) + ix;
        const i10 = i00 + 1;
        const i01 = i00 + (n + 1);
        const i11 = i01 + 1;
        indices.push(i00, i01, i11);
        indices.push(i00, i11, i10);
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setIndex(indices);
    geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), this.halfExtent * 1.5);

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: OCEAN_VERTEX_SHADER,
      fragmentShader: OCEAN_FRAGMENT_SHADER,
      side: THREE.DoubleSide,
    });

    this.mesh = new THREE.Mesh(geom, mat);
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);
  }

  _buildLipSpray() {
    this._sprayCount = 150;
    const geo = new THREE.IcosahedronGeometry(0.135, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xfffaf0,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    });
    this._sprayMesh = new THREE.InstancedMesh(geo, mat, this._sprayCount);
    this._sprayMesh.frustumCulled = false;
    this._sprayData = [];
    for (let i = 0; i < this._sprayCount; i++) {
      this._sprayData.push({
        pos: new THREE.Vector3(0, -50, 0),
        vel: new THREE.Vector3(),
        life: Math.random(),
      });
    }
    this._dummy = new THREE.Object3D();
    this.group.add(this._sprayMesh);
  }

  update(delta, followPos) {
    if (followPos) {
      const gx = Math.round(followPos.x / this.snapStep) * this.snapStep;
      const gz = Math.round(followPos.z / this.snapStep) * this.snapStep;
      this.mesh.position.set(gx, 0.0, gz);
    }

    const peelPts = this.waveField.getActivePeelPoints();
    for (let i = 0; i < this._sprayCount; i++) {
      const s = this._sprayData[i];
      s.life += delta * 1.05;
      if (s.life >= 1.0 && peelPts.length > 0) {
        const pt = peelPts[i % peelPts.length];
        s.pos.set(
          pt.x + (Math.random() - 0.5) * 5.6,
          pt.y + 0.16 + Math.random() * 0.45,
          pt.z + (Math.random() - 0.5) * 1.2
        );
        s.vel.set((Math.random() - 0.5) * 1.9, 1.8 + Math.random() * 2.1, -2.6 - Math.random() * 2.0);
        s.life = 0.0;
      } else {
        s.vel.y -= 4.8 * delta;
        s.pos.addScaledVector(s.vel, delta);
      }

      const scale = peelPts.length > 0 ? Math.sin(Math.min(s.life, 1.0) * Math.PI) * 1.32 : 0.001;
      this._dummy.position.copy(s.pos);
      this._dummy.scale.setScalar(Math.max(scale, 0.001));
      this._dummy.updateMatrix();
      this._sprayMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._sprayMesh.instanceMatrix.needsUpdate = true;
  }
}
