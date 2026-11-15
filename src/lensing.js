// Screen-space gravitational lensing.
// For each black hole (or wormhole) on screen, every pixel samples the image from a spot
// pulled toward the hole, so the starlight behind it bends into rings — an Einstein ring.
import * as THREE from 'three';

export const MAX_LENSES = 4;

export const LensShader = {
  uniforms: {
    tDiffuse: { value: null },
    lenses: { value: Array.from({ length: MAX_LENSES }, () => new THREE.Vector3()) }, // xy = screen uv, z = Einstein radius
    count: { value: 0 },
    aspect: { value: 1 }
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform vec3 lenses[${MAX_LENSES}];
    uniform int count;
    uniform float aspect;
    varying vec2 vUv;
    void main() {
      vec2 off = vec2(0.0);
      float shadow = 1.0;
      for (int i = 0; i < ${MAX_LENSES}; i++) {
        if (i >= count) break;
        vec2 d = vUv - lenses[i].xy;
        d.x *= aspect;
        float r = max(length(d), 1e-5);
        float re = lenses[i].z;
        float fade = 1.0 - smoothstep(re * 4.0, re * 14.0, r);
        vec2 shift = (d / r) * (re * re / r) * fade;
        shift.x /= aspect;
        off += shift;
        shadow *= smoothstep(re * 0.42, re * 0.6, r);
      }
      vec4 col = texture2D(tDiffuse, clamp(vUv - off, 0.0, 1.0));
      gl_FragColor = vec4(col.rgb * shadow, col.a);
    }
  `
};
