import * as THREE from 'three';

const vertexShader = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const fragmentShader = `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 texel;
uniform float near;
uniform float far;
uniform float pixelScale;
uniform float outline;
uniform float occlusion;
uniform vec3 skyTop;
uniform vec3 skyBottom;
varying vec2 vUv;

float viewDepth(vec2 uv) {
  float d = texture2D(tDepth, uv).x;
  return (near * far) / (far - d * (far - near));
}

void main() {
  vec3 sky = mix(skyBottom, skyTop, smoothstep(0.0, 1.0, vUv.y));
  vec4 color = texture2D(tColor, vUv);
  float z = viewDepth(vUv);
  float inv = 1.0 / z;
  float footprint = z * pixelScale;

  float left = 1.0 / viewDepth(vUv - vec2(texel.x, 0.0));
  float right = 1.0 / viewDepth(vUv + vec2(texel.x, 0.0));
  float down = 1.0 / viewDepth(vUv - vec2(0.0, texel.y));
  float up = 1.0 / viewDepth(vUv + vec2(0.0, texel.y));
  float bend = max(abs(left + right - 2.0 * inv), abs(up + down - 2.0 * inv)) * z * z;
  float edge = smoothstep(2.0, 6.0, bend / footprint);

  float shade = 0.0;
  for (int i = 0; i < 8; i++) {
    float angle = float(i) * 0.3927;
    float radius = (i / 2) * 2 == i ? 5.0 : 11.0;
    vec2 offset = vec2(cos(angle), sin(angle)) * texel * radius;
    float a = 1.0 / viewDepth(vUv + offset);
    float b = 1.0 / viewDepth(vUv - offset);
    float closer = (z - 2.0 / (a + b)) / (footprint * radius);
    shade += clamp(closer, 0.0, 1.0) * (1.0 - smoothstep(6.0, 20.0, closer));
  }
  shade /= 8.0;

  vec3 lit = color.rgb * (1.0 - occlusion * shade);
  lit = mix(lit, vec3(0.10, 0.11, 0.18), edge * outline);
  gl_FragColor = vec4(lit + sky * (1.0 - color.a), 1.0);
}
`;

export function createEffects(renderer, samples) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const target = new THREE.WebGLRenderTarget(size.x, size.y, {
    samples,
    depthTexture: new THREE.DepthTexture(size.x, size.y, THREE.UnsignedIntType),
  });
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      tColor: { value: target.texture },
      tDepth: { value: target.depthTexture },
      texel: { value: new THREE.Vector2(1 / size.x, 1 / size.y) },
      near: { value: 0.1 },
      far: { value: 10000 },
      pixelScale: { value: 0.001 },
      outline: { value: 0.3 },
      occlusion: { value: 0.28 },
      skyTop: { value: new THREE.Vector3() },
      skyBottom: { value: new THREE.Vector3() },
    },
    depthTest: false,
    depthWrite: false,
  });
  const quadScene = new THREE.Scene();
  quadScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material));
  const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  return {
    setSize() {
      renderer.getDrawingBufferSize(size);
      target.setSize(size.x, size.y);
      material.uniforms.texel.value.set(1 / size.x, 1 / size.y);
    },
    setSky(top, bottom) {
      material.uniforms.skyTop.value.fromArray(top);
      material.uniforms.skyBottom.value.fromArray(bottom);
    },
    render(scene, camera) {
      material.uniforms.near.value = camera.near;
      material.uniforms.far.value = camera.far;
      material.uniforms.pixelScale.value =
        (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / size.y;
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      renderer.render(quadScene, quadCamera);
    },
    dispose() {
      target.depthTexture.dispose();
      target.dispose();
      material.dispose();
    },
  };
}
