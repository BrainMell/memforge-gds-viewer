import * as THREE from 'three';
import * as OrbitControls from 'three/examples/jsm/controls/OrbitControls';
import { GUI } from 'three/examples/jsm/libs/lil-gui.module.min.js';
import Stats from 'three/examples/jsm/libs/stats.module.js';
import { WORKER_MSG_TYPE } from './defines.js';
import { GDS } from './GDS_data.js';
import { legacyProcessToPDK, PDK_LAYERS } from './pdk_layers.js';
import { createEffects } from './effects.js';
import * as UI from './ui.js';
import { createBlockMap, findBlocks, shortName } from './blocks.js';
import { flowRoute, tourRoute } from './flows.js';
import { buildLayerLabels, updateLayerLabels } from './layer_labels.js';
import { applySurfaces, createDie, scaleDie } from './surfaces.js';
import { initSpecs, measureDesign, showSpecs } from './specs.js';

// We can't load HTTP resources anyway, so let's just assume HTTPS
function toHttps(url) {
  if (typeof url != 'string' || url == 'tinytapeout.gds') {
    return url;
  }
  if (['localhost', '127.0.0.1', '::1'].includes(new URL(url).hostname)) {
    return url;
  }
  return url.replace(/^http:\/\//i, 'https://');
}

const urlParams = new URLSearchParams(location.search);
const GDS_URL = toHttps(urlParams.get('url') || urlParams.get('model'));
const GDS_PROCESS = urlParams.get('process');
const PDK = urlParams.get('pdk') ?? legacyProcessToPDK[GDS_PROCESS] ?? 'sky130A';
const OUTPUT_PROCESS_TO_CONSOLE = false;

if (GDS_URL && GDS_URL.endsWith('.gltf')) {
  location.href = `https://legacy-gltf.gds-viewer.tinytapeout.com/?model=${GDS_URL}`;
}

const gdsProcessorWorker = new Worker(new URL('./gds_processor_worker.js', import.meta.url), {
  type: 'module',
});

// THREE.js scene objects
let scene, scene_root_group, camera, renderer, cameraControls;
let raycaster;

// THREE.js scene objects for section view
let section_renderer,
  section_camera,
  section_renderer_box,
  section_renderer_box_helper,
  section_view_size;

// Hierarchical structure
// let node_graph;

let selected_object;
let selection_helper;
let isolation_history = [];
let highlighted_objects = [];
let highlighted_prev_colors = [];
let highlight_color = new THREE.Color(1.9, 1.7, 0.3);
let mouse, mouse_moved, mouse_down_time;

let animation_last_time = 0;

const VIEW_EXPLODED = new THREE.Vector3(-0.45, -0.85, 0.3).normalize();
const VIEW_3D = new THREE.Vector3(-0.35, -0.72, 0.6).normalize();
const VIEW_TOP = new THREE.Vector3(0, -0.001, 1).normalize();
const SKIES = {
  light: { top: [0.7, 0.83, 0.96], bottom: [0.96, 0.94, 0.9] },
  dark: { top: [0.05, 0.06, 0.12], bottom: [0.14, 0.15, 0.25] },
};

let effects, key_light, floor_mesh, refresh_legend, hover_timer;
let view_direction = VIEW_3D;
let height_scale = 1;
let chip_height = 1;
let layer_ranks = {};
let layer_bases = {};
let layer_gap = 0;
let die_mesh;
let shadows_stale = false;

const EXPLODE_LEVEL = 5;
let block_map, design_specs;
let blocks = [];
let tour_step = -1;
let route = [];
let route_name = 'tour';
let play_timer;

const STEP_MS = 4500;
let pending_frames = 0;
let heavy_design = false;
let reduced_quality = false;
let last_motion = 0;
let layer_triangles = {};

const HEAVY_TRIANGLES = 1000000;
const MOTION_PIXEL_RATIO = 0.6;
const MOTION_SETTLE_MS = 200;
const MOTION_TRIANGLES = 3000000;

let cameraAnimmation = {
  initialized: false,
  animate: false,
  positionTarget: new THREE.Vector3(),
  lookAtTarget: new THREE.Vector3(),
};

// Experimental features options:
let experimental_show_section_on = false;

let experimental_bw_mode_prev_state = [];
let experimental_bw_mode_on = false;

let experimental_auto_rotation = false;
let experimental_auto_rotation_speed = 0.01;

let experimental_separate_layers_level = 0;
let experimental_separate_layers_target = 0;

// GUI dom elements
let instanceClassTitleDiv = document.querySelector('div#instanceClassTitle');
let informationDiv = document.querySelector('div#information');
let loadingStatus = document.querySelector('div#loadingStatus');
let crossSectionDiv = document.querySelector('div#crossSection');
const dropZone = document.getElementById('dropZone');

// Handle drag and drop
dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('dragover');
});

dropZone.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dropZone.classList.remove('dragover');
});

dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropZone.classList.remove('dragover');

  const file = e.dataTransfer.files[0];
  if (
    file &&
    (file.name.toLowerCase().endsWith('.gds') || file.name.toLowerCase().endsWith('.oas'))
  ) {
    loadLocalGDS(file);
  }
});

dropZone.addEventListener('click', () => {
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.gds, .oas';
  fileInput.style.display = 'none';
  fileInput.onchange = function (event) {
    const file = event.target.files[0];
    if (file) {
      loadLocalGDS(file);
    }
  };
  document.body.appendChild(fileInput);
  fileInput.click();
  fileInput.remove();
});

// lil-gui controls
let guiLayersFolder,
  guiInstancesFolder,
  guiInstancesNamesFolder,
  guiIsolateSelectionButton,
  guiZoomSelectionButton;

let viewSettings, performanceSettings, experimentalSettings;

// Debug FPS stats
let show_fps_stats = false;
let fps_stats = new Stats();
document.body.appendChild(fps_stats.dom);
fps_stats.domElement.hidden = true;

// Install vite's Hot Module Replacement (HMR) hook that listens for changes to the GLTF file
// NOTE: this only works in vite's development server mode
if (import.meta.hot) {
  import.meta.hot.accept();
  import.meta.hot.dispose(() => {
    // clearGLTFScene();
  });
  import.meta.hot.on('my-gltf-change', () => {
    console.log('GLTF file changed, reloading model...');
    clearSelection();
    let reset_camera = false;
    loadGDS(GDS_URL, reset_camera); // Re-load the model without reseting the camera
  });
}

gdsProcessorWorker.addEventListener('error', function (event) {
  console.log('Error on worker thread', event);
});
gdsProcessorWorker.addEventListener('messageerror', (event) => {
  console.error(`Error receiving message from worker: ${event}`);
});
gdsProcessorWorker.addEventListener('message', function (event) {
  if (event.data.type == WORKER_MSG_TYPE.WORKER_READY) {
    console.log('WORKER_READY');
    init();
  } else if (event.data.type == WORKER_MSG_TYPE.LOG) {
    if (OUTPUT_PROCESS_TO_CONSOLE)
      console.log(`Message from gds_processor_worker ${event.data.text}`);
  } else if (event.data.type == WORKER_MSG_TYPE.ADD_CELL) {
    GDS.addCell(event.data.cell_name, event.data.bounds, event.data.is_top_cell);
  } else if (event.data.type == WORKER_MSG_TYPE.ADD_MESH) {
    // console.log("ADD_MESH", event.data);
    let vertices = new Float32Array(event.data.buffer, 0, event.data.positions_count);
    let indices = new Uint32Array(
      event.data.buffer,
      event.data.indices_offset * Float32Array.BYTES_PER_ELEMENT,
      event.data.indices_count,
    );

    const geometry = new THREE.BufferGeometry();
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));

    // ToDo: Check this function. I think is supposed to be defined by us
    geometry.computeBoundingBox();

    const layer_id = GDS.makeLayerId(event.data.layer_number, event.data.layer_datatype);
    if (GDS.layers[layer_id] == undefined) {
      console.error(
        `ADD_MESH error: layer ${event.data.layer_number}/${event.data.layer_datatype} not found`,
      );
    }
    const material = GDS.layers[layer_id].threejs_material;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = event.data.mesh_name;

    GDS.addMesh(
      event.data.cell_name,
      event.data.mesh_name,
      event.data.layer_number,
      event.data.layer_datatype,
      mesh,
    );
  } else if (event.data.type == WORKER_MSG_TYPE.ADD_REFERENCE) {
    GDS.addReference(
      event.data.parent_cell_name,
      event.data.cell_name,
      event.data.instance_name,
      event.data.origin_x,
      event.data.origin_y,
      event.data.rotation,
      event.data.x_reflection,
    );
  } else if (event.data.type == WORKER_MSG_TYPE.FINISHED_REFERENCES) {
    processCells(false);
  } else if (event.data.type == WORKER_MSG_TYPE.PROCESS_PROGRESS) {
    // console.log(event.data.progress);
    // processProgressBar.innerText = Math.round(event.data.progress) + "%";
    // processProgressBar.value = Math.round(event.data.progress);
  } else if (event.data.type == WORKER_MSG_TYPE.PROCESS_ENDED) {
    buildScene(null, true);
    // buildScene(GDS.top_cells[0], true);
    updateGuiAfterLoad();
    initWindowEvents();
  }
});

function init() {
  performanceSettings = {
    logarithmicDepthBuffer: false,
    antialias: true,
    'Show FPS': show_fps_stats,
  };

  experimentalSettings = {
    'Show section': experimental_show_section_on,
    'Section size': 0,
    'B&W depth colors': experimental_bw_mode_on,
    'Auto rotation': experimental_auto_rotation,
    'Rotation speed': experimental_auto_rotation_speed,
    'Separate layers': experimental_separate_layers_level,
    'Original colors': false,
    'Height stretch': 1,
    Shadows: true,
    Outlines: true,
  };

  viewSettings = {
    filler_cells: true,
    top_cell_geometry: true,
    layers: [],
    layers_visibility: [],
    instances: [],
  };

  init3D();

  setSectionViewVisibility(experimental_show_section_on);

  initGUI();

  initProcessLayers();

  initToolbar();
  initRenderTriggers();
  initSpecs(() => design_specs);

  if (GDS_URL) {
    loadGDS(GDS_URL);
  } else {
    loadingStatus.innerText = '';
    dropZone.classList.remove('hidden');
  }
}

function initLayerVisibility() {
  for (const [layer_id, layer] of Object.entries(GDS.layers)) {
    const threejs_layer_id = getTHREEJSLayerFromGDSLayerId(layer_id);
    camera.layers.enable(threejs_layer_id);
    section_camera.layers.enable(threejs_layer_id);
    raycaster.layers.enable(threejs_layer_id);
  }
}

function loadGDS(fileURL, reset_camera) {
  loadingStatus.innerText = `Downloading ${fileURL}`;

  fetchWithProgressArrayBuffer(fileURL)
    .then((buffer) => {
      loadingStatus.innerText = 'Processing file';

      const filename = fileURL.split('/').pop();
      const data = new Uint8Array(buffer); // File content as binary data

      // Warning: 'data' is detached after calling this function
      processGDS(filename, data);
      initLayerVisibility();
    })
    .catch((err) => {
      loadingStatus.innerText = `Error loading file`;

      console.log('Found error:', err);
    });
}

/**
 * @param {File} file
 */
function loadLocalGDS(file) {
  const reader = new FileReader();
  loadingStatus.innerText = 'Processing file';
  reader.onload = function (event) {
    const arrayBuffer = event.target.result;
    try {
      const file_extension = file.name.split('.').pop();
      processGDS('local.' + file_extension.toLowerCase(), new Uint8Array(arrayBuffer));
      initLayerVisibility();
    } catch (error) {
      loadingStatus.innerText = 'Error processing file';
      console.error('Error processing file', error);
    }
  };
  reader.onerror = function (event) {
    loadingStatus.innerText = 'Error processing file';
  };
  reader.readAsArrayBuffer(file);
  dropZone.classList.add('hidden');
}

function processGDS(filename, data) {
  gdsProcessorWorker.postMessage(
    {
      type: WORKER_MSG_TYPE.PROCESS_GDS,
      filename: `/uploaded/${filename}`,
      opt_just_lines: false,
      data: data,
    },
    [data.buffer],
  );
}

function processCells() {
  gdsProcessorWorker.postMessage({ type: WORKER_MSG_TYPE.PROCESS_CELLS, opt_just_lines: false });
}

function initProcessLayers() {
  const process_layers = PDK_LAYERS[PDK];

  for (let i = 0; i < process_layers.length; i++) {
    let layer_data = process_layers[i];

    gdsProcessorWorker.postMessage({
      type: WORKER_MSG_TYPE.ADD_PROCESS_LAYER,
      layer_number: layer_data.layer_number,
      layer_datatype: layer_data.layer_datatype,
      name: layer_data.name,
      zmin: layer_data.zmin,
      zmax: layer_data.zmax,
    });

    // ToDo: Change layer_visual_order calculation (needed for Separate Layer feature) so it's not dependent on layer declaration order
    let layer_visual_order = i;
    GDS.addLayer(
      layer_data.layer_number,
      layer_data.layer_datatype,
      layer_data.name,
      layer_visual_order,
      layer_data.color,
    );
  }
}

async function fetchWithProgressArrayBuffer(url) {
  try {
    const response = await fetch(url);

    // Check if the response status is not OK
    if (!response.ok) {
      throw new Error(`HTTP error! Status: ${response.status} - ${response.statusText}`);
    }

    // Get the total content length from the headers
    const contentLength = response.headers.get('content-length');
    if (!contentLength) {
      console.warn('Unable to retrieve content-length. Progress tracking will not work.');
      loadingStatus.innerText = 'Error loading file';
      return response.arrayBuffer(); // Fallback to standard ArrayBuffer
    }

    const total = parseInt(contentLength, 10);
    let loaded = 0;

    // Create an array to store the chunks
    const chunks = [];
    const reader = response.body.getReader();

    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      // Track progress
      loaded += value.length;
      const progress = ((loaded / total) * 100).toFixed(0);
      // console.log(`Progress: ${progress}%`);
      loadingStatus.innerText = `${progress}%`;

      // Store the chunk
      chunks.push(value);
    }

    // Concatenate all chunks into a single ArrayBuffer
    const fullArray = new Uint8Array(loaded);
    let position = 0;

    for (const chunk of chunks) {
      fullArray.set(chunk, position);
      position += chunk.length;
    }

    return fullArray.buffer; // Return as ArrayBuffer
  } catch (error) {
    console.error('Fetch error:', error);
    throw error; // Re-throw the error to allow the caller to handle it
  }
}

function init3D() {
  scene = new THREE.Scene();

  raycaster = new THREE.Raycaster();
  mouse = new THREE.Vector2();
  mouse_moved = false;

  camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 10000);

  resetRenderer();

  let section_renderer_width = 400;
  let section_renderer_height = 400;
  section_view_size = section_renderer_width / 80;
  section_camera = new THREE.OrthographicCamera(
    -section_view_size,
    section_view_size,
    section_view_size,
    -section_view_size,
    0,
    1,
  );
  section_camera.position.x = 0;
  section_camera.position.y = 0;
  section_camera.position.z = 0;
  section_camera.up.x = 0;
  section_camera.up.y = 0;
  section_camera.up.z = 1;
  section_camera.lookAt(50, 0, 0);

  section_renderer = new THREE.WebGLRenderer({
    antialias: performanceSettings.antialias,
    logarithmicDepthBuffer: performanceSettings.logarithmicDepthBuffer,
  });
  section_renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  section_renderer.domElement.id = 'SECTION_RENDERER';
  section_renderer.setSize(section_renderer_width, section_renderer_height);
  crossSectionDiv.appendChild(section_renderer.domElement);

  camera.up.set(0, 0, 1);
  cameraControls.dispose();
  createCameraControls(new THREE.Vector3());

  scene.add(new THREE.HemisphereLight(0xffffff, 0xb3a8c4, 2.45));

  key_light = new THREE.DirectionalLight(0xfff1dc, 1.9);
  key_light.castShadow = true;
  key_light.shadow.mapSize.set(2048, 2048);
  key_light.shadow.radius = 3;
  scene.add(key_light);
  scene.add(key_light.target);

  const fill_light = new THREE.DirectionalLight(0xcfe0ff, 0.6);
  fill_light.position.set(60, 40, 30);
  scene.add(fill_light);

  floor_mesh = createFloor();
  scene.add(floor_mesh);

  section_renderer_box = new THREE.Box3();
  section_renderer_box.setFromCenterAndSize(
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(2, section_view_size * 2, section_view_size * 2),
  );
  section_renderer_box_helper = new THREE.Box3Helper(section_renderer_box, 0xdddddd);
  section_renderer_box_helper.layers.disable(1);
  scene.add(section_renderer_box_helper);

  animate();
}

function initGUI() {
  const gui = new GUI();

  let guiViewSettings = gui.addFolder('View Settings');
  guiViewSettings.open();

  guiLayersFolder = gui.addFolder('Layers');
  guiLayersFolder.open();

  guiInstancesFolder = gui.addFolder('Cells/Instances');
  guiInstancesFolder.close();

  let guiPerformanceSettings = gui.addFolder('Performance');
  guiPerformanceSettings.close();

  let guiExperimentalSettings = gui.addFolder('Experimental');
  guiExperimentalSettings.close();
  gui.close();
  viewSettings.gui = gui;

  // View Settings
  viewSettings['isoleate_selection_or_back'] = function () {
    isolateSelectionOrGoBack();
  };
  guiIsolateSelectionButton = guiViewSettings.add(viewSettings, 'isoleate_selection_or_back');
  guiIsolateSelectionButton.name('Isolate selection / Back');
  guiIsolateSelectionButton.disable();

  viewSettings['zoom_selection'] = function () {
    zoomSelection();
  };
  guiZoomSelectionButton = guiViewSettings.add(viewSettings, 'zoom_selection');
  guiZoomSelectionButton.name('Zoom selection');
  guiZoomSelectionButton.disable();

  guiViewSettings
    .add(viewSettings, 'filler_cells')
    .name('Filler cells')
    .listen()
    .onChange(function (new_value) {
      setFillerCellsVisibility(new_value);
    });
  guiViewSettings
    .add(viewSettings, 'top_cell_geometry')
    .name('Top cell geometry')
    .listen()
    .onChange(function (new_value) {
      setTopCellGeometryVisibility(new_value);
    });

  // List instances
  viewSettings.instances['_ ALL _'] = true;
  viewSettings.instances['_ SORT_BY _'] = 'Name';
  viewSettings.instances['list'] = [];
  guiInstancesFolder
    .add(viewSettings.instances, '_ ALL _')
    .name('ALL')
    .onChange(function (new_value) {
      for (let cell_name in GDS.view_stats.instances) {
        viewSettings.instances.list[cell_name] = new_value;
        setCellVisibility(cell_name, new_value);
      }
    });
  guiInstancesFolder
    .add(viewSettings.instances, '_ SORT_BY _')
    .options(['Name', 'Count'])
    .name('Sort By')
    .onChange(function (new_value) {
      buildInstancesNamesFolder(new_value);
    });

  // Performance Settings
  guiPerformanceSettings
    .add(performanceSettings, 'logarithmicDepthBuffer')
    .onChange(function (new_value) {
      resetRenderer(performanceSettings.antialias, performanceSettings.logarithmicDepthBuffer);
    });
  guiPerformanceSettings.add(performanceSettings, 'antialias').onChange(function (new_value) {
    resetRenderer(performanceSettings.antialias, performanceSettings.logarithmicDepthBuffer);
  });
  guiPerformanceSettings.add(performanceSettings, 'Show FPS').onChange(function (new_value) {
    show_fps_stats = new_value;
    fps_stats.domElement.hidden = !show_fps_stats;
  });

  // Experimental Settings
  guiExperimentalSettings.add(experimentalSettings, 'Show section').onChange(function (new_value) {
    setSectionViewVisibility(new_value);
  });
  experimentalSettings['Section size'] = section_view_size;
  guiExperimentalSettings
    .add(experimentalSettings, 'Section size', 3, 20, 0.1)
    .onChange(function (new_value) {
      section_view_size = new_value;
      updateSectionCamera();
    });
  guiExperimentalSettings
    .add(experimentalSettings, 'B&W depth colors')
    .onChange(function (new_value) {
      setBWModeOn(new_value);
    });
  guiExperimentalSettings.add(experimentalSettings, 'Auto rotation').onChange(function (new_value) {
    experimental_auto_rotation = new_value;
  });
  guiExperimentalSettings
    .add(experimentalSettings, 'Rotation speed', 0.0001, 0.05, 0.0005)
    .onChange(function (new_value) {
      experimental_auto_rotation_speed = new_value;
    });
  guiExperimentalSettings
    .add(experimentalSettings, 'Separate layers', 0, 10, 0.01)
    .listen()
    .onChange(function (new_value) {
      experimental_separate_layers_target = new_value;
      UI.setButtonActive('explode', new_value > 0);
    });
  guiExperimentalSettings
    .add(experimentalSettings, 'Original colors')
    .onChange(function (new_value) {
      setOriginalColors(new_value);
    });
  guiExperimentalSettings
    .add(experimentalSettings, 'Height stretch', 1, 6, 0.1)
    .listen()
    .onChange(function (new_value) {
      setHeightScale(new_value);
    });
  guiExperimentalSettings.add(experimentalSettings, 'Shadows').onChange(function (new_value) {
    key_light.castShadow = new_value;
  });
  guiExperimentalSettings.add(experimentalSettings, 'Outlines');
}

function updateGuiAfterLoad() {
  loadingStatus.hidden = true;
  viewSettings.layers_visibility['ALL'] = true;

  // Layers visibility
  guiLayersFolder.add(viewSettings.layers_visibility, 'ALL').onChange(function (new_value) {
    for (const [layer_id, layer] of Object.entries(GDS.layers)) {
      let material_visibility_prop = guiLayersFolder.children.find(function (child) {
        return child.property == layer.name;
      });

      material_visibility_prop.setValue(new_value);
    }
  });

  for (const [layer_id, layer] of Object.entries(GDS.layers)) {
    viewSettings.layers[layer.name] = layer;
    viewSettings.layers_visibility[layer.name] = true;
    let widget = guiLayersFolder
      .add(viewSettings.layers_visibility, layer.name)
      .listen()
      .onChange(function (new_value) {
        if (new_value) {
          camera.layers.enable(getTHREEJSLayerFromGDSLayer(viewSettings.layers[this._name]));
          section_camera.layers.enable(
            getTHREEJSLayerFromGDSLayer(viewSettings.layers[this._name]),
          );
          raycaster.layers.enable(getTHREEJSLayerFromGDSLayer(viewSettings.layers[this._name]));
        } else {
          camera.layers.disable(getTHREEJSLayerFromGDSLayer(viewSettings.layers[this._name]));
          section_camera.layers.disable(
            getTHREEJSLayerFromGDSLayer(viewSettings.layers[this._name]),
          );
          raycaster.layers.disable(getTHREEJSLayerFromGDSLayer(viewSettings.layers[this._name]));
        }
        refreshLegend();
      });
    widget.domElement.style =
      'border-left: 5px solid #' +
      layer.threejs_material.color.getHexString(THREE.LinearSRGBColorSpace) +
      ';';
  }

  initLegend();
  UI.showViewerUi();
}

function buildInstancesNamesFolder(sorted_by, rebuild = false) {
  if (guiInstancesNamesFolder) {
    guiInstancesNamesFolder.destroy();
  }

  let sorted_cell_names = Object.keys(GDS.view_stats.instances);

  guiInstancesNamesFolder = guiInstancesFolder.addFolder(
    'Cell types: ' + sorted_cell_names.length + ' - Instances: ' + GDS.view_stats.total_instances,
  );

  if (sorted_by == 'Name') {
    sorted_cell_names.sort();
  } else {
    sorted_cell_names.sort(function (a, b) {
      return GDS.view_stats.instances[b] - GDS.view_stats.instances[a];
    });
  }

  for (let i in sorted_cell_names) {
    const cell_name = sorted_cell_names[i];
    if (rebuild) viewSettings.instances.list[cell_name] = true;
    guiInstancesNamesFolder
      .add(viewSettings.instances.list, cell_name)
      .name(cell_name + ' (x' + GDS.view_stats.instances[cell_name] + ')')
      .listen()
      .onChange(function (new_value) {
        setCellVisibility(cell_name, new_value);
      });
  }
}

function animate() {
  requestAnimationFrame(animate);

  // Elapsed time for framerate independent animation
  let elapsed_time_ms = performance.now() - animation_last_time;
  animation_last_time = performance.now();

  if (cameraAnimmation.animate) {
    const lerp = 1 - Math.exp(-elapsed_time_ms / 110);
    camera.position.lerp(cameraAnimmation.positionTarget, lerp);
    cameraControls.target.lerp(cameraAnimmation.lookAtTarget, lerp);
    const remaining = camera.position.distanceTo(cameraAnimmation.positionTarget);
    if (remaining < cameraAnimmation.positionTarget.distanceTo(cameraControls.target) * 0.004) {
      cameraAnimmation.animate = false;
      camera.position.copy(cameraAnimmation.positionTarget);
      cameraControls.target.copy(cameraAnimmation.lookAtTarget);
    }
  }
  cameraControls.update();

  const moving =
    cameraAnimmation.animate ||
    experimental_auto_rotation ||
    experimental_separate_layers_level != experimental_separate_layers_target;
  if (
    experimental_auto_rotation ||
    experimental_separate_layers_level != experimental_separate_layers_target
  ) {
    renderer.shadowMap.needsUpdate = true;
  }
  setReducedQuality(heavy_design && (moving || performance.now() - last_motion < MOTION_SETTLE_MS));

  if (!moving && pending_frames <= 0) return;
  pending_frames--;

  const distance = camera.position.distanceTo(cameraControls.target);
  camera.near = Math.max(0.01, distance / 100);
  camera.far = distance * 20 + 1000;
  camera.updateProjectionMatrix();

  // Auto rotation
  if (experimental_auto_rotation && scene_root_group) {
    let scene_center = new THREE.Vector3();
    GDS.root_node.scene_bounding_box.getCenter(scene_center);
    let mov_x = scene_center.x;
    let mov_y = scene_center.y;
    scene_root_group.translateX(mov_x);
    scene_root_group.translateY(mov_y);
    scene_root_group.rotateZ(experimental_auto_rotation_speed * (elapsed_time_ms / 60));
    scene_root_group.translateX(-mov_x);
    scene_root_group.translateY(-mov_y);
  }

  // Separate Layers
  if (experimental_separate_layers_level != experimental_separate_layers_target) {
    const ease_ratio = 0.2;
    experimental_separate_layers_level =
      experimental_separate_layers_level * (1 - ease_ratio) +
      ease_ratio * experimental_separate_layers_target;
    if (Math.abs(experimental_separate_layers_level - experimental_separate_layers_target) < 0.01) {
      experimental_separate_layers_level = experimental_separate_layers_target;
    }

    positionLayers();
  }

  renderScene();

  // Debug FPS
  if (show_fps_stats) fps_stats.update();
}

function setCellVisibility(cell_name, visible) {
  const meshes_names = GDS.cells[cell_name].meshes_names;

  for (let i = 0; i < meshes_names.length; i++) {
    if (GDS.meshes[meshes_names[i]].threejs_instanced_mesh != null)
      GDS.meshes[meshes_names[i]].threejs_instanced_mesh.visible = visible;
  }
}

function setSectionViewVisibility(sectionViewEnabled) {
  experimental_show_section_on = sectionViewEnabled;
  section_renderer.domElement.parentElement.hidden = !sectionViewEnabled;
  section_renderer_box_helper.visible = sectionViewEnabled;
}

function isFillerCell(name) {
  // IHP sg13g2 / sg13cmos5l
  if (
    (name.startsWith('sg13g2_') || name.startsWith('sg13cmos5l_')) &&
    (name.includes('_fill_') || name.includes('_decap_'))
  ) {
    return true;
  }

  // Skywater 130 and GF180MCU:
  return (
    name.indexOf('__fill') != -1 || name.indexOf('__decap') != -1 || name.indexOf('__tap') != -1
  );
}

function setFillerCellsVisibility(visible) {
  const instances_changed = [];

  viewSettings.filler_cells = visible;

  // ToDo: Maintaing a list of cells used in current view. Use GDS.view_stats?
  for (let cell_name in GDS.cells) {
    if (isFillerCell(cell_name)) {
      setCellVisibility(cell_name, visible);

      viewSettings.instances.list[cell_name] = visible; //instances_changed[instance_name];
    }
  }
}

function setTopCellGeometryVisibility(visible) {
  viewSettings.top_cell_geometry = visible;

  const cell = GDS.cells[GDS.root_node.cell_name];

  for (let i = 0; i < cell.meshes_names.length; i++) {
    const mesh = GDS.meshes[cell.meshes_names[i]];
    const layer_name = GDS.layers[GDS.makeLayerId(mesh.layer_number, mesh.layer_datatype)].name;
    if (layer_name != 'substrate') mesh.threejs_instanced_mesh.visible = visible;
  }

  // for (var i = 0; i < GDS.root_node.children.length; i++) {
  //   const node = GDS.root_node.children[i];
  //   if (node.mesh != undefined) {
  //     if (parser.instancedMeshes[node.mesh].material.name != 'substrate')
  //       parser.instancedMeshes[node.mesh].visible = visile;
  //   }
  // }
}

function setBWModeOn(bw_mode_on) {
  if (bw_mode_on == experimental_bw_mode_on) return;
  experimental_bw_mode_on = bw_mode_on;

  let index = 0;
  for (let layer_id in GDS.layers) {
    const material = GDS.layers[layer_id].threejs_material;
    if (bw_mode_on) {
      experimental_bw_mode_prev_state.push({
        metalness: material.metalness,
        roughness: material.roughness,
        color: material.color.clone(),
      });
      material.metalness = 0;
      material.roughness = 1;
      material.color.r = material.color.g = material.color.b = 0.06 + 0.04 * index;
    } else {
      material.metalness = experimental_bw_mode_prev_state[index].metalness;
      material.roughness = experimental_bw_mode_prev_state[index].roughness;
      material.color = experimental_bw_mode_prev_state[index].color.clone();
    }

    index++;
  }
  if (!bw_mode_on) experimental_bw_mode_prev_state = [];
  refreshLegend();
}

function clearSelection() {
  turnOffHighlight();
  informationDiv.innerHTML = '';
  if (isolation_history && isolation_history.length > 0) {
    const back_node = isolation_history[isolation_history.length - 1];
    const item = document.createElement('div');
    item.innerHTML = "back to <a href='#'>" + nodeName(back_node) + ' </a>';
    item.className = 'selection_link';
    item.onmousedown = function () {
      isolation_history.pop();
      buildScene(back_node);
    };
    informationDiv.appendChild(item);

    guiIsolateSelectionButton.enable();
    guiIsolateSelectionButton.name('Back to ' + nodeName(back_node));
  } else {
    guiIsolateSelectionButton.name('Isolate selection / Back');
    guiIsolateSelectionButton.disable();
  }
  guiZoomSelectionButton.name('Zoom selection');
  guiZoomSelectionButton.disable();

  selected_object = undefined;
  if (selection_helper) {
    scene_root_group.remove(selection_helper);
    // selection_helper = undefined;
  }
}

function selectNode(graph_node) {
  // Display selection info:
  let infoHTML = '<br />SELECTION:<br />';
  informationDiv.innerHTML += infoHTML;
  let tree_list = [];
  let current_node = graph_node;
  while (current_node != undefined) {
    tree_list.push(current_node);
    current_node = current_node.parent;
  }
  let padding = 0;
  for (let j = tree_list.length - 1; j >= 0; j--) {
    const item = document.createElement('div');
    const tree_node = tree_list[j];
    // const class_text = tree_node.instance_name ? '( ' + tree_node.cell_name + ' )' : '';
    // item.innerHTML = "<a href='#'>" + tree_node.instance_name + ' </a>' + class_text;

    item.innerHTML = "<a href='#'>" + nodeName(tree_node) + ' </a>';

    item.className = 'selection_link';
    item.style.paddingLeft = padding + 'px';
    item.onmousedown = function () {
      isolation_history.push(GDS.root_node);
      buildScene(tree_node);
    };
    informationDiv.appendChild(item);
    padding += 5;
  }
  // informationDiv.innerHTML = infoHTML;

  selected_object = graph_node;
  highlightObject(graph_node);

  if (selection_helper == undefined) {
    selection_helper = new THREE.Box3Helper(selected_object.scene_bounding_box);
  } else {
    selection_helper.box = selected_object.scene_bounding_box;
  }

  scene_root_group.add(selection_helper);

  guiIsolateSelectionButton.enable();
  guiIsolateSelectionButton.name('Isolate: ' + nodeName(graph_node));

  guiZoomSelectionButton.enable();
  guiZoomSelectionButton.name('Zoom: ' + nodeName(graph_node));
}

function selectParent() {
  if (selected_object != null) {
    if (selected_object == GDS.root_node) return;
    const parent = selected_object.parent;
    if (parent != null) {
      clearSelection();
      selectNode(parent);
      zoomSelection();
    }
  }
}

function selectFirstChild() {
  if (selected_object != null) {
    if (selected_object.children.length > 0) {
      const first_child = selected_object.children[0];
      clearSelection();
      selectNode(first_child);
      zoomSelection();
    }
  }
}

function selectNextSibling() {
  // Select next sibling
  if (selected_object != null) {
    const parent = selected_object.parent;
    if (parent != null) {
      // selectNode(parent);
      for (let i = 0; i < parent.children.length; i++) {
        if (parent.children[i] == selected_object) {
          if (i < parent.children.length - 1) {
            clearSelection();
            selectNode(parent.children[i + 1]);
            // zoomSelection();
            moveCameraToNode(selected_object);
          }
          break;
        }
      }
    }
  }
}

function selectPrevSibling() {
  // Select prev sibling
  if (selected_object != null) {
    const parent = selected_object.parent;
    if (parent != null) {
      // selectNode(parent);
      for (let i = 0; i < parent.children.length; i++) {
        if (parent.children[i] == selected_object) {
          if (i > 0) {
            clearSelection();
            selectNode(parent.children[i - 1]);
            // zoomSelection();
            moveCameraToNode(selected_object);
          }
          break;
        }
      }
    }
  }
}

function isolateSelectionOrGoBack() {
  if (selected_object) {
    if (selected_object != GDS.root_node) {
      isolation_history.push(GDS.root_node);
      buildScene(selected_object);
    }
  } else {
    if (isolation_history.length > 0) {
      buildScene(isolation_history.pop());
    }
  }
}

function setCameraInitialPosition(node) {
  if (node) {
    const center = getViewCenter(node);
    const start = new THREE.Vector3();
    getCameraPositionForFitInView(node.scene_bounding_box, start, VIEW_TOP);
    camera.position.copy(start).sub(center).multiplyScalar(1.6).add(center);
    cameraControls.target.copy(center);
    camera.lookAt(center);
  }
}

function zoomNode(node) {
  if (node) {
    getCameraPositionForFitInView(
      node.scene_bounding_box,
      cameraAnimmation.positionTarget,
      view_direction,
    );
    cameraAnimmation.lookAtTarget.copy(getViewCenter(node));
    cameraAnimmation.animate = true;
  }
}

function moveCameraToNode(node) {
  if (node) {
    const center = getViewCenter(node);
    cameraAnimmation.positionTarget.copy(camera.position).sub(cameraControls.target).add(center);
    cameraAnimmation.lookAtTarget.copy(center);
    cameraAnimmation.animate = true;
  }
}

function createCameraControls(target) {
  cameraControls = new OrbitControls.OrbitControls(camera, renderer.domElement);
  cameraControls.target.copy(target);
  cameraControls.enableDamping = true;
  cameraControls.dampingFactor = 0.12;
  cameraControls.addEventListener('change', () => {
    last_motion = performance.now();
    requestRender(false);
  });
  cameraControls.addEventListener('start', () => {
    cameraAnimmation.animate = false;
    UI.hideTooltip();
  });
  cameraControls.update();
}

function zoomSelection() {
  if (selected_object) {
    zoomNode(selected_object);
  }
}

function highlightObject(graph_node) {
  if (graph_node == GDS.root_node) return;

  highlighted_objects.push(graph_node);

  const cell = GDS.cells[graph_node.cell_name];

  for (let i = 0; i < cell.meshes_names.length; i++) {
    const color = new THREE.Color();
    const instancedMesh = GDS.meshes[cell.meshes_names[i]].threejs_instanced_mesh;

    instancedMesh.getColorAt(graph_node.instanced_mesh_idx, color);
    highlighted_prev_colors.push(color.clone());

    instancedMesh.setColorAt(graph_node.instanced_mesh_idx, highlight_color);
    instancedMesh.instanceColor.needsUpdate = true;
  }
}

function turnOffHighlight() {
  for (let i = 0; i < highlighted_objects.length; i++) {
    const graph_node = highlighted_objects[i];

    const cell = GDS.cells[graph_node.cell_name];
    for (let i = 0; i < cell.meshes_names.length; i++) {
      const instancedMesh = GDS.meshes[cell.meshes_names[i]].threejs_instanced_mesh;
      instancedMesh.setColorAt(graph_node.instanced_mesh_idx, highlighted_prev_colors[i].clone());
      instancedMesh.instanceColor.needsUpdate = true;
    }
  }
  highlighted_objects = [];
  highlighted_prev_colors = [];
}

function getViewBox(bounding_box) {
  const box = bounding_box.clone();
  box.max.z += experimental_separate_layers_target * layer_gap * topRank();
  box.min.z *= height_scale;
  box.max.z *= height_scale;
  return box;
}

function getViewCenter(node) {
  return getViewBox(node.scene_bounding_box).getCenter(new THREE.Vector3());
}

function getCameraPositionForFitInView(bounding_box, new_position, direction) {
  const box = getViewBox(bounding_box);
  const center = box.getCenter(new THREE.Vector3());
  const right = new THREE.Vector3(0, 0, 1).cross(direction).normalize();
  const up = direction.clone().cross(right);
  const tan_v = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const side_panel = window.innerWidth > 900 ? 0.62 : 0.94;
  const tan_h = tan_v * camera.aspect * side_panel;

  let distance = 0;
  for (let i = 0; i < 8; i++) {
    const corner = new THREE.Vector3(
      i & 1 ? box.max.x : box.min.x,
      i & 2 ? box.max.y : box.min.y,
      i & 4 ? box.max.z : box.min.z,
    ).sub(center);
    const depth = corner.dot(direction);
    distance = Math.max(
      distance,
      depth + Math.abs(corner.dot(right)) / tan_h,
      depth + Math.abs(corner.dot(up)) / (tan_v * 0.8),
    );
  }

  new_position
    .copy(direction)
    .multiplyScalar(distance * 0.97)
    .add(center);
}
function resetRenderer(
  antialias = performanceSettings?.antialias ?? true,
  logarithmicDepthBuffer = performanceSettings?.logarithmicDepthBuffer ?? false,
) {
  if (renderer != undefined) {
    document.body.removeChild(document.getElementById('MAIN_RENDERER'));
    effects.dispose();
    renderer.dispose();
  }

  renderer = new THREE.WebGLRenderer({
    antialias,
    logarithmicDepthBuffer,
  });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.domElement.id = 'MAIN_RENDERER';
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  effects = createEffects(renderer, antialias ? 4 : 0);

  document.body.appendChild(renderer.domElement);

  let target = new THREE.Vector3();
  if (cameraControls) {
    target = cameraControls.target.clone();
    cameraControls.dispose();
  }
  createCameraControls(target);
}

window.onresize = function () {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  effects.setSize();
};

function initWindowEvents() {
  window.onkeyup = function (event) {
    if (tour_step >= 0) {
      const steps = { ArrowRight: 1, ArrowLeft: -1 };
      if (steps[event.key]) return showTourStep(tour_step + steps[event.key]);
      if (event.key == 'Escape') return stopTour();
    }
    switch (event.key) {
      case '1':
        setFillerCellsVisibility(!viewSettings.filler_cells);
        break;
      case '2':
        setTopCellGeometryVisibility(!viewSettings.top_cell_geometry);
        break;
      case '3':
        isolateSelectionOrGoBack();
        break;
      case '4':
        zoomSelection();
        break;
      case 'Escape':
        clearSelection();
        break;
      case 'ArrowUp':
        selectParent();
        break;
      case 'ArrowDown':
        selectFirstChild();
        break;
      case 'ArrowRight':
        selectNextSibling();
        break;
      case 'ArrowLeft':
        selectPrevSibling();
        break;
    }
  };

  window.onmousemove = function (event) {
    mouse_moved = true;
    scheduleHover(event);

    if (event.target != renderer.domElement) return;

    if (experimental_show_section_on) {
      let mouse = new THREE.Vector3();
      let pos = new THREE.Vector3();

      mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
      mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
      mouse.z = 0.5;

      mouse.unproject(camera);
      mouse.sub(camera.position).normalize();

      let ray = new THREE.Ray(camera.position, mouse);
      let plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -2);
      let point = new THREE.Vector3();
      ray.intersectPlane(plane, point);

      // section_camera.position.x = point.x;
      section_camera.position.x = point.x;
      section_camera.position.y = point.y;
      section_camera.near = -1;
      section_camera.far = 1;
      section_camera.updateProjectionMatrix();

      let camera_width = section_camera.right - section_camera.left;
      let camera_height = section_camera.top - section_camera.bottom;
      section_renderer_box.set(
        new THREE.Vector3(
          section_camera.position.x + section_camera.near,
          section_camera.position.y - camera_width / 2,
          section_camera.position.z - camera_height / 2,
        ),
        new THREE.Vector3(
          section_camera.position.x + section_camera.far,
          section_camera.position.y + camera_width / 2,
          section_camera.position.z + camera_height / 2,
        ),
      );
    }
  };

  window.onmousedown = function (event) {
    if (event.target != renderer.domElement) return;
    mouse_down_time = performance.now();
    mouse_moved = false;
  };

  window.onmouseup = function (event) {
    if (event.target != renderer.domElement) return;

    const elapsed_time_ms = performance.now() - mouse_down_time;
    if (event.button != 0 || (elapsed_time_ms > 100 && mouse_moved)) return;

    clearSelection();
    clearTimeout(hover_timer);
    UI.hideTooltip();

    mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
    mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(mouse, camera);

    const intersections = raycaster.intersectObject(scene, true);

    // console.log("Raycast intersections:");
    if (intersections.length > 0) {
      for (var i = 0; i < intersections.length; i++) {
        // console.log(intersections[i].object);

        if (intersections[i].object.isInstancedMesh && intersections[i].object.visible) {
          let mesh = intersections[i].object;
          let instanceId = intersections[i].instanceId;

          let clicked_node = GDS.meshes[mesh.name].instances[instanceId].node;

          selectNode(clicked_node);

          // Just first intersection
          break;
        }
      }
    }
  };
}

function getTHREEJSLayerFromGDSLayer(gds_layer) {
  return getTHREEJSLayerFromGDSLayerId(
    GDS.makeLayerId(gds_layer.layer_number, gds_layer.layer_datatype),
  );
}

function getTHREEJSLayerFromGDSLayerId(gds_layer_id) {
  return Object.keys(GDS.layers).indexOf(gds_layer_id) + 1;
}

function updateSectionCamera() {
  section_camera.left = -section_view_size;
  section_camera.right = section_view_size;
  section_camera.top = section_view_size;
  section_camera.bottom = -section_view_size;
}

function cleanScene() {
  clearSelection();

  for (const mesh_name in GDS.meshes) {
    let mesh = GDS.meshes[mesh_name];
    if (mesh.instances.length == 0) continue;

    if (mesh.threejs_lines != null) mesh.threejs_lines.geometry.dispose();

    if (mesh.threejs_instanced_mesh != null) mesh.threejs_instanced_mesh.dispose();

    mesh.instances = [];
  }

  if (scene_root_group != undefined) {
    scene.remove(scene_root_group);

    //  scene_root_group = undefined; ??
  }

  GDS.root_node = null;
  GDS.nodes = [];

  // Stats
  GDS.view_stats = {};
  GDS.view_stats.instances = {};
  GDS.view_stats.total_instances = 0;

  instanceClassTitleDiv.innerHTML = '';
}

function buildSceneDoNodeCalcs(node, parent_matrix) {
  const node_matrix = node.matrix.clone();
  node_matrix.premultiply(parent_matrix);

  const cell = GDS.cells[node.cell_name];

  // Stats
  if (GDS.view_stats.instances[node.cell_name] == undefined) {
    GDS.view_stats.instances[node.cell_name] = 1;
  } else {
    GDS.view_stats.instances[node.cell_name]++;
  }
  GDS.view_stats.total_instances++;

  for (let j = 0; j < cell.meshes_names.length; j++) {
    let mesh_bounding_box;
    const mesh_name = cell.meshes_names[j];

    let instance_data = {
      name: mesh_name,
      matrix: node_matrix,
      node: node,
    };

    GDS.meshes[mesh_name].instances.push(instance_data);

    mesh_bounding_box = GDS.meshes[mesh_name].threejs_mesh.geometry.boundingBox.clone();
    mesh_bounding_box.applyMatrix4(node_matrix);

    if (node.scene_bounding_box == null) {
      node.scene_bounding_box = mesh_bounding_box.clone();
    } else {
      node.scene_bounding_box.union(mesh_bounding_box);
    }
  }

  for (let i = 0; i < GDS.cells[node.cell_name].references.length; i++) {
    const child_ref = GDS.cells[node.cell_name].references[i];
    const child_node = GDS.addNode(
      child_ref.cell_name,
      child_ref.instance_name,
      child_ref.matrix,
      node,
    );

    // const matrix = child_node.matrix.clone();
    // matrix.premultiply(node_matrix);

    // if (child_node.children.length > 0) {
    buildSceneDoNodeCalcs(child_node, node_matrix);
    if (node.scene_bounding_box == null) {
      node.scene_bounding_box = child_node.scene_bounding_box.clone();
    } else {
      node.scene_bounding_box.union(child_node.scene_bounding_box);
    }
    // }
    node.children.push(child_node);
  }

  if (node.scene_bounding_box == null) {
    node.scene_bounding_box = new THREE.Box3();
  }

  // node.scene_bounding_box = node_bounding_box;
}

function buildMeshesScene(top_node, main_matrix) {
  let main_bounding_box = undefined;

  for (const mesh_name in GDS.meshes) {
    let mesh = GDS.meshes[mesh_name];
    if (mesh.instances.length == 0) continue;

    let reference_mesh = mesh.threejs_mesh;

    // Create Instanced Mesh
    let instanced_mesh = new THREE.InstancedMesh(
      reference_mesh.geometry,
      reference_mesh.material,
      mesh.instances.length,
    );

    instanced_mesh.layers.set(
      getTHREEJSLayerFromGDSLayerId(GDS.makeLayerId(mesh.layer_number, mesh.layer_datatype)),
    );

    instanced_mesh.name = reference_mesh.name;
    instanced_mesh.castShadow = true;
    instanced_mesh.receiveShadow = true;
    instanced_mesh.position.z = layerOffset(
      GDS.makeLayerId(mesh.layer_number, mesh.layer_datatype),
    );

    let color = new THREE.Color(1, 1, 1);
    for (let j = 0; j < mesh.instances.length; j++) {
      const matrix = mesh.instances[j].matrix;
      const instances_bounding_box = instanced_mesh.geometry.boundingBox.clone();

      instances_bounding_box.applyMatrix4(matrix);
      instanced_mesh.setMatrixAt(j, matrix);
      instanced_mesh.setColorAt(j, color);

      if (main_bounding_box == undefined) {
        main_bounding_box = instances_bounding_box.clone();
      } else {
        main_bounding_box.union(instances_bounding_box);
      }

      // ToDo: this gets assigned several times? Can it get different numbers? Review.
      mesh.instances[j].node.instanced_mesh_idx = j;
    }

    scene_root_group.add(instanced_mesh);
    mesh.threejs_instanced_mesh = instanced_mesh;
  }

  scene.add(scene_root_group);
}

function buildScene(node, reset_camera = true) {
  cleanScene();

  scene_root_group = new THREE.Group();

  let main_matrix = new THREE.Matrix4();

  if (node == null) {
    GDS.root_node = GDS.addNode(GDS.top_cells[0], GDS.top_cells[0], new THREE.Matrix4(), null);
  } else {
    node.scene_bounding_box = null;
    GDS.root_node = node;
  }

  buildSceneDoNodeCalcs(GDS.root_node, main_matrix);

  buildMeshesScene(GDS.root_node, main_matrix);

  applyQuality();
  fitSceneToDesign();
  prepareExplodedView();
  buildSurfaces();
  buildBlockMap();

  // // Test for checking nodes bounding boxes
  // // Those bounding boxes could then be used to filter objects for raycasting
  // let bbox_root_group = new THREE.Group();
  // const parent_node = GDS.root_node;
  // for (let i = 0; parent_node.children && i < parent_node.children.length; i++) {
  //   const child_node = parent_node.children[i];
  //   if(child_node.scene_bounding_box) {
  //     const box = new THREE.Box3Helper(child_node.scene_bounding_box);
  //     box.name = "BBBOX_" + child_node.instance_name;
  //     box.visible = false;
  //     bbox_root_group.add(box);
  //   }
  // }
  // scene.add(bbox_root_group);

  if (reset_camera) {
    // Set the position for the first time we use the camera
    if (!cameraAnimmation.initialized) {
      cameraAnimmation.initialized = true;
      setCameraInitialPosition(GDS.root_node);
    }

    zoomNode(GDS.root_node);
  }

  if (GDS.root_node.instance_name) {
    instanceClassTitleDiv.innerHTML =
      GDS.root_node.instance_name + ' (' + GDS.root_node.cell_name + ')';
  } else {
    instanceClassTitleDiv.innerHTML = GDS.root_node.cell_name;
  }

  viewSettings.filler_cells = true;
  viewSettings.top_cell_geometry = true;
  buildInstancesNamesFolder(viewSettings.instances['_ SORT_BY _'], true);
}

function createFloor() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const context = canvas.getContext('2d');
  context.filter = 'blur(18px)';
  context.fillStyle = 'rgba(45, 40, 80, 0.38)';
  context.fillRect(48, 48, 160, 160);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(canvas),
      transparent: true,
      depthWrite: false,
    }),
  );
  floor.visible = false;
  return floor;
}

function fitSceneToDesign() {
  const box = GDS.root_node.scene_bounding_box;
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  chip_height = Math.max(size.z, 0.001);
  const width = Math.max(size.x, size.y, 0.001);
  const stretch = THREE.MathUtils.clamp((0.14 * width) / chip_height, 1, 3);
  experimentalSettings['Height stretch'] = Math.round(stretch * 10) / 10;
  setHeightScale(experimentalSettings['Height stretch']);

  floor_mesh.visible = true;
  floor_mesh.scale.set(size.x * 1.6, size.y * 1.6, 1);
}

function setHeightScale(scale) {
  height_scale = scale;
  if (!scene_root_group || !GDS.root_node) return;
  scene_root_group.scale.z = scale;
  updateLayerGap();
  UI.setHeightNote(scale);

  const box = GDS.root_node.scene_bounding_box;
  const center = box.getCenter(new THREE.Vector3());
  const radius = box.getSize(new THREE.Vector3()).length() * 0.6 + 0.001;
  floor_mesh.position.set(center.x, center.y, box.min.z * scale - radius * 0.08);
  if (die_mesh) scaleDie(die_mesh, box.min.z, scale);

  key_light.target.position.set(center.x, center.y, 0);
  key_light.position.set(center.x - radius, center.y - radius * 0.4, radius * 1.2);
  const shadow_camera = key_light.shadow.camera;
  shadow_camera.left = shadow_camera.bottom = -radius;
  shadow_camera.right = shadow_camera.top = radius;
  shadow_camera.near = radius * 0.05;
  shadow_camera.far = radius * 4;
  shadow_camera.updateProjectionMatrix();
  key_light.shadow.bias = -0.0002;
  key_light.shadow.normalBias = radius * 0.0006;
}

function renderScene() {
  updateBlockMap();
  updateExplodedLabels();
  const black = experimental_bw_mode_on;
  const sky = SKIES[UI.isDark() ? 'dark' : 'light'];
  effects.setSky(black ? [0, 0, 0] : sky.top, black ? [0, 0, 0] : sky.bottom);
  scene.background = null;

  const all_layers = camera.layers.mask;
  if (heavy_design) hideFineDetail();

  if (reduced_quality && renderer.shadowMap.needsUpdate) shadows_stale = true;

  if (
    experimentalSettings.Outlines &&
    !reduced_quality &&
    !performanceSettings.logarithmicDepthBuffer &&
    !black
  ) {
    effects.render(scene, camera);
  } else {
    const flat = black ? [0, 0, 0] : sky.bottom;
    renderer.setClearColor(new THREE.Color().setRGB(...flat, THREE.LinearSRGBColorSpace), 1);
    renderer.render(scene, camera);
  }
  camera.layers.mask = all_layers;

  if (experimental_show_section_on) {
    const stretch = scene_root_group ? scene_root_group.scale.z : 1;
    if (scene_root_group) scene_root_group.scale.z = 1;
    const map_visible = block_map?.group.visible;
    if (block_map) block_map.group.visible = false;
    const floor_visible = floor_mesh.visible;
    floor_mesh.visible = false;
    scene.background = new THREE.Color(0);
    section_renderer.render(scene, section_camera);
    scene.background = null;
    floor_mesh.visible = floor_visible;
    if (block_map) block_map.group.visible = map_visible;
    if (scene_root_group) scene_root_group.scale.z = stretch;
  }
}

function setOriginalColors(original) {
  const bw = experimental_bw_mode_on;
  if (bw) setBWModeOn(false);
  for (const layer of Object.values(GDS.layers)) {
    layer.threejs_material.color.copy(original ? layer.pdk_color : layer.friendly_color);
  }
  if (bw) setBWModeOn(true);
  refreshLegend();
}

function layersOfEntry(entry) {
  return Object.values(GDS.layers).filter((layer) => layer.info.key == entry.key);
}

function layerController(layer) {
  return guiLayersFolder.controllers.find((controller) => controller.property == layer.name);
}

function initLegend() {
  const used = new Set(
    Object.values(GDS.meshes).map((mesh) =>
      GDS.makeLayerId(mesh.layer_number, mesh.layer_datatype),
    ),
  );
  const entries = new Map();
  Object.entries(GDS.layers)
    .filter(([layer_id]) => used.has(layer_id))
    .sort(
      (a, b) =>
        (a[1].info.key == 'plugs') - (b[1].info.key == 'plugs') ||
        b[1].visual_order - a[1].visual_order,
    )
    .forEach(([, layer]) => entries.set(layer.info.key, layer.info));

  refresh_legend = UI.buildLegend([...entries.values()], {
    onToggle(entry) {
      const layers = layersOfEntry(entry);
      const visible = layers.some((layer) => viewSettings.layers_visibility[layer.name]);
      for (const layer of layers) layerController(layer).setValue(!visible);
    },
    onHover(entry) {
      highlightEntry(entry);
    },
  });
  refreshLegend();
}

function refreshLegend() {
  if (!refresh_legend) return;
  refresh_legend(
    (entry) => layersOfEntry(entry).some((layer) => viewSettings.layers_visibility[layer.name]),
    (entry) =>
      '#' + layersOfEntry(entry)[0].threejs_material.color.getHexString(THREE.LinearSRGBColorSpace),
  );
}

function highlightEntry(entry) {
  if (experimental_bw_mode_on) return;
  for (const layer of Object.values(GDS.layers)) {
    const material = layer.threejs_material;
    const faded = entry != null && layer.info.key != entry.key;
    material.transparent = faded;
    material.opacity = faded ? 0.07 : 1;
    material.depthWrite = !faded;
    material.needsUpdate = true;
  }
}

function scheduleHover(event) {
  clearTimeout(hover_timer);
  UI.hideTooltip();
  if (heavy_design || event.buttons || event.target != renderer.domElement) return;
  const { clientX, clientY } = event;
  hover_timer = setTimeout(() => {
    const pointer = new THREE.Vector2(
      (clientX / window.innerWidth) * 2 - 1,
      -(clientY / window.innerHeight) * 2 + 1,
    );
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster
      .intersectObject(scene, true)
      .find((item) => item.object.isInstancedMesh && item.object.visible);
    if (!hit) return;
    const mesh = GDS.meshes[hit.object.name];
    const layer = GDS.layers[GDS.makeLayerId(mesh.layer_number, mesh.layer_datatype)];
    const node = mesh.instances[hit.instanceId].node;
    UI.showTooltip(
      clientX,
      clientY,
      layer.info.label,
      layer.info.text,
      `${layer.name} · ${nodeName(node)}`,
    );
  }, 120);
}

function initToolbar() {
  UI.initToolbar({
    view3d() {
      view_direction = VIEW_3D;
      zoomNode(GDS.root_node);
    },
    viewTop() {
      view_direction = VIEW_TOP;
      zoomNode(GDS.root_node);
    },
    explode() {
      const on = experimental_separate_layers_target == 0;
      const level = on ? EXPLODE_LEVEL : 0;
      if (on) {
        stopTour();
        setBlockMapVisible(false);
      }
      view_direction = on ? VIEW_EXPLODED : VIEW_3D;
      UI.setButtonActive('viewTop', false);
      experimental_separate_layers_target = level;
      experimentalSettings['Separate layers'] = level;
      zoomNode(GDS.root_node);
      return on;
    },
    spin() {
      experimental_auto_rotation = !experimental_auto_rotation;
      experimentalSettings['Auto rotation'] = experimental_auto_rotation;
      viewSettings.gui.controllersRecursive().forEach((c) => c.updateDisplay());
      return experimental_auto_rotation;
    },
    blocks() {
      stopTour();
      const on = !block_map?.group.visible;
      setBlockMapVisible(on);
      if (on) {
        view_direction = VIEW_TOP;
        UI.setButtonActive('viewTop', false);
        zoomNode(GDS.root_node);
      }
      return on;
    },
    tour() {
      return toggleRoute('tour');
    },
    read() {
      return toggleRoute('read');
    },
    write() {
      return toggleRoute('write');
    },
    dark() {
      return UI.toggleDark();
    },
    showAll() {
      resetView();
    },
  });
}

function nodeName(node) {
  if (node.instance_name && !node.instance_name.includes('?')) return node.instance_name;
  let top = node;
  while (top.parent) top = top.parent;
  return top == node ? node.cell_name : shortName(node.cell_name, top.cell_name);
}

function buildBlockMap() {
  stopTour();
  block_map?.dispose();
  blocks = findBlocks(GDS.root_node);
  block_map = blocks.length ? createBlockMap(blocks, pickBlock) : undefined;
  if (block_map) {
    scene_root_group.add(block_map.group);
    block_map.group.visible = false;
  }
  design_specs = measureDesign(GDS.root_node, blocks);
  showSpecs(design_specs);
  UI.setBlocksAvailable(blocks.length > 0);
}

function setBlockMapVisible(visible) {
  if (block_map) block_map.group.visible = visible;
  UI.setButtonActive('blocks', visible);
}

function topRank() {
  return Math.max(0, Object.keys(layer_ranks).length - 1);
}

function layerOffset(layer_id) {
  return experimental_separate_layers_level * layer_gap * (layer_ranks[layer_id] ?? 0);
}

function positionLayers() {
  for (const mesh of Object.values(GDS.meshes)) {
    if (!mesh.threejs_instanced_mesh) continue;
    mesh.threejs_instanced_mesh.position.z = layerOffset(
      GDS.makeLayerId(mesh.layer_number, mesh.layer_datatype),
    );
  }
}

function updateLayerGap() {
  const size = GDS.root_node.scene_bounding_box.getSize(new THREE.Vector3());
  layer_gap = (Math.max(size.x, size.y) * 0.012) / height_scale;
  positionLayers();
}

function prepareExplodedView() {
  layer_bases = {};
  for (const mesh of Object.values(GDS.meshes)) {
    const layer_id = GDS.makeLayerId(mesh.layer_number, mesh.layer_datatype);
    mesh.threejs_mesh.geometry.computeBoundingBox();
    const base = mesh.threejs_mesh.geometry.boundingBox.min.z;
    layer_bases[layer_id] = Math.min(base, layer_bases[layer_id] ?? base);
  }
  const used = Object.keys(layer_bases).sort(
    (a, b) => GDS.layers[a].visual_order - GDS.layers[b].visual_order,
  );
  layer_ranks = Object.fromEntries(used.map((layer_id, rank) => [layer_id, rank]));
  updateLayerGap();

  buildLayerLabels(
    used.map((layer_id) => {
      const { info, name } = GDS.layers[layer_id];
      return { layer_id, text: info.key == 'plugs' ? `${info.label} (${name})` : info.label };
    }),
  );
}

function updateExplodedLabels() {
  camera.updateMatrixWorld();
  updateLayerLabels(
    camera,
    experimental_separate_layers_level > 0.5 && !block_map?.group.visible,
    GDS.root_node.scene_bounding_box,
    ({ layer_id }) => (layer_bases[layer_id] + layerOffset(layer_id)) * height_scale,
    ({ layer_id }) => viewSettings.layers_visibility[GDS.layers[layer_id].name],
    ({ layer_id }) =>
      '#' + GDS.layers[layer_id].threejs_material.color.getHexString(THREE.LinearSRGBColorSpace),
  );
}

function updateBlockMap() {
  if (!block_map) return;
  const top =
    GDS.root_node.scene_bounding_box.max.z +
    experimental_separate_layers_level * layer_gap * topRank();
  camera.updateMatrixWorld();
  const active = tour_step >= 0 ? route[tour_step].block.id : null;
  const path =
    tour_step >= 0 && route_name != 'tour'
      ? route.slice(0, tour_step + 1).map((stop) => stop.block.id)
      : [];
  block_map.update(camera, height_scale, top, active, path);
}

function focusBlock(block) {
  view_direction = VIEW_3D;
  zoomNode({
    scene_bounding_box: block.main
      .clone()
      .expandByScalar(GDS.root_node.scene_bounding_box.getSize(new THREE.Vector3()).x * 0.08),
  });
}

function pickBlock(block) {
  startRoute('tour', blocks.indexOf(block), false);
}

function startRoute(name, step = 0, playing = name != 'tour') {
  if (!block_map) return;
  stopTour();
  route_name = name;
  route = name == 'tour' ? tourRoute(blocks) : flowRoute(name, blocks);
  UI.setButtonActive(name, true);
  setBlockMapVisible(true);
  if (name != 'tour') {
    view_direction = VIEW_TOP;
    zoomNode(GDS.root_node);
  }
  showTourStep(step, playing);
}

function showTourStep(step, playing = false) {
  clearTimeout(play_timer);
  tour_step = (step + route.length) % route.length;
  const stop = route[tour_step];
  if (route_name == 'tour') focusBlock(stop.block);
  if (playing && tour_step < route.length - 1) {
    play_timer = setTimeout(() => {
      showTourStep(tour_step + 1, true);
      requestRender();
    }, STEP_MS);
  } else {
    playing = false;
  }
  const kind = { tour: 'Tour', read: 'Reading', write: 'Writing' }[route_name];
  UI.showTour(
    { step: tour_step, total: route.length, kind, stop, playing },
    {
      back: () => showTourStep(tour_step - 1),
      next: () => showTourStep(tour_step + 1),
      play: () => showTourStep(tour_step == route.length - 1 ? 0 : tour_step, !playing),
      close: () => {
        stopTour();
        zoomNode(GDS.root_node);
      },
    },
  );
}

function stopTour() {
  clearTimeout(play_timer);
  tour_step = -1;
  UI.hideTour();
  for (const name of ['tour', 'read', 'write']) UI.setButtonActive(name, false);
}

function toggleRoute(name) {
  if (tour_step >= 0 && route_name == name) stopTour();
  else startRoute(name);
  return tour_step >= 0;
}

function requestRender(scene_changed = true) {
  pending_frames = 3;
  if (scene_changed && renderer) renderer.shadowMap.needsUpdate = true;
}

function initRenderTriggers() {
  for (const name of ['pointerup', 'click', 'keydown', 'keyup', 'input', 'change', 'resize']) {
    window.addEventListener(name, (event) => {
      const on_chip = event.target == renderer.domElement;
      setTimeout(() => requestRender(!on_chip));
    });
  }
  const legend = document.getElementById('legendList');
  for (const name of ['pointerover', 'pointerout']) {
    legend.addEventListener(name, () => setTimeout(requestRender));
  }
}

function countTriangles() {
  layer_triangles = {};
  let total = 0;
  for (const mesh of Object.values(GDS.meshes)) {
    const layer_id = GDS.makeLayerId(mesh.layer_number, mesh.layer_datatype);
    const count = (mesh.threejs_mesh.geometry.index.count / 3) * (mesh.instances.length || 0);
    layer_triangles[layer_id] = (layer_triangles[layer_id] ?? 0) + count;
    total += count;
  }
  return total;
}

function applyQuality() {
  requestRender();
  const triangles = countTriangles();
  console.log(`Triangles: ${Math.round(triangles)}`);
  const heavy = triangles > HEAVY_TRIANGLES;
  if (heavy == heavy_design) return;
  heavy_design = heavy;
  renderer.setPixelRatio(heavy ? 1 : Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  effects.setSize();
  UI.setPerformanceNote(heavy);
}

function hideFineDetail() {
  const distance = camera.position.distanceTo(cameraControls.target);
  const world_per_pixel =
    (2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / window.innerHeight;
  const tiny_plugs = world_per_pixel > 0.35 && experimental_separate_layers_level == 0;
  const top_down = Object.entries(GDS.layers).sort((a, b) => b[1].visual_order - a[1].visual_order);
  let drawn = 0;
  for (const [layer_id, layer] of top_down) {
    const plug = layer.info.key == 'plugs';
    const shown = viewSettings.layers_visibility[layer.name];
    let hide = plug && (tiny_plugs || reduced_quality);
    if (reduced_quality && shown && !hide) {
      const count = layer_triangles[layer_id] ?? 0;
      hide = drawn > 0 && drawn + count > MOTION_TRIANGLES;
      if (!hide) drawn += count;
    }
    if (hide) camera.layers.disable(getTHREEJSLayerFromGDSLayerId(layer_id));
  }
}

function setReducedQuality(reduced) {
  if (reduced == reduced_quality) return;
  reduced_quality = reduced;
  renderer.setPixelRatio(reduced ? MOTION_PIXEL_RATIO : 1);
  renderer.setSize(window.innerWidth, window.innerHeight);
  effects.setSize();
  if (!reduced && shadows_stale) {
    renderer.shadowMap.needsUpdate = true;
    shadows_stale = false;
  }
  pending_frames = 3;
}

function resetView() {
  stopTour();
  setBlockMapVisible(false);
  const home = isolation_history[0];
  isolation_history = [];
  clearSelection();
  if (home) buildScene(home);

  for (const layer of Object.values(GDS.layers)) layerController(layer)?.setValue(true);
  highlightEntry(null);
  for (const cell_name in GDS.cells) {
    setCellVisibility(cell_name, true);
    viewSettings.instances.list[cell_name] = true;
  }
  viewSettings.filler_cells = true;
  viewSettings.top_cell_geometry = true;

  experimental_separate_layers_target = 0;
  experimentalSettings['Separate layers'] = 0;
  experimental_auto_rotation = false;
  experimentalSettings['Auto rotation'] = false;
  scene_root_group.position.set(0, 0, 0);
  scene_root_group.rotation.set(0, 0, 0);
  setBWModeOn(false);
  setSectionViewVisibility(false);
  experimentalSettings['Show section'] = false;
  experimentalSettings['B&W depth colors'] = false;
  UI.setButtonActive('explode', false);
  UI.setButtonActive('spin', false);
  UI.setButtonActive('viewTop', false);
  viewSettings.gui.controllersRecursive().forEach((c) => c.updateDisplay());

  view_direction = VIEW_3D;
  zoomNode(GDS.root_node);
  requestRender();
}

function buildSurfaces() {
  applySurfaces(renderer, GDS.layers);
  die_mesh = undefined;
  const has_base = Object.keys(layer_ranks).some(
    (layer_id) => GDS.layers[layer_id].info.label == 'Silicon base',
  );
  if (!has_base) {
    die_mesh = createDie(renderer, GDS.root_node.scene_bounding_box);
    scene_root_group.add(die_mesh);
  }
  setHeightScale(height_scale);
}
