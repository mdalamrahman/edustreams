import {
  Box3,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  Scene,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  WebGLRenderer,
  type BufferGeometry,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const steel = 0x879db9;
const shell = 0x30445f;
const dark = 0x0a1527;
const silver = 0xe1efff;
const led = 0x59ffcf;

export function createModel(type: string, accent: string, platform = true) {
  const scene = new Scene();
  const model = new Group();
  const tint = new Color(accent).getHex();
  const materials = new Map<number, MeshStandardMaterial>();
  const geometries = new Set<BufferGeometry>();
  function part(shape: BufferGeometry, color: number, x: number, y: number, z: number) {
    let material = materials.get(color);
    if (!material) {
      material = new MeshStandardMaterial({
        color,
        roughness: 0.38,
        metalness: 0.22,
        emissive: color === led || color === tint ? color : 0,
        emissiveIntensity: 0.35,
      });
      materials.set(color, material);
    }
    geometries.add(shape);
    const mesh = new Mesh(shape, material);
    mesh.position.set(x, y, z);
    model.add(mesh);
    return mesh;
  }
  const box = (x: number, y: number, z: number, w: number, h: number, d: number, color: number) =>
    part(new RoundedBoxGeometry(w, h, d, 1, Math.min(0.065, w / 5, h / 5, d / 5)), color, x, y, z);
  const disk = (x: number, y: number, z: number, radius: number, h: number, color: number) =>
    part(new CylinderGeometry(radius, radius, h, 36), color, x, y, z);
  const ball = (x: number, y: number, z: number, r: number, color: number) =>
    part(new SphereGeometry(r, 32, 20), color, x, y, z);
  const link = (a: Vector3, b: Vector3, color: number) => {
    const middle = a.clone().lerp(b, 0.5);
    const pipe = disk(middle.x, middle.y, middle.z, 0.038, a.distanceTo(b), color);
    pipe.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), b.clone().sub(a).normalize());
    return pipe;
  };
  function rack(x: number, z: number, w: number, layers: number) {
    for (let i = 0; i < layers; i++) {
      const y = 0.2 + i * 0.42;
      box(x, y, z, w, 0.39, 1.06, i === layers - 1 ? steel : shell);
      box(x, y, z + 0.535, w * 0.92, 0.28, 0.05, dark);
      for (let j = 0; j < 4; j++) box(x + w * (-0.36 + j * 0.09), y, z + 0.57, w * 0.045, 0.14, 0.025, steel);
      box(x + w * 0.19, y, z + 0.57, w * 0.17, 0.07, 0.03, tint);
      ball(x + w * 0.36, y, z + 0.57, 0.045, led);
    }
  }
  switch (type) {
    case 'websocket':
      for (const side of [-1, 1]) {
        const y = 1 + side * 0.45;
        box(0, y, 0, 1.45, 0.22, 0.35, side === 1 ? tint : silver);
        part(
          new CylinderGeometry(0, 0.46, 0.62, 4),
          side === 1 ? tint : silver,
          side * 0.91,
          y,
          0,
        ).rotation.z = (-side * Math.PI) / 2;
      }
      break;
    case 'storage':
      part(new CylinderGeometry(1.02, 0.78, 1.55, 32), tint, 0, 0.8, 0);
      disk(0, 1.6, 0, 1.06, 0.12, silver);
      disk(0, 1.68, 0, 0.92, 0.04, dark);
      disk(0, 0.1, 0, 0.84, 0.12, silver);
      break;
    case 'data_warehouse':
      for (const x of [-0.78, 0, 0.78]) {
        rack(x, 0, 0.69, x === 0 ? 5 : 4);
      }
      break;
    case 'notification':
      ball(0, 1.22, 0, 0.78, tint);
      part(new CylinderGeometry(0.76, 1, 0.98, 32), tint, 0, 0.81, 0);
      disk(0, 0.3, 0, 1.12, 0.14, silver);
      ball(0, 0.19, 0, 0.24, steel);
      ball(0, 2, 0, 0.14, silver);
      break;
    case 'payment':
      box(0, 0.85, 0, 2.38, 1.52, 0.2, tint);
      box(0, 1.2, 0.12, 2.38, 0.26, 0.05, dark);
      box(-0.71, 0.72, 0.12, 0.42, 0.34, 0.06, 0xffcc55);
      for (const x of [-0.81, -0.27, 0.27, 0.81]) box(x, 0.3, 0.11, 0.36, 0.08, 0.05, silver);
      break;
    case 'cdn':
    case 'dns': {
      ball(0, 1, 0, 0.9, type === 'cdn' ? 0x086ab6 : shell);
      for (let i = 0; i < 4; i++) {
        part(new TorusGeometry(0.91, 0.018, 8, 48), tint, 0, 1, 0).rotation.y = (i * Math.PI) / 4;
      }
      for (const y of [-0.45, 0, 0.45]) {
        part(new TorusGeometry(Math.sqrt(0.83 - y * y), 0.02, 8, 48), silver, 0, 1 + y, 0).rotation.x =
          Math.PI / 2;
      }
      for (const [x, y, z] of [
        [0, 0, 0.92],
        [0.57, 0.45, 0.57],
        [-0.78, 0.45, 0],
        [0.8, -0.45, 0],
      ]) {
        ball(x, 1 + y, z, 0.11, led);
      }
      disk(0, 0, 0, 0.72, 0.13, steel);
      break;
    }
    case 'kafka':
    case 'graph_db':
    case 'event_stream': {
      const center = new Vector3(0, 0.98, 0);
      const points =
        type === 'kafka'
          ? [
              [0, 1.94, 0],
              [0.94, 1.48, 0],
              [0.94, 0.48, 0],
              [0, 0.02, 0],
            ]
          : [
              [-0.85, 1.65, 0.3],
              [0.8, 1.5, -0.4],
              [0.7, 0.25, 0.6],
              [-0.65, 0.3, -0.45],
            ];
      for (const [x, y, z] of points) {
        link(center, new Vector3(x, y, z), silver);
        ball(x, y, z, 0.24, silver);
        ball(x, y, z + 0.15, 0.14, tint);
      }
      ball(0, 0.98, 0, 0.4, tint);
      ball(0, 0.98, 0.23, 0.26, dark);
      break;
    }
    case 'rate_limiter':
      rack(0, 0, 2, 1);
      part(new TorusGeometry(0.84, 0.15, 12, 32, Math.PI), tint, 0, 0.64, 0);
      link(new Vector3(0, 0.62, 0), new Vector3(0.49, 1.12, 0), 0xff5148);
      ball(0, 0.62, 0, 0.14, silver);
      break;
    case 'api_gateway':
      for (const x of [-0.86, 0.86]) box(x, 0.9, 0, 0.42, 1.8, 0.84, steel);
      box(0, 1.83, 0, 2.27, 0.42, 0.87, tint);
      for (const y of [0.32, 0.82, 1.32]) box(0, y, 0, 1.33, 0.09, 0.24, led);
      break;
    case 'load_balancer':
      rack(0, 0, 2.1, 1);
      for (const x of [-0.82, 0, 0.82]) {
        link(new Vector3(0, 0.48, 0), new Vector3(x, 1.3, 0), tint);
        box(x, 1.35, 0, 0.58, 0.45, 0.58, silver);
        box(x, 1.33, 0.3, 0.4, 0.13, 0.04, tint);
      }
      break;
    case 'reverse_proxy':
      rack(0, 0, 1.95, 2);
      part(new CylinderGeometry(0.7, 0.7, 0.3, 6), 0x009639, 0, 1.55, 0).rotation.x = Math.PI / 2;
      for (const x of [-0.23, 0.23]) box(x, 1.55, 0.18, 0.11, 0.68, 0.075, silver);
      box(0, 1.55, 0.18, 0.115, 0.78, 0.075, silver).rotation.z = 0.65;
      break;
    case 'database':
    case 'replica_db':
    case 'nosql':
    case 'timeseries':
    case 'vector_db':
    case 'key_value':
      for (const x of type === 'replica_db' ? [-0.76, 0.76] : [0]) {
        const r = type === 'replica_db' ? 0.67 : 0.95;
        for (let i = 0; i < 3; i++) {
          disk(x, i * 0.58, 0, r, 0.5, shell);
          disk(x, i * 0.58 + 0.23, 0, r + 0.01, 0.075, tint);
          ball(x, i * 0.58, r, 0.055, led);
        }
        disk(x, 1.45, 0, r * 0.94, 0.04, silver);
      }
      break;
    case 'cache':
    case 'memcached':
    case 'queue':
      for (let i = 0; i < 3; i++) {
        box(0, 0.38 * i, 0, 1.7, 0.3, 1.7, type === 'cache' ? 0xe53950 : tint);
        box(0, 0.38 * i - 0.06, 0.86, 1.4, 0.055, 0.025, dark);
      }
      for (const x of [-0.48, 0, 0.48]) disk(x, 0.95, 0, 0.15, 0.05, silver);
      break;
    case 'user':
      ball(0, 1.45, 0, 0.53, silver);
      ball(0, 0.42, 0, 0.84, tint).scale.set(1, 0.63, 0.67);
      break;
    case 'security':
      for (let i = 0; i < 4; i++)
        for (let j = 0; j < 3; j++) {
          box(
            (j - 1) * 0.73 + ((i % 2) - 0.5) * 0.28,
            0.24 + i * 0.47,
            0,
            0.69,
            0.43,
            0.68,
            i % 2 === j % 2 ? tint : 0xd75138,
          );
        }
      break;
    case 'auth':
    case 'lock_mgr':
      part(new TorusGeometry(0.52, 0.13, 12, 48), silver, 0, 1.25, 0);
      box(0, 0.57, 0, 1.65, 1.22, 0.76, tint);
      ball(0, 0.68, 0.38, 0.16, dark);
      box(0, 0.47, 0.4, 0.14, 0.35, 0.08, dark);
      break;
    case 'client':
    case 'desktop':
    case 'mobile':
    case 'monitoring':
    case 'logging':
    case 'tracing': {
      const phone = type === 'mobile';
      const w = phone ? 1.12 : 2.36;
      const h = phone ? 2.2 : 1.55;
      box(0, 1, 0, w, h, 0.19, steel);
      box(0, 1, 0.1, w - 0.13, h - 0.14, 0.04, dark);
      if (!phone) box(0, 0.15, 0.54, w, 0.12, 1.26, steel);
      for (let i = 0; i < 6; i++) {
        const height = [0.46, 0.68, 0.32, 0.78, 1, 0.62][i];
        box(((i - 2.5) * w) / 7.5, 0.49 + height / 2, 0.135, w / 12, height, 0.025, i % 2 ? tint : led);
      }
      break;
    }
    case 'search':
      part(new TorusGeometry(0.68, 0.15, 16, 40), tint, -0.33, 1.37, 0);
      link(new Vector3(0.12, 0.9, 0), new Vector3(0.96, 0.02, 0), silver).scale.set(3, 1, 3);
      break;
    case 'worker':
    case 'spark':
    case 'serverless':
      box(0, 0, 0, 1.7, 0.45, 1.7, shell);
      box(0, 0.29, 0, 1.17, 0.19, 1.17, tint);
      for (let i = -3; i <= 3; i++)
        for (const side of [-1, 1]) {
          box(side, 0, i * 0.22, 0.36, 0.12, 0.1, silver);
          box(i * 0.22, 0, side, 0.1, 0.12, 0.36, silver);
        }
      break;
    default:
      rack(0, 0, 1.85, type === 'storage' ? 3 : 4);
  }
  if (platform) {
    const bottom = new Box3().setFromObject(model).min.y;
    box(0, bottom - 0.22, 0, 2.56, 0.2, 2.14, dark);
    box(0, bottom - 0.13, 0, 2.57, 0.05, 2.15, tint);
    box(0, bottom - 0.06, 0, 2.54, 0.11, 2.12, shell);
    for (const x of [-1.12, 1.12]) {
      for (const z of [-0.9, 0.9]) disk(x, bottom, z, 0.055, 0.02, led);
    }
  }
  scene.add(model, new HemisphereLight(0xe3f4ff, 0x899fc1, 1.8));
  const keyLight = new DirectionalLight(0xffffff, 2.3);
  keyLight.position.set(-4, 7, 4);
  const rim = new DirectionalLight(0x99dfff, 2.7);
  rim.position.set(3, 4, -4);
  scene.add(keyLight, rim);
  const bounds = new Box3().setFromObject(model);
  model.position.sub(bounds.getCenter(new Vector3()));
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 30);
  model.updateMatrixWorld();
  const size = bounds.getSize(new Vector3());
  const radius = Math.max(size.x, size.z);
  return {
    draw(renderer: WebGLRenderer, yaw: number, tilt: number) {
      const distance = 9;
      camera.position.setFromSphericalCoords(distance, Math.PI / 2 - tilt, yaw);
      camera.lookAt(0, 0, 0);
      camera.zoom = platform
        ? 1.92 / Math.max(radius * 1.32, size.y + radius * 0.45)
        : 1.86 / Math.max(radius * 1.28, size.y + radius * 0.48);
      camera.updateProjectionMatrix();
      renderer.render(scene, camera);
    },
    dispose() {
      geometries.forEach((geometry) => geometry.dispose());
      materials.forEach((material) => material.dispose());
    },
  };
}

// Share a single GPU context across nodes, retaining geometry during camera motion.
let renderer: WebGLRenderer | undefined;
let users = 0;
export function attachModel(canvas: HTMLCanvasElement, type: string, accent: string) {
  renderer ??= new WebGLRenderer({ alpha: true, antialias: true });
  const gpu = renderer;
  if (!users) gpu.setSize(canvas.width, canvas.height, false);
  const ctx = canvas.getContext('2d')!;
  const model = createModel(type, accent);
  users++;
  return {
    draw(yaw: number, tilt: number) {
      model.draw(gpu, (yaw * Math.PI) / 180, (tilt * Math.PI) / 180);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(gpu.domElement, 0, 0);
    },
    dispose() {
      model.dispose();
      if (--users === 0) {
        gpu.dispose();
        renderer = undefined;
      }
    },
  };
}
