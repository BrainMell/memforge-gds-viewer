const METAL_COLORS = [
  '#3d8bfd',
  '#9b6bef',
  '#12b5b0',
  '#ff8c42',
  '#f4bf3a',
  '#f26cab',
  '#74c947',
  '#5c6bc0',
  '#b5bd2b',
];

export function describeLayer(name) {
  const n = name.toLowerCase();

  if (n.startsWith('cap')) {
    return info(name, 'Capacitor plate', 'A thin plate that stores a little charge.', '#c05fd3');
  }
  if (n.includes('res')) {
    return info(name, 'Resistor', 'A strip that deliberately resists current.', '#c98f5a');
  }
  if (/con|via|^v\d/.test(n)) {
    return info(
      'plugs',
      'Plugs between layers',
      'Tiny vertical posts that carry signals up and down.',
      '#596079',
    );
  }
  if (n.includes('substrate')) {
    return info(name, 'Silicon base', 'The slab of silicon everything is built on.', '#8797b3');
  }
  if (n.includes('well')) {
    const color = n.startsWith('p') ? '#d9a9c4' : '#a9bfe8';
    const kind = n.startsWith('p') ? 'P-well' : n.startsWith('nw') ? 'N-well' : 'Well';
    return info(name, kind, 'A treated patch of silicon where transistors live.', color);
  }
  if (n === 'fin') {
    return info(name, 'Fins', 'Thin silicon ridges that form the transistor channel.', '#1f9d6b');
  }
  if (/diff|activ/.test(n)) {
    return info(name, 'Transistor silicon', 'Where current flows inside a transistor.', '#3ecf8e');
  }
  if (/poly|gate/.test(n)) {
    return info(name, 'Gates', 'The switches: they turn transistors on and off.', '#f0506e');
  }
  if (/^li|^sdt/.test(n)) {
    return info(name, 'Local wiring', 'Very short links right next to the transistors.', '#ffd166');
  }

  const metal = n.match(/^(?:topmetal|metal|met|m)(\d+)$/);
  if (metal) {
    const top = n.startsWith('topmetal');
    const level = Number(metal[1]);
    const color = top
      ? ['#f4bf3a', '#f2994a'][(level - 1) % 2]
      : METAL_COLORS[(level - 1) % METAL_COLORS.length];
    const label = top ? `Top metal ${level}` : `Metal ${level} wires`;
    const text = top
      ? 'Thick wires on top, mostly for power.'
      : level === 1
        ? 'The lowest metal wiring, joining nearby parts.'
        : 'Metal wiring. Higher levels travel longer distances.';
    return info(name, label, text, color);
  }

  return info(name, name, 'A layer of the chip.', '#9aa0a6');
}

function info(key, label, text, color) {
  return { key, label, text, color };
}
