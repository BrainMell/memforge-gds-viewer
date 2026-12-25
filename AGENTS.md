# Brief: make this chip viewer beginner friendly

## Goal

This is a browser viewer for GDS chip layouts (three.js + Vite). Make it look 3D and presentable to a beginner: realistic depth and lighting, but cartoonish and clean enough that someone who has never seen a chip layout can read it.

## Run it

```
npm install
npm start
```

Open `http://localhost:5173/?url=tinytapeout.gds` to load the sample layout. Add `&pdk=<name>` for another process. Without `url`, a file drop zone appears.

## Where things are

| File                          | What it holds                                                 |
| ----------------------------- | ------------------------------------------------------------- |
| `src/viewer.js`               | Scene, lights, camera, controls, GUI, selection, section view |
| `src/GDS_data.js`             | Layer materials (`addLayer`)                                  |
| `src/effects.js`              | Outlines, contact shading and background sky                  |
| `src/layer_info.js`           | Plain-language layer names and friendly colors                |
| `src/blocks.js`               | SRAM block detection by OpenRAM cell names, block map labels  |
| `src/specs.js`                | Specs measured from the layout or read from a `.lib`          |
| `src/flows.js`                | Read, write and tour step text                                |
| `src/layer_labels.js`         | Layer names shown in the exploded view                        |
| `src/surfaces.js`             | Reflections and the silicon die under the layout              |
| `src/ui.js`                   | Legend, toolbar and hover tooltip                             |
| `src/pdk_layers.js`           | Per-process layer numbers, heights and colors                 |
| `index.html`                  | Page layout and CSS                                           |
| `src/gds_processor_worker.js` | GDS parsing in a worker (WASM)                                |

## Ideas still open

- A short quiz after the tour
- A way to load the sample layout from the empty drop screen
- True ambient occlusion and softer shadows on capable GPUs

## Must keep working

- Loading by `?url=`, `?pdk=` and drag and drop
- Every PDK in `src/pdk_layers.js`, with its layer order and relative heights
- Layer toggles, click to select, isolate, zoom, section view and the number and arrow keys
- Large designs: meshes are instanced, so avoid per-instance objects or materials
- `npm run build`

## Watch out for

- Highlighting uses per-instance colors, so a new material or shader has to respect them
- B&W depth mode reads and restores `color`, `metalness` and `roughness` on each layer material
- The renderer outputs linear sRGB, so changing color space or tone mapping shifts every layer color
- `src/gds_processor.js` and `src/gds_processor.wasm` are generated, do not edit them

## How to commit

- Work on `main`, no new branches
- No code comments, match the existing style (Prettier)
- Commit as the repo owner, with no co-author or session trailers
- Say in the commit message what changed visually
