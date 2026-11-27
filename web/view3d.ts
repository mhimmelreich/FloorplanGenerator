import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { FloorPlan } from "../shared/schema.ts";
import { wallBlocks } from "../shared/render.ts";

type Furniture = FloorPlan["furniture"][number];

const M = 0.01; // Plan in cm, Szene in m
const WALL_H = 250;
const DOOR_H = 205;
const SILL_H = 90;
const WINDOW_TOP = 215;

const FLOOR_COLORS: Record<string, number> = {
  kitchen: 0xdcdad5,
  bath: 0xeeedea,
  wc: 0xeeedea,
  balcony: 0xb4b5b6,
};

const mat = (color: number, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...extra });

const WHITE = mat(0xf6f5f2);
const WOOD = mat(0xc08a52);
const FABRIC = mat(0xb9bec6);
const DARK = mat(0x2e2e2e);
const STEEL = mat(0xb8bcc0, { roughness: 0.4, metalness: 0.4 });
const GREEN = mat(0x4e9a3d);
const RED = mat(0xd5463d);
const GREY = mat(0x8a8c8e);
const WALL = mat(0xe9e6e1);
const WALL_TOP = mat(0xa39b9c);

/** 3D-Ansicht des Grundrisses: Wände, Öffnungen, Böden und einfache Möbelkörper. */
export class View3D {
  private readonly renderer = new THREE.WebGLRenderer({ antialias: true });
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500);
  private readonly controls: OrbitControls;
  private model?: THREE.Group;
  private frame = 0;
  private running = false;

  constructor(private readonly container: HTMLElement) {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene.background = new THREE.Color(0xf1efea);
    container.append(this.renderer.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.05;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xb9b3a8, 1.5));
    new ResizeObserver(() => this.resize()).observe(container);
  }

  private resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.resize();
    const loop = () => {
      if (!this.running) return;
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      this.frame = requestAnimationFrame(loop);
    };
    loop();
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.frame);
  }

  setPlan(plan: FloorPlan) {
    if (this.model) {
      this.scene.remove(this.model);
      this.model.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
    }
    const model = new THREE.Group();
    this.model = model;
    this.scene.add(model);

    const box = (x: number, y: number, w: number, h: number, z0: number, z1: number, material: THREE.Material, parent: THREE.Object3D = model) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w * M, (z1 - z0) * M, h * M), material);
      mesh.position.set((x + w / 2) * M, ((z0 + z1) / 2) * M, (y + h / 2) * M);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };

    // Böden
    const pts = plan.rooms.flatMap((r) => r.polygon);
    const minX = Math.min(...pts.map((p) => p.x));
    const maxX = Math.max(...pts.map((p) => p.x));
    const minY = Math.min(...pts.map((p) => p.y));
    const maxY = Math.max(...pts.map((p) => p.y));
    for (const room of plan.rooms) {
      if (room.polygon.length < 3) continue;
      const shape = new THREE.Shape(room.polygon.map((p) => new THREE.Vector2(p.x * M, p.y * M)));
      const geometry = new THREE.ShapeGeometry(shape);
      geometry.rotateX(Math.PI / 2);
      const floor = new THREE.Mesh(geometry, mat(FLOOR_COLORS[room.type] ?? 0xddd3c3, { side: THREE.DoubleSide }));
      floor.position.y = room.type === "balcony" ? -0.02 : 0.005;
      floor.receiveShadow = true;
      model.add(floor);
    }
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), mat(0xe4e1da));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(((minX + maxX) / 2) * M, -0.03, ((minY + maxY) / 2) * M);
    ground.receiveShadow = true;
    model.add(ground);

    // Wände: Der Sockel unter den Wänden schließt auch die Türschwellen
    for (const b of wallBlocks(plan)) {
      box(b.x, b.y, b.w, b.h, -3, 0.5, WALL_TOP);
      // Dunkle Mauerkrone, damit der Grundriss von oben lesbar bleibt
      box(b.x, b.y, b.w, b.h, WALL_H, WALL_H + 1.5, WALL_TOP).castShadow = false;
      if (b.kind === "wall") {
        box(b.x, b.y, b.w, b.h, 0, WALL_H, WALL);
      } else if (b.kind === "door") {
        box(b.x, b.y, b.w, b.h, DOOR_H, WALL_H, WALL);
      } else {
        box(b.x, b.y, b.w, b.h, 0, SILL_H, WALL);
        box(b.x, b.y, b.w, b.h, WINDOW_TOP, WALL_H, WALL);
        const glass = box(b.x + b.w * 0.35, b.y + b.h * 0.35, Math.max(b.w * 0.3, 2), Math.max(b.h * 0.3, 2), SILL_H, WINDOW_TOP, new THREE.MeshStandardMaterial({ color: 0x9fd3de, transparent: true, opacity: 0.35, roughness: 0.1 }));
        // Bei Fenstern in waagerechten Wänden ist der Block breit und flach: Scheibe über die ganze Länge
        if (b.w > b.h) glass.scale.x = 1 / 0.3;
        else glass.scale.z = 1 / 0.3;
        glass.castShadow = false;
      }
    }

    for (const f of plan.furniture) this.furniture(f, model);

    // Sonne mit Schatten, auf die Größe des Plans abgestimmt
    const size = Math.max(maxX - minX, maxY - minY) * M;
    const center = new THREE.Vector3(((minX + maxX) / 2) * M, 0, ((minY + maxY) / 2) * M);
    const sun = new THREE.DirectionalLight(0xfff4e0, 2.2);
    sun.position.copy(center).add(new THREE.Vector3(-size * 0.5, size * 1.1, size * 0.6));
    sun.target.position.copy(center);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const cam = sun.shadow.camera;
    cam.left = cam.bottom = -size;
    cam.right = cam.top = size;
    cam.far = size * 4;
    sun.shadow.bias = -0.0005;
    model.add(sun, sun.target);

    this.controls.target.copy(center);
    this.camera.position.copy(center).add(new THREE.Vector3(size * 0.08, size * 1.05, size * 0.6));
    this.controls.minDistance = 1;
    this.controls.maxDistance = size * 4;
    this.controls.update();
  }

  /** Ein Möbel als einfacher Körper. Lokal liegt die Wandseite bei -z (im Plan oben). */
  private furniture(f: Furniture, model: THREE.Group) {
    const g = new THREE.Group();
    g.position.set(f.x * M, 0, f.y * M);
    g.rotation.y = (-f.rotation * Math.PI) / 180;
    model.add(g);
    const { w, h } = f;
    const part = (x: number, y: number, bw: number, bh: number, z0: number, z1: number, material: THREE.Material) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(bw * M, (z1 - z0) * M, bh * M), material);
      mesh.position.set((x + bw / 2) * M, ((z0 + z1) / 2) * M, (y + bh / 2) * M);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      g.add(mesh);
    };
    const whole = (z0: number, z1: number, material: THREE.Material) => part(-w / 2, -h / 2, w, h, z0, z1, material);
    const tableLike = (height: number, material: THREE.Material) => {
      part(-w / 2, -h / 2, w, h, height - 4, height, material);
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        part(sx * (w / 2 - 5) - 2.5, sy * (h / 2 - 5) - 2.5, 5, 5, 0, height - 4, material);
      }
    };
    switch (f.type) {
      case "bed_double":
      case "bed_single":
      case "bed_water": {
        whole(0, 30, WOOD);
        part(-w / 2 + 4, -h / 2 + 4, w - 8, h - 8, 30, 48, WHITE);
        part(-w / 2, -h / 2, w, 6, 0, 85, WOOD);
        const pillows = f.type === "bed_single" ? 1 : 2;
        for (let i = 0; i < pillows; i++) {
          const pw = (w - 16) / pillows - 6;
          part(-w / 2 + 11 + i * (pw + 6), -h / 2 + 12, pw, 40, 48, 58, WHITE);
        }
        break;
      }
      case "sofa":
      case "armchair":
        whole(0, 42, FABRIC);
        part(-w / 2, -h / 2, w, Math.min(22, h * 0.3), 42, 80, FABRIC);
        part(-w / 2, -h / 2, 14, h, 42, 60, FABRIC);
        part(w / 2 - 14, -h / 2, 14, h, 42, 60, FABRIC);
        break;
      case "sofa_corner": {
        const d = Math.min(95, w * 0.4, h * 0.5);
        part(-w / 2, -h / 2, w, d, 0, 42, FABRIC);
        part(w / 2 - d, -h / 2, d, h, 0, 42, FABRIC);
        part(-w / 2, -h / 2, w, 20, 42, 80, FABRIC);
        part(w / 2 - 20, -h / 2, 20, h, 42, 80, FABRIC);
        break;
      }
      case "chair":
      case "balcony_chair": {
        const m = f.type === "chair" ? RED : GREY;
        whole(40, 46, m);
        part(-w / 2, -h / 2, w, 5, 46, 88, m);
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) part(sx * (w / 2 - 4) - 2, sy * (h / 2 - 4) - 2, 4, 4, 0, 40, m);
        break;
      }
      case "dining_table":
      case "desk":
        tableLike(75, WOOD);
        break;
      case "coffee_table":
        tableLike(42, WOOD);
        break;
      case "balcony_table":
        tableLike(72, GREY);
        break;
      case "nightstand":
        whole(0, 50, WHITE);
        break;
      case "tv_unit":
        whole(0, 50, WHITE);
        part(-w * 0.35, -3, w * 0.7, 6, 55, 55 + w * 0.4, DARK);
        break;
      case "wardrobe":
        whole(0, 210, WHITE);
        break;
      case "shelf":
        whole(0, 180, WHITE);
        break;
      case "kitchen_counter":
        whole(0, 86, WHITE);
        whole(86, 90, GREY);
        break;
      case "stove":
        whole(0, 90, WHITE);
        whole(90, 91.5, DARK);
        break;
      case "sink":
        whole(0, 90, WHITE);
        part(-w / 2 + 6, -h / 2 + 6, w - 12, h - 12, 90, 91, STEEL);
        break;
      case "fridge":
        whole(0, 180, STEEL);
        break;
      case "washing_machine":
        whole(0, 85, WHITE);
        break;
      case "bathtub":
        whole(0, 58, WHITE);
        break;
      case "shower":
        whole(0, 8, WHITE);
        break;
      case "toilet":
        part(-w / 2, -h / 2, w, h * 0.3, 0, 80, WHITE);
        part(-w / 2 + 2, -h / 2 + h * 0.3, w - 4, h * 0.7, 0, 42, WHITE);
        break;
      case "washbasin":
        whole(70, 86, WHITE);
        part(-8, -h / 2, 16, h * 0.5, 0, 70, WHITE);
        break;
      case "plant": {
        const r = Math.min(w, h) / 2;
        const pot = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.5 * M, r * 0.4 * M, 0.35, 16), mat(0x9a6b4a));
        pot.position.y = 0.175;
        const crown = new THREE.Mesh(new THREE.SphereGeometry(r * 1.1 * M, 16, 12), GREEN);
        crown.position.y = 0.35 + r * 1.0 * M;
        pot.castShadow = crown.castShadow = true;
        g.add(pot, crown);
        break;
      }
      case "flower_box":
        whole(80, 100, mat(0x6b4a35));
        part(-w / 2 + 2, -h / 2 + 2, w - 4, h - 4, 100, 112, GREEN);
        break;
      case "shaft":
        whole(0, WALL_H, WALL);
        break;
      case "stairs_straight":
      case "stairs_winder_left":
      case "stairs_winder_right": {
        if (f.down) {
          // Treppe nach unten: als Öffnung im Boden angedeutet
          whole(0.6, 1.2, DARK);
          break;
        }
        const winder = f.type !== "stairs_straight";
        const base = winder ? Math.max(-h / 2 + 40, h / 2 - w) : h / 2;
        const run = base + h / 2;
        const count = Math.max(3, Math.round(run / 27));
        const tread = run / count;
        const rise = 18;
        let level = 0;
        if (winder) {
          // Antritt und Wendelbereich vereinfacht als drei breite Stufen
          const side = f.type === "stairs_winder_right" ? 1 : -1;
          const entry = Math.max(0, f.entry ?? 0);
          if (entry) part(side > 0 ? w / 2 : -w / 2 - entry, base, entry, h / 2 - base, 0, rise, WOOD);
          level = entry ? 1 : 0;
          const half = (h / 2 - base) / 2;
          part(side > 0 ? 0 : -w / 2, base, w / 2, h / 2 - base, 0, (level + 1) * rise, WOOD);
          part(side > 0 ? -w / 2 : 0, base + half, w / 2, half, 0, (level + 2) * rise, WOOD);
          part(side > 0 ? -w / 2 : 0, base, w / 2, half, 0, (level + 3) * rise, WOOD);
          level += 3;
        }
        for (let i = 0; i < count && (level + i + 1) * rise <= WALL_H + rise; i++) {
          part(-w / 2, base - (i + 1) * tread, w, tread, 0, (level + i + 1) * rise, WOOD);
        }
        break;
      }
    }
  }
}
