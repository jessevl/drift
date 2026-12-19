/**
 * @file modelScene.ts
 * @description The three.js scene of the 3D viewer, in one place so the viewer component stays small: a neutral material, two directional lights and a hemisphere light, a ground grid, an orbit camera that fits the model, wireframe and grid toggles, keyboard orbit and zoom, redraws only when something changes, and a 512 × 384 picture of the model for its thumbnail. three.js is imported only here, so it loads with the viewer's chunk and nowhere else.
 * Used by: Model3dViewer.
 */
import {
  AmbientLight,
  Box3,
  BufferGeometry,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  GridHelper,
  Group,
  HemisphereLight,
  Material,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  Spherical,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export interface ModelStats {
  /** Bounding box size in the file's units (millimetres for STL and 3MF). */
  size: { x: number; y: number; z: number };
  triangles: number;
}

/** A CSS color token resolved to a three.js color, or the fallback when the browser's value is one three.js cannot read. */
function tokenColor(host: Element, token: string, fallback: number): Color {
  const value = getComputedStyle(host).getPropertyValue(token).trim();
  try {
    const color = new Color().setStyle(value);
    return value ? color : new Color(fallback);
  } catch {
    return new Color(fallback);
  }
}

export class ModelScene {
  readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(40, 1, 0.01, 1e7);
  private readonly controls: OrbitControls;
  private readonly model = new Group();
  private readonly grid: GridHelper;
  private readonly home = { position: new Vector3(), target: new Vector3() };
  private frame = 0;
  private disposed = false;
  private readonly resize: ResizeObserver;
  stats: ModelStats = { size: { x: 0, y: 0, z: 0 }, triangles: 0 };

  constructor(private readonly host: HTMLElement) {
    this.renderer = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.setAttribute('data-testid', 'model3d-canvas');

    this.scene.add(new HemisphereLight(0xffffff, 0x8c88a0, 1.1));
    this.scene.add(new AmbientLight(0xffffff, 0.25));
    const key = new DirectionalLight(0xffffff, 2.2);
    key.position.set(3, 5, 4);
    const fill = new DirectionalLight(0xffffff, 0.9);
    fill.position.set(-4, 2, -3);
    this.scene.add(key, fill, this.model);

    this.grid = new GridHelper(100, 20, tokenColor(host, '--line-2', 0xbbb8c8), tokenColor(host, '--line', 0xdad8e2));
    this.scene.add(this.grid);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = false;
    this.controls.addEventListener('change', () => this.requestRender());

    this.resize = new ResizeObserver(() => this.fitToHost());
    this.resize.observe(host);
    this.fitToHost();
  }

  /** The neutral grey-lavender material of an STL (or any mesh without its own). */
  material(): MeshStandardMaterial {
    return new MeshStandardMaterial({ color: tokenColor(this.host, '--ink-3', 0x8f8aa3), roughness: 0.55, metalness: 0.05 });
  }

  /** Puts a model in the scene, centers it on the grid and frames it with the camera. */
  setModel(object: Object3D): ModelStats {
    this.model.clear();
    this.model.add(object);
    const box = new Box3().setFromObject(object);
    const size = box.getSize(new Vector3());
    const center = box.getCenter(new Vector3());
    // Lie on the grid, centered; Z is up in STL, so the model is turned to Y up.
    object.position.sub(center);
    object.position.y += size.y / 2;

    let triangles = 0;
    object.traverse((child) => {
      const geometry = (child as Mesh).geometry as BufferGeometry | undefined;
      if (geometry) triangles += (geometry.index ? geometry.index.count : geometry.getAttribute('position').count) / 3;
    });
    const span = Math.max(size.x, size.y, size.z, 1e-6);
    this.grid.scale.setScalar(Math.max(span * 1.8, 1) / 100);
    // A tall pane is limited by its width, not its height: back off by the aspect ratio so the whole model fits.
    const distance = ((span / 2 / Math.tan((this.camera.fov * Math.PI) / 360)) * 1.8) / Math.min(1, this.camera.aspect);
    this.home.target.set(0, size.y / 2, 0);
    this.home.position.set(distance * 0.7, size.y / 2 + distance * 0.5, distance * 0.9);
    this.camera.near = span / 1000;
    this.camera.far = span * 100;
    this.camera.updateProjectionMatrix();
    this.reset();
    this.stats = { size: { x: size.x, y: size.y, z: size.z }, triangles };
    return this.stats;
  }

  /** Builds a mesh from raw STL positions and sets it as the model. */
  setStl(positions: Float32Array): ModelStats {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    // STL is Z up; the scene is Y up.
    geometry.rotateX(-Math.PI / 2);
    return this.setModel(new Mesh(geometry, this.material()));
  }

  reset(): void {
    this.camera.position.copy(this.home.position);
    this.controls.target.copy(this.home.target);
    this.controls.update();
    this.requestRender();
  }

  setWireframe(on: boolean): void {
    this.model.traverse((child) => {
      const material = (child as Mesh).material as Material | Material[] | undefined;
      for (const m of Array.isArray(material) ? material : material ? [material] : []) (m as MeshStandardMaterial).wireframe = on;
    });
    this.requestRender();
  }

  setGrid(on: boolean): void {
    this.grid.visible = on;
    this.requestRender();
  }

  /** Turns the camera around the model by angles in radians (arrow keys). */
  orbit(horizontal: number, vertical: number): void {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const spherical = new Spherical().setFromVector3(offset);
    spherical.theta -= horizontal;
    spherical.phi = Math.min(Math.max(spherical.phi - vertical, 0.05), Math.PI - 0.05);
    this.camera.position.copy(this.controls.target).add(offset.setFromSpherical(spherical));
    this.controls.update();
    this.requestRender();
  }

  /** Moves the camera toward (factor < 1) or away from (factor > 1) the model. */
  zoom(factor: number): void {
    const offset = this.camera.position.clone().sub(this.controls.target).multiplyScalar(factor);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
    this.requestRender();
  }

  /** A PNG of the model at 512 × 384 from the home view, drawn on a canvas of its own. */
  async thumbnail(): Promise<Blob | null> {
    const camera = this.camera.clone();
    camera.aspect = 512 / 384;
    camera.position.copy(this.home.position);
    camera.lookAt(this.home.target);
    camera.updateProjectionMatrix();
    const renderer = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    try {
      renderer.setSize(512, 384, false);
      renderer.setClearColor(tokenColor(this.host, '--paper-2', 0xf1f0f5), 1);
      this.grid.visible = false;
      renderer.render(this.scene, camera);
      return await new Promise<Blob | null>((resolve) => renderer.domElement.toBlob(resolve, 'image/png'));
    } finally {
      this.grid.visible = true;
      renderer.dispose();
    }
  }

  private fitToHost(): void {
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  private requestRender(): void {
    if (this.frame || this.disposed) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (!this.disposed) this.renderer.render(this.scene, this.camera);
    });
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.resize.disconnect();
    this.controls.dispose();
    this.scene.traverse((child) => {
      const mesh = child as Mesh;
      mesh.geometry?.dispose();
      const material = mesh.material as Material | Material[] | undefined;
      for (const m of Array.isArray(material) ? material : material ? [material] : []) m.dispose();
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
