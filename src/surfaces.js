import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const environments = new WeakMap();

function environmentFor(renderer) {
  if (!environments.has(renderer)) {
    const generator = new THREE.PMREMGenerator(renderer);
    environments.set(renderer, generator.fromScene(new RoomEnvironment(), 0.04).texture);
    generator.dispose();
  }
  return environments.get(renderer);
}

export function applySurfaces(renderer, layers) {
  const environment = environmentFor(renderer);
  for (const layer of Object.values(layers)) {
    const metal = /wires|Top metal|Local wiring|Plugs/.test(layer.info.label);
    const material = layer.threejs_material;
    material.envMap = environment;
    material.envMapIntensity = metal ? 1.0 : 0.3;
    material.metalness = metal ? 0.55 : 0.05;
    material.roughness = metal ? 0.32 : 0.6;
    material.needsUpdate = true;
  }
}

export function createDie(renderer, box) {
  const size = box.getSize(new THREE.Vector3());
  const margin = Math.max(size.x, size.y) * 0.035;
  const die = new THREE.Mesh(
    new THREE.BoxGeometry(size.x + margin * 2, size.y + margin * 2, 1),
    new THREE.MeshStandardMaterial({
      color: new THREE.Color().setRGB(0.3, 0.34, 0.46, THREE.LinearSRGBColorSpace),
      envMap: environmentFor(renderer),
      envMapIntensity: 0.45,
      metalness: 0.6,
      roughness: 0.45,
    }),
  );
  die.receiveShadow = true;
  die.raycast = () => {};
  die.userData.thickness = margin * 0.8;
  box.getCenter(die.position);
  return die;
}

export function scaleDie(die, base, height_scale) {
  die.scale.z = die.userData.thickness / height_scale;
  die.position.z = base - die.scale.z * 0.52;
}
