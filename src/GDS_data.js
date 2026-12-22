export { GDS };

import * as THREE from 'three';
import { describeLayer } from './layer_info.js';

// GDS/Model
let GDS = {
  cells: {},
  top_cells: [],
  meshes: {},
  layers: {},

  // CURRENT VIEW
  root_node: null,
  nodes: [],
  view_stats: {},

  // Utils
  makeLayerId: function (layer_number, layer_datatype) {
    return `${layer_number}/${layer_datatype}`;
  },

  // Main functions
  addLayer: function (layer_number, layer_datatype, name, visual_order, color) {
    let layer_id = this.makeLayerId(layer_number, layer_datatype);
    if (this.layers[layer_id] != undefined) {
      console.error(`Layer ${layer_id} already added!`);
      return;
    }

    const info = describeLayer(name);
    const pdk_color = new THREE.Color().setRGB(
      color[0],
      color[1],
      color[2],
      THREE.LinearSRGBColorSpace,
    );
    const friendly_color = new THREE.Color().setStyle(info.color, THREE.LinearSRGBColorSpace);

    const materialParams = {};
    materialParams.color = friendly_color.clone();
    materialParams.opacity = color[3];

    const material = new THREE.MeshPhysicalMaterial();
    material.setValues(materialParams);
    material.side = THREE.DoubleSide; //THREE.FrontSide;
    material.flatShading = true;
    material.roughness = 0.55;
    material.metalness = 0.05;
    material.name = name;

    const layer = {
      layer_number: layer_number,
      layer_datatype: layer_datatype,
      name: name,
      threejs_material: material,
      visual_order: visual_order,
      info: info,
      pdk_color: pdk_color,
      friendly_color: friendly_color,
    };
    this.layers[layer_id] = layer;
  },

  addCell: function (cell_name, bounds, is_top_cell) {
    this.cells[cell_name] = {
      name: cell_name,
      bounds: bounds,
      is_top_cell: is_top_cell == 1,
      meshes_names: [],
      references: [],
      labels: [],
    };
    if (is_top_cell == 1) this.top_cells.push(cell_name);
  },

  addReference: function (
    parent_cell_name,
    cell_name,
    instance_name,
    ref_origin_x,
    ref_origin_y,
    ref_rotation,
    ref_x_reflection,
  ) {
    const matrix = new THREE.Matrix4();
    const translation = new THREE.Vector3(ref_origin_x, ref_origin_y, 0);
    const rotation = new THREE.Quaternion(
      0,
      0,
      Math.sin(ref_rotation / 2.0),
      Math.cos(ref_rotation / 2.0),
    );
    const scale = new THREE.Vector3(1, ref_x_reflection ? -1 : 1, 1);
    matrix.compose(translation, rotation, scale);

    let reference = {
      instance_name: instance_name,
      cell_name: cell_name,
      matrix: matrix,
    };

    this.cells[parent_cell_name].references.push(reference);
  },

  addMesh: function (cell_name, mesh_name, layer_number, layer_datatype, threejs_mesh) {
    this.meshes[mesh_name] = {
      layer_number: layer_number,
      layer_datatype: layer_datatype,
      threejs_mesh: threejs_mesh,
      threejs_lines: null,
      threejs_instanced_mesh: null,
      instances: [],
    };
    this.cells[cell_name].meshes_names.push(mesh_name);
  },

  addNode: function (cell_name, instance_name, matrix, parent) {
    let node = {
      cell_name: cell_name,
      instance_name: instance_name,
      matrix: matrix,
      scene_bounding_box: null,
      children: [],
      parent: parent,
      instanced_mesh_idx: null,
    };

    this.nodes.push(node);
    return node;
  },
};
