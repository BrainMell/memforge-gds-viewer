import * as THREE from 'three';
import { shortName } from './blocks.js';

const BIT_CELL = /(^|_)(cell(_\d+(rw|r|w))+|cell_6t|bitcell)$/;
const SENSE_AMP = /(^|_)sense_amp$/;

export function measureDesign(root, blocks) {
  const size = root.scene_bounding_box.getSize(new THREE.Vector3());
  const specs = { width: size.x, height: size.y };
  const cells = blocks.find((block) => block.id == 'cells');
  if (!cells) return specs;

  const xs = new Set();
  const ys = new Set();
  let bits = 0;
  const center = new THREE.Vector3();
  const visit = (node, match, found) => {
    const name = shortName(node.cell_name, root.cell_name);
    if (/replica|dummy/.test(name)) return;
    if (match.test(name)) found(node);
    else node.children.forEach((child) => visit(child, match, found));
  };
  const countBit = (node) => {
    node.scene_bounding_box.getCenter(center);
    xs.add(center.x.toFixed(1));
    ys.add(center.y.toFixed(1));
    bits++;
  };
  cells.nodes.forEach((node) => node.children.forEach((child) => visit(child, BIT_CELL, countBit)));
  if (!bits) return specs;

  specs.bits = bits;
  specs.columns = xs.size;
  specs.rows = ys.size;

  let word_size = 0;
  visit(root, SENSE_AMP, () => word_size++);
  if (word_size && bits % word_size == 0) {
    specs.word_size = word_size;
    specs.words = bits / word_size;
  }
  return specs;
}

export function parseLib(source) {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const read = (pattern) => {
    const match = text.match(pattern);
    return match ? Number(match[1]) : undefined;
  };
  const specs = {};
  const address_width = read(/address_width\s*:\s*([\d.]+)/);
  const word_size = read(/word_width\s*:\s*([\d.]+)/);
  if (address_width && word_size) {
    specs.word_size = word_size;
    specs.words = 2 ** address_width;
    specs.bits = specs.words * word_size;
  }
  specs.area = read(/\barea\s*:\s*([\d.]+)/);
  specs.leakage = read(/cell_leakage_power\s*:\s*([\d.eE+-]+)/);
  specs.voltage = read(/nom_voltage\s*:\s*([\d.]+)/);
  specs.period = read(/"minimum_period"[\s\S]*?values\s*\(\s*"\s*([\d.]+)/);

  const delays = [];
  for (const table of text.matchAll(
    /cell_(?:rise|fall)\s*\([^)]*\)\s*\{\s*values\s*\(([^)]*)\)/g,
  )) {
    delays.push(...table[1].match(/\d+(\.\d+)?/g).map(Number));
  }
  if (delays.length) specs.delay = Math.max(...delays);
  return specs;
}

const number = (value, digits = 1) =>
  value.toLocaleString('en-US', { maximumFractionDigits: digits });

function rows(specs) {
  const list = [];
  if (specs.bits) {
    const capacity =
      specs.bits >= 8192 ? `${number(specs.bits / 8192, 2)} KB` : `${number(specs.bits)} bits`;
    list.push(['Stores', capacity]);
  }
  if (specs.words) list.push(['Organised as', `${number(specs.words)} × ${specs.word_size} bits`]);
  if (specs.rows) list.push(['Cell grid', `${specs.rows} rows × ${specs.columns} columns`]);
  list.push(['Size', `${number(specs.width)} × ${number(specs.height)} µm`]);
  const area = specs.area ?? specs.width * specs.height;
  list.push(['Area', `${number(area / 1e6, 3)} mm²`]);
  if (specs.delay !== undefined) list.push(['Read delay (max)', `${number(specs.delay, 3)} ns`]);
  if (specs.period !== undefined) {
    list.push(['Top speed', `${number(1000 / specs.period)} MHz`]);
  }
  if (specs.leakage !== undefined) list.push(['Leakage', `${number(specs.leakage, 5)} mW`]);
  if (specs.voltage !== undefined) list.push(['Voltage', `${specs.voltage} V`]);
  return list;
}

export function showSpecs(specs) {
  const list = document.getElementById('specList');
  list.innerHTML = '';
  for (const [name, value] of rows(specs)) {
    const term = document.createElement('dt');
    term.textContent = name;
    const detail = document.createElement('dd');
    detail.textContent = value;
    list.append(term, detail);
  }
  document.getElementById('specs').classList.remove('hidden');
}

export function initSpecs(getMeasured) {
  const input = document.getElementById('libInput');
  const note = document.getElementById('libNote');
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    const loaded = Object.fromEntries(
      Object.entries(parseLib(await file.text())).filter(([, value]) => value !== undefined),
    );
    const found = Object.keys(loaded).length > 0;
    note.textContent = found
      ? `Datasheet values from ${file.name}`
      : 'No specifications found in that file.';
    if (found) showSpecs({ ...getMeasured(), ...loaded });
    input.value = '';
  });
  document.getElementById('specsToggle').addEventListener('click', () => {
    document.getElementById('specs').classList.toggle('collapsed');
  });
}
