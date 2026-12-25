const FLOWS = {
  read: [
    [
      'registers',
      'The address arrives',
      'On the clock tick, the chip stores which word you asked for.',
    ],
    ['control', 'Start a read', 'The control logic sees a read and times each of the next steps.'],
    ['precharge', 'Get the bitlines ready', 'Every bitline is charged to the same high level.'],
    ['decoder', 'Find the row', 'The decoder turns the address into one chosen row.'],
    [
      'wordline',
      'Open the row',
      'A wordline switches on, connecting that row of cells to the bitlines.',
    ],
    ['cells', 'The cells answer', 'Each cell pulls one of its two bitlines down a tiny bit.'],
    ['mux', 'Pick the columns', 'Only the columns holding your word are passed along.'],
    ['sense', 'Read the bits', 'Sense amplifiers turn the tiny differences into clean 0s and 1s.'],
  ],
  write: [
    [
      'registers',
      'Address and data arrive',
      'On the clock tick, the chip stores where to write and what to write.',
    ],
    [
      'control',
      'Start a write',
      'The control logic sees a write and times each of the next steps.',
    ],
    ['decoder', 'Find the row', 'The decoder turns the address into one chosen row.'],
    ['wordline', 'Open the row', 'A wordline switches on, opening that row of cells.'],
    ['write', 'Drive the new value', 'Write drivers force the bitlines to match your data.'],
    ['mux', 'Steer to the columns', 'The new bits go only to the columns of your word.'],
    [
      'cells',
      'The cells remember',
      'The chosen cells flip to the new value and keep it while powered.',
    ],
  ],
};

export function tourRoute(blocks) {
  return blocks.map((block) => ({ block, title: block.label, text: block.text }));
}

export function flowRoute(name, blocks) {
  return FLOWS[name]
    .map(([id, title, text]) => ({ block: blocks.find((block) => block.id == id), title, text }))
    .filter((stop) => stop.block);
}
