import * as THREE from 'three';

/** Separable Gaussian bloom at half art resolution. The final palette pass keeps the pixel grid. */
export function createBloom(source: THREE.WebGLRenderTarget) {
  const options = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
  const horizontal = new THREE.WebGLRenderTarget(1, 1, options);
  const vertical = new THREE.WebGLRenderTarget(1, 1, options);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      tSource: { value: source.texture }, uStep: { value: new THREE.Vector2() },
      uExtract: { value: 1 }, uThreshold: { value: 0.4 }, uWarmOnly: { value: 0 },
    },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D tSource;
      uniform vec2 uStep;
      uniform float uExtract; uniform float uThreshold; uniform float uWarmOnly;
      vec3 sampleLight(vec2 uv) {
        vec3 c = texture2D(tSource, uv).rgb;
        if (uExtract < 0.5) return c;
        float peak = max(c.r, max(c.g, c.b));
        float knee = smoothstep(uThreshold - 0.15, uThreshold + 0.2, peak);
        float warm = smoothstep(1.2, 1.8, c.r / max(c.b, 0.01));
        return c * knee * mix(1.0, warm, uWarmOnly);
      }
      void main() {
        vec3 c = sampleLight(vUv) * 0.227027;
        c += (sampleLight(vUv + uStep) + sampleLight(vUv - uStep)) * 0.1945946;
        c += (sampleLight(vUv + uStep * 2.0) + sampleLight(vUv - uStep * 2.0)) * 0.1216216;
        c += (sampleLight(vUv + uStep * 3.0) + sampleLight(vUv - uStep * 3.0)) * 0.054054;
        c += (sampleLight(vUv + uStep * 4.0) + sampleLight(vUv - uStep * 4.0)) * 0.016216;
        gl_FragColor = vec4(c, 1.0);
      }`,
    depthTest: false, depthWrite: false,
  });
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material));
  return {
    texture: vertical.texture,
    render(renderer: THREE.WebGLRenderer, radius: number, threshold: number, warmOnly: number) {
      const width = Math.max(1, Math.ceil(source.width / 2)), height = Math.max(1, Math.ceil(source.height / 2));
      if (horizontal.width !== width || horizontal.height !== height) {
        horizontal.setSize(width, height); vertical.setSize(width, height);
      }
      const u = material.uniforms;
      u.tSource.value = source.texture; u.uExtract.value = 1;
      u.uThreshold.value = threshold; u.uWarmOnly.value = warmOnly;
      // Radius is measured in the scene's art pixels, independent of the half-size targets.
      u.uStep.value.set(radius / (4 * source.width), 0);
      renderer.setRenderTarget(horizontal); renderer.render(scene, camera);
      u.tSource.value = horizontal.texture; u.uExtract.value = 0;
      u.uStep.value.set(0, radius / (4 * source.height));
      renderer.setRenderTarget(vertical); renderer.render(scene, camera);
    },
  };
}
