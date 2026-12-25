import * as THREE from 'three';

const container = document.getElementById('layerLabels');
const point = new THREE.Vector3();
let items = [];

export function buildLayerLabels(entries) {
  container.innerHTML = '';
  items = entries.map((entry) => {
    const element = document.createElement('div');
    element.className = 'layerLabel';
    element.textContent = entry.text;
    container.appendChild(element);
    return { ...entry, element };
  });
}

export function updateLayerLabels(camera, visible, box, zOf, isShown, colorOf) {
  container.classList.toggle('hidden', !visible);
  if (!visible) return;
  let previous = -Infinity;
  for (const item of [...items].reverse()) {
    const { element } = item;
    let x = -Infinity;
    let y = 0;
    for (const corner of [0, 1, 2, 3]) {
      point.set(corner & 1 ? box.max.x : box.min.x, corner & 2 ? box.max.y : box.min.y, zOf(item));
      point.project(camera);
      const screen_x = ((point.x + 1) / 2) * window.innerWidth;
      if (screen_x > x) {
        x = screen_x;
        y = ((1 - point.y) / 2) * window.innerHeight;
      }
    }
    element.style.display = isShown(item) ? '' : 'none';
    if (!isShown(item)) continue;
    y = Math.max(y, previous + 24);
    previous = y;
    element.style.borderColor = colorOf(item);
    element.style.transform = `translate(${x + 12}px, ${y}px) translateY(-50%)`;
  }
}
