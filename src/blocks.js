import * as THREE from 'three';

const PARTS = [
  {
    id: 'control',
    match: /control_logic/,
    color: '#f26cab',
    label: 'Control logic',
    text: 'The conductor. It times every read and write from the clock and control pins.',
  },
  {
    id: 'registers',
    match: /(^|_)(row_addr|col_addr|data|wmask|spare_wen)_dff|dff_array|dff_buf_array/,
    color: '#8c9eff',
    label: 'Input registers',
    text: 'They catch the address and data on the clock edge and hold them steady.',
  },
  {
    id: 'column_decoder',
    match: /column_decoder/,
    color: '#b5bd2b',
    label: 'Column decoder',
    text: 'Picks which column of the selected row you actually want.',
  },
  {
    id: 'decoder',
    match: /(^|_)(hierarchical_)?decoder(_\d+)?$/,
    color: '#ff8c42',
    label: 'Row decoder',
    text: 'Turns the address into exactly one selected row.',
  },
  {
    id: 'wordline',
    match: /wordline_driver/,
    color: '#f4bf3a',
    label: 'Wordline drivers',
    text: 'Strong buffers that switch on the whole selected row.',
  },
  {
    id: 'cells',
    match: /bitcell_array/,
    color: '#9b6bef',
    label: 'Memory cells',
    text: 'The storage itself. Every tiny tile holds one bit, a 0 or a 1.',
  },
  {
    id: 'precharge',
    match: /precharge_array/,
    color: '#12b5b0',
    label: 'Precharge',
    text: 'Resets the bitlines to the same level before each read.',
  },
  {
    id: 'mux',
    match: /(column_)?mux_array/,
    color: '#74c947',
    label: 'Column multiplexer',
    text: 'Connects the chosen column to the circuits that read and write.',
  },
  {
    id: 'sense',
    match: /sense_amp_array/,
    color: '#3d8bfd',
    label: 'Sense amplifiers',
    text: 'Detect the tiny voltage difference from a cell and turn it into a clean 0 or 1.',
  },
  {
    id: 'write',
    match: /write_driver_array|write_mask_and_array/,
    color: '#f0506e',
    label: 'Write drivers',
    text: 'Force the bitlines to the new value when you store data.',
  },
];

const TOUR_ORDER = [
  'registers',
  'control',
  'decoder',
  'wordline',
  'cells',
  'precharge',
  'column_decoder',
  'mux',
  'sense',
  'write',
];

export function shortName(cell_name, top_name) {
  const prefix = `${top_name}_`;
  return cell_name.startsWith(prefix) ? cell_name.slice(prefix.length) : cell_name;
}

export function findBlocks(root) {
  const found = new Map();
  const visit = (node) => {
    const name = shortName(node.cell_name, root.cell_name);
    const part = node != root && PARTS.find((item) => item.match.test(name));
    if (!part) {
      node.children.forEach(visit);
      return;
    }
    if (!found.has(part.id)) found.set(part.id, { ...part, nodes: [], boxes: [] });
    const block = found.get(part.id);
    block.nodes.push(node);
    block.boxes.push(node.scene_bounding_box);
  };
  visit(root);
  if (!found.has('cells')) return [];
  return TOUR_ORDER.filter((id) => found.has(id)).map((id) => {
    const block = found.get(id);
    block.bounds = new THREE.Box3();
    block.boxes.forEach((box) => block.bounds.union(box));
    const area = (box) => (box.max.x - box.min.x) * (box.max.y - box.min.y);
    block.main = block.boxes.reduce((best, box) => (area(box) > area(best) ? box : best));
    return block;
  });
}

export function createBlockMap(blocks, onPick) {
  const group = new THREE.Group();
  const layer = document.getElementById('blockLabels');
  layer.innerHTML = '';
  const items = [];

  for (const block of blocks) {
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color().setStyle(block.color, THREE.LinearSRGBColorSpace),
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      depthTest: false,
    });
    const plates = block.boxes.map((box) => {
      const size = box.getSize(new THREE.Vector3());
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(size.x, size.y), material);
      box.getCenter(plate.position);
      plate.raycast = () => {};
      plate.renderOrder = 1;
      group.add(plate);
      return plate;
    });

    const label = document.createElement('button');
    label.className = 'blockLabel';
    label.textContent = block.label;
    label.style.borderColor = block.color;
    label.addEventListener('click', () => onPick(block));
    layer.appendChild(label);
    items.push({ block, plates, material, label });
  }

  const point = new THREE.Vector3();
  const trail = document.querySelector('#flow polyline');
  const dot = document.querySelector('#flow circle');
  const motion = dot.querySelector('animateMotion');
  const positions = new Map();
  let last_segment = '';

  function drawFlow(path) {
    const points = path.map((id) => positions.get(id)).filter(Boolean);
    document.getElementById('flow').classList.toggle('hidden', points.length == 0);
    if (!points.length) {
      last_segment = '';
      return;
    }
    trail.setAttribute('points', points.join(' '));
    const to = points[points.length - 1];
    const from = points[points.length - 2] ?? to;
    const segment = `M${from} L${to}`;
    if (segment == last_segment) return;
    last_segment = segment;
    motion.setAttribute('path', segment);
    motion.beginElement();
  }

  const widths = new Map();

  return {
    group,
    update(camera, height_scale, top, active, path = []) {
      layer.classList.toggle('hidden', !group.visible);
      if (!group.visible) {
        drawFlow([]);
        return;
      }
      const placed = [];
      for (const { block, plates, material, label } of items) {
        const dimmed = active != null && active != block.id;
        material.opacity = dimmed ? 0.06 : active == null ? 0.45 : 0.6;
        label.classList.toggle('dimmed', dimmed);
        plates.forEach((plate) => (plate.position.z = top));
        block.main.getCenter(point);
        point.z = top * height_scale;
        point.project(camera);
        label.style.display = point.z < 1 ? '' : 'none';
        const x = ((point.x + 1) / 2) * window.innerWidth;
        let y = ((1 - point.y) / 2) * window.innerHeight;
        widths.set(label, widths.get(label) || label.offsetWidth);
        const half = widths.get(label) / 2;
        for (let i = 0; i < placed.length; i++) {
          const other = placed[i];
          if (Math.abs(other.x - x) < other.half + half && Math.abs(other.y - y) < 29) {
            y = other.y - 30;
            i = -1;
          }
        }
        placed.push({ x, y, half });
        label.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px)`;
        positions.set(block.id, `${x.toFixed(0)},${(y - 22).toFixed(0)}`);
      }
      drawFlow(path);
    },
    dispose() {
      items.forEach(({ plates, material }) => {
        plates.forEach((plate) => plate.geometry.dispose());
        material.dispose();
      });
      drawFlow([]);
      group.removeFromParent();
      layer.innerHTML = '';
    },
  };
}
