import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { FloorPlan, FurnitureLook } from "../shared/schema.ts";
import { shaftOpenings, STYLED } from "../shared/furniture.ts";
import { wallBlocks } from "../shared/render.ts";

type Furniture = FloorPlan["furniture"][number];

const M = 0.01; // Plan in cm, Szene in m
const WALL_H = 250;
const DOOR_H = 205;
const WINDOW_TOP = 215;

const FLOOR_COLORS: Record<string, number> = {
  kitchen: 0xdcdad5,
  bath: 0xeeedea,
  wc: 0xeeedea,
  balcony: 0xb4b5b6,
};

const FLOOR_KIND_COLORS: Record<string, number> = {
  plain: 0xddd3c3,
  strip: 0xd6b98a,
  planks: 0xd6b98a,
  herringbone: 0xd6b98a,
  cube: 0xd6b98a,
  tiles: 0xdcdad5,
  tiles_diagonal: 0xeeedea,
  slabs: 0xb4b5b6,
  carpet: 0xcfc9be,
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
const WOOD_DARK = mat(0x7a5632);
const FABRIC_DARK = mat(0x8e96a3, { roughness: 1 });
const LINEN = mat(0xd9d2c4, { roughness: 1 });
const STONE = mat(0x55585c, { roughness: 0.55 });
const CHROME = mat(0xd9dde0, { roughness: 0.25, metalness: 0.8 });
const GAP = mat(0x3d3d3d);
const SCREEN = mat(0x15171a, { roughness: 0.2, metalness: 0.3 });
const GLOW = mat(0x7a2a22, { roughness: 0.4 });
const SINK_DARK = mat(0x8d9296, { roughness: 0.3, metalness: 0.6 });
const SINK_LIGHT = mat(0xe3e6e8, { roughness: 0.3 });
const WATER = new THREE.MeshStandardMaterial({ color: 0xa9d6e2, transparent: true, opacity: 0.55, roughness: 0.1 });
const GLASS = new THREE.MeshStandardMaterial({ color: 0xbfe2ea, transparent: true, opacity: 0.25, roughness: 0.05 });
const POT = mat(0x9a6b4a);
const SOIL = mat(0x4a3a2c);
const WALL = mat(0xe9e6e1);
const SHAFT_HOLE = mat(0x2b2b2b);
const CONCRETE = mat(0xc9c7c2, { side: THREE.DoubleSide });
const WALL_TOP = mat(0xa39b9c);

/** Je Möbelstil: Standardmaterial → Material im Stil */
const LOOK_MATERIALS: Record<string, Map<THREE.Material, THREE.Material> | undefined> = {
  wood: new Map([[WHITE, mat(0xe2c79c)], [FABRIC, mat(0xcdbfa8)], [FABRIC_DARK, mat(0xa8947a, { roughness: 1 })], [RED, mat(0x8a5a3a)], [GREY, mat(0x6e4a30)]]),
  dark: new Map([[WHITE, mat(0x4b4f55)], [FABRIC, mat(0x6f747b)], [FABRIC_DARK, mat(0x474b50, { roughness: 1 })], [RED, mat(0x2f3133)], [GREY, mat(0x1f2022)], [WOOD, mat(0x6b4a30)], [WOOD_DARK, mat(0x3a2a1c)]]),
  scandi: new Map([[FABRIC, mat(0xb9cbd8)], [FABRIC_DARK, mat(0x8fa5b5, { roughness: 1 })], [RED, mat(0xe9c46a)], [GREY, mat(0xc9a54e)], [WOOD, mat(0xe3c79b)], [WOOD_DARK, mat(0xc9a878)]]),
};

// Standort für den Sonnenlauf: Hochtaunuskreis
const LAT = 50.22;
const LON = 8.62;

/** Sonnenstand: Höhe über dem Horizont und Richtung von Norden im Uhrzeigersinn, beides im Bogenmaß */
export function sunPosition(date: Date, lat = LAT, lon = LON) {
  const rad = Math.PI / 180;
  const d = date.getTime() / 86400000 - 0.5 + 2440588 - 2451545;
  const m = rad * (357.5291 + 0.98560028 * d);
  const c = rad * (1.9148 * Math.sin(m) + 0.02 * Math.sin(2 * m) + 0.0003 * Math.sin(3 * m));
  const l = m + c + rad * 102.9372 + Math.PI;
  const e = rad * 23.4397;
  const dec = Math.asin(Math.sin(e) * Math.sin(l));
  const ra = Math.atan2(Math.sin(l) * Math.cos(e), Math.cos(l));
  const phi = rad * lat;
  const h = rad * (280.16 + 360.9856235 * d) + rad * lon - ra;
  const altitude = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(h));
  const azimuth = Math.atan2(Math.sin(h), Math.cos(h) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi)) + Math.PI;
  return { altitude, azimuth: ((azimuth % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) };
}

/** 3D-Ansicht des Grundrisses: Wände, Öffnungen, Böden und einfache Möbelkörper. */
export class View3D {
  private readonly renderer = new THREE.WebGLRenderer({ antialias: true });
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500);
  private readonly controls: OrbitControls;
  private model?: THREE.Group;
  private frame = 0;
  private running = false;
  private readonly sky = new THREE.HemisphereLight(0xffffff, 0xb9b3a8, 1.5);
  private sun?: THREE.DirectionalLight;
  private ceiling?: THREE.Group;
  private center = new THREE.Vector3();
  private size = 10;
  private north = 0;
  /** Nordpfeil über der Ansicht, er dreht sich mit der Kamera */
  private compass = document.createElement("div");
  private sunDate?: Date;

  constructor(private readonly container: HTMLElement) {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene.background = new THREE.Color(0xf1efea);
    container.append(this.renderer.domElement);
    container.style.position = "relative";
    this.watchClicks();
    this.compass.className = "compass3d";
    this.compass.hidden = true;
    this.compass.innerHTML =
      '<svg viewBox="-50 -50 100 100" aria-label="Norden"><circle r="34" fill="#fff" fill-opacity="0.85" stroke="#3a3a3a" stroke-width="2.5"/><g class="needle"><path d="M0 -30L11 14L0 6L-11 14Z" fill="#c0392b"/><text y="-36" text-anchor="middle" font-size="17" font-weight="700" fill="#3a3a3a">N</text></g></svg>';
    container.append(this.compass);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.05;
    this.scene.add(this.sky);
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

  /** Richtet den Nordpfeil so aus, wie Norden aus der aktuellen Blickrichtung auf dem Bildschirm liegt */
  private turnCompass() {
    if (this.compass.hidden) return;
    const n = (this.north * Math.PI) / 180;
    const a = this.center.clone().project(this.camera);
    const b = this.center.clone().add(new THREE.Vector3(Math.sin(n), 0, -Math.cos(n)).multiplyScalar(this.size * 0.2)).project(this.camera);
    const angle = (Math.atan2((b.x - a.x) * this.camera.aspect, b.y - a.y) * 180) / Math.PI;
    this.compass.querySelector<SVGGElement>(".needle")!.setAttribute("transform", `rotate(${angle.toFixed(1)})`);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.resize();
    const loop = () => {
      if (!this.running) return;
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      this.turnCompass();
      this.frame = requestAnimationFrame(loop);
    };
    loop();
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.frame);
  }

  /** Wird gerufen, wenn ein Möbel angeklickt wurde (Index im Plan) oder die Auswahl endet */
  onPick?: (index: number | undefined, kind: "furniture" | "window") => void;
  /** Wird gerufen, wenn ein Möbel mit der Maus verschoben wurde: Versatz in cm im Plan */
  onMove?: (index: number, dx: number, dy: number) => void;
  private picked?: number;
  private mark?: THREE.BoxHelper;
  private items: THREE.Object3D[] = [];
  private pickedKind: "furniture" | "window" = "furniture";
  /** Glasscheibe je Fenster (Index im Plan) */
  private panes: THREE.Object3D[] = [];

  /** Markiert ein Möbel mit einem Rahmen */
  pick(index: number | undefined, kind: "furniture" | "window" = "furniture") {
    this.picked = index;
    this.pickedKind = kind;
    if (this.mark) {
      this.mark.removeFromParent();
      this.mark.geometry.dispose();
      this.mark = undefined;
    }
    const item = index === undefined ? undefined : kind === "window" ? this.panes[index] : this.items[index];
    if (!item) return;
    this.mark = new THREE.BoxHelper(item, 0x2f7fd1);
    this.scene.add(this.mark);
  }

  /** Aktuelle Höhe eines Möbels in cm */
  heightOf(index: number): number {
    const item = this.items[index];
    return item ? Math.round(new THREE.Box3().setFromObject(item).max.y / M) : 0;
  }

  /** Scheiben, Brüstungen und Stürze der Fenster: Ein Klick darauf wählt das Fenster */
  private windowParts: THREE.Object3D[] = [];

  private watchClicks() {
    const el = this.renderer.domElement;
    let down: { x: number; y: number } | undefined;
    const rayAt = (event: PointerEvent) => {
      const box = el.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(((event.clientX - box.left) / box.width) * 2 - 1, -((event.clientY - box.top) / box.height) * 2 + 1), this.camera);
      return ray;
    };
    // Ziehen an einem Möbel verschiebt es über den Boden, Ziehen daneben dreht die Ansicht
    let drag: { index: number; item: THREE.Object3D; plane: THREE.Plane; start: THREE.Vector3; origin: THREE.Vector3; moved: boolean } | undefined;
    el.addEventListener("pointerdown", (event) => {
      down = { x: event.clientX, y: event.clientY };
      if (event.button !== 0) return;
      const hit = rayAt(event).intersectObjects(this.items, true)[0];
      let o: THREE.Object3D | null = hit?.object ?? null;
      while (o && o.userData.furniture === undefined) o = o.parent;
      if (!hit || !o) return;
      drag = { index: o.userData.furniture as number, item: o, plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), -hit.point.y), start: hit.point.clone(), origin: o.position.clone(), moved: false };
      this.controls.enabled = false;
      el.setPointerCapture(event.pointerId);
    });
    el.addEventListener("pointermove", (event) => {
      if (!drag || !down) return;
      if (!drag.moved && Math.hypot(event.clientX - down.x, event.clientY - down.y) <= 4) return;
      const at = rayAt(event).ray.intersectPlane(drag.plane, new THREE.Vector3());
      if (!at) return;
      if (!drag.moved) {
        drag.moved = true;
        this.pick(drag.index);
        this.onPick?.(drag.index, "furniture");
      }
      drag.item.position.set(drag.origin.x + at.x - drag.start.x, drag.origin.y, drag.origin.z + at.z - drag.start.z);
      this.mark?.update();
    });
    el.addEventListener("pointercancel", () => {
      if (drag) drag.item.position.copy(drag.origin);
      drag = undefined;
      this.controls.enabled = true;
    });
    el.addEventListener("pointerup", (event) => {
      const moved = drag;
      drag = undefined;
      this.controls.enabled = true;
      if (moved?.moved) {
        down = undefined;
        this.onMove?.(moved.index, (moved.item.position.x - moved.origin.x) / M, (moved.item.position.z - moved.origin.z) / M);
        return;
      }
      const from = down;
      down = undefined;
      // Nur ein Klick ohne Ziehen wählt aus, Ziehen dreht die Ansicht
      if (!from || event.button !== 0 || Math.hypot(event.clientX - from.x, event.clientY - from.y) > 4) return;
      const ray = rayAt(event);
      let found: number | undefined;
      let kind: "furniture" | "window" = "furniture";
      for (const hit of ray.intersectObjects([...this.items, ...this.windowParts], true)) {
        let o: THREE.Object3D | null = hit.object;
        while (o && o.userData.furniture === undefined && o.userData.window === undefined) o = o.parent;
        if (o) {
          kind = o.userData.window !== undefined ? "window" : "furniture";
          found = (kind === "window" ? o.userData.window : o.userData.furniture) as number;
          break;
        }
      }
      this.pick(found, kind);
      this.onPick?.(found, kind);
    });
  }

  setPlan(plan: FloorPlan, keepView = false) {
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
      const floor = new THREE.Mesh(geometry, mat((room.floor?.kind && FLOOR_KIND_COLORS[room.floor.kind]) ?? FLOOR_COLORS[room.type] ?? 0xddd3c3, { side: THREE.DoubleSide }));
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
    this.panes = [];
    this.windowParts = [];
    for (const b of wallBlocks(plan)) {
      box(b.x, b.y, b.w, b.h, -3, 0.5, WALL_TOP);
      // Dunkle Mauerkrone, damit der Grundriss von oben lesbar bleibt
      box(b.x, b.y, b.w, b.h, WALL_H, WALL_H + 1.5, WALL_TOP).castShadow = false;
      if (b.kind === "wall") {
        box(b.x, b.y, b.w, b.h, 0, WALL_H, WALL);
      } else if (b.kind === "door") {
        box(b.x, b.y, b.w, b.h, DOOR_H, WALL_H, WALL);
      } else {
        // Das Fenster zu diesem Wandstück: das mit dem geringsten Abstand zur Blockmitte
        const mid = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
        let wi = -1;
        let near = Infinity;
        plan.windows.forEach((win, i) => {
          const dx = win.b.x - win.a.x;
          const dy = win.b.y - win.a.y;
          const t = Math.max(0, Math.min(1, ((mid.x - win.a.x) * dx + (mid.y - win.a.y) * dy) / (dx * dx + dy * dy || 1)));
          const dist = Math.hypot(mid.x - win.a.x - dx * t, mid.y - win.a.y - dy * t);
          if (dist < near) {
            near = dist;
            wi = i;
          }
        });
        const SILL_H = Math.max(0, Math.min(WINDOW_TOP - 20, plan.windows[wi]?.sill ?? 90));
        const parts: THREE.Object3D[] = [];
        if (SILL_H > 0) parts.push(box(b.x, b.y, b.w, b.h, 0, SILL_H, WALL));
        parts.push(box(b.x, b.y, b.w, b.h, WINDOW_TOP, WALL_H, WALL));
        const glass = box(b.x + b.w * 0.35, b.y + b.h * 0.35, Math.max(b.w * 0.3, 2), Math.max(b.h * 0.3, 2), SILL_H, WINDOW_TOP, new THREE.MeshStandardMaterial({ color: 0x9fd3de, transparent: true, opacity: 0.35, roughness: 0.1 }));
        // Bei Fenstern in waagerechten Wänden ist der Block breit und flach: Scheibe über die ganze Länge
        if (b.w > b.h) glass.scale.x = 1 / 0.3;
        else glass.scale.z = 1 / 0.3;
        glass.castShadow = false;
        parts.push(glass);
        if (wi >= 0) {
          for (const part of parts) part.userData.window = wi;
          this.windowParts.push(...parts);
          this.panes[wi] ??= glass;
        }
      }
    }

    this.items = [];
    for (const f of plan.furniture) {
      const before = model.children.length;
      this.furniture(f, model, plan.look);
      if (model.children.length > before) {
        const made = model.children[model.children.length - 1];
        made.userData.furniture = this.items.length;
        this.items.push(made);
      } else this.items.push(new THREE.Group());
      // Eigene Höhe: Das fertige Möbel wird vom Boden aus auf die gewünschte Höhe gestreckt
      const built = model.children[model.children.length - 1];
      if (f.height && f.height > 0 && built && !f.type.startsWith("stairs")) {
        const top = new THREE.Box3().setFromObject(built).max.y;
        if (top > 0.001) built.scale.y = (f.height * M) / top;
      }
    }

    // Unsichtbare Decke über allen Innenräumen: Sie ist nur für den Schattenwurf da, damit beim
    // Sonnenlauf Licht allein durch Fenster und Türen fällt, als wäre die Wohnung geschlossen.
    const ceiling = new THREE.Group();
    const unseen = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    for (const room of plan.rooms) {
      if (room.polygon.length < 3 || room.type === "balcony") continue;
      const shape = new THREE.Shape(room.polygon.map((p) => new THREE.Vector2(p.x * M, p.y * M)));
      const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.03, bevelEnabled: false });
      geometry.rotateX(Math.PI / 2);
      const slab = new THREE.Mesh(geometry, unseen);
      slab.position.y = WALL_H * M + 0.03;
      slab.castShadow = true;
      ceiling.add(slab);
    }
    model.add(ceiling);
    this.ceiling = ceiling;

    // Sonne mit Schatten, auf die Größe des Plans abgestimmt
    const size = Math.max(maxX - minX, maxY - minY) * M;
    const center = new THREE.Vector3(((minX + maxX) / 2) * M, 0, ((minY + maxY) / 2) * M);
    const sun = new THREE.DirectionalLight(0xfff4e0, 2.2);
    sun.target.position.copy(center);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    const cam = sun.shadow.camera;
    cam.left = cam.bottom = -size;
    cam.right = cam.top = size;
    cam.far = size * 5;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    model.add(sun, sun.target);
    this.sun = sun;
    this.center = center;
    this.size = size;
    this.north = plan.compass?.north ?? 0;
    this.compass.hidden = !plan.compass;
    this.applySun();
    if (this.picked !== undefined && !(this.pickedKind === "window" ? this.panes : this.items)[this.picked]) this.picked = undefined;
    model.updateMatrixWorld(true);
    this.pick(this.picked, this.pickedKind);
    if (keepView) return;

    this.controls.target.copy(center);
    this.camera.position.copy(center).add(new THREE.Vector3(size * 0.08, size * 1.05, size * 0.6));
    this.controls.minDistance = 1;
    this.controls.maxDistance = size * 4;
    this.controls.update();
  }

  /** Schaltet den Sonnenlauf ein (mit Zeitpunkt) oder aus. Liefert den Sonnenstand zurück. */
  setSun(date: Date | undefined) {
    this.sunDate = date;
    return this.applySun();
  }

  private applySun() {
    const sun = this.sun;
    if (!sun || !this.ceiling) return undefined;
    const date = this.sunDate;
    this.ceiling.visible = !!date;
    if (!date) {
      // Ohne Sonnenlauf: festes Licht von schräg oben, die offene Wohnung bleibt hell
      sun.position.copy(this.center).add(new THREE.Vector3(-this.size * 0.5, this.size * 1.1, this.size * 0.6));
      sun.intensity = 2.2;
      sun.color.set(0xfff4e0);
      this.sky.intensity = 1.5;
      return undefined;
    }
    const pos = sunPosition(date);
    // Im Plan zeigt Norden um den Winkel north gedreht von oben weg; oben ist in der Szene -z
    const n = (this.north * Math.PI) / 180;
    const a = pos.azimuth;
    const hx = Math.sin(n) * Math.cos(a) + Math.cos(n) * Math.sin(a);
    const hz = -Math.cos(n) * Math.cos(a) + Math.sin(n) * Math.sin(a);
    const alt = Math.max(pos.altitude, 0.01);
    const dir = new THREE.Vector3(hx * Math.cos(alt), Math.sin(alt), hz * Math.cos(alt));
    sun.position.copy(this.center).addScaledVector(dir, this.size * 2.5);
    // Kurz über dem Horizont wird das Licht schwächer und wärmer, nachts ist es aus
    const day = Math.min(1, Math.max(0, pos.altitude / 0.12));
    const high = Math.min(1, Math.max(0, pos.altitude / 0.5));
    sun.intensity = 3.4 * day;
    sun.color.setRGB(1, 0.8 + 0.16 * high, 0.6 + 0.3 * high);
    this.sky.intensity = 0.75 + 0.55 * day;
    return pos;
  }

  /** Ein Möbel aus mehreren Körpern. Lokal liegt die Wandseite bei -z (im Plan oben), die Front bei +z. */
  private furniture(f: Furniture, model: THREE.Group, planLook?: FurnitureLook) {
    const look = STYLED.has(f.type) ? LOOK_MATERIALS[f.look ?? planLook ?? "standard"] : undefined;
    const g = new THREE.Group();
    g.position.set(f.x * M, 0, f.y * M);
    g.rotation.y = (-f.rotation * Math.PI) / 180;
    model.add(g);
    const { w, h } = f;
    const add = (mesh: THREE.Mesh, shadow = true) => {
      const styled = look?.get(mesh.material as THREE.Material);
      if (styled) mesh.material = styled;
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      g.add(mesh);
      return mesh;
    };
    /** Quader: x, y = linke obere Ecke im Plan, z0 bis z1 = Höhe über dem Boden (alles in cm) */
    const part = (x: number, y: number, bw: number, bh: number, z0: number, z1: number, material: THREE.Material) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(bw * M, (z1 - z0) * M, bh * M), material);
      mesh.position.set((x + bw / 2) * M, ((z0 + z1) / 2) * M, (y + bh / 2) * M);
      return add(mesh);
    };
    /** Quader mit runden Kanten, für Polster und Keramik */
    const soft = (x: number, y: number, bw: number, bh: number, z0: number, z1: number, material: THREE.Material, r = 4) => {
      const radius = Math.max(0.5, Math.min(r, bw / 2, bh / 2, (z1 - z0) / 2)) * M;
      const mesh = new THREE.Mesh(new RoundedBoxGeometry(bw * M, (z1 - z0) * M, bh * M, 3, radius), material);
      mesh.position.set((x + bw / 2) * M, ((z0 + z1) / 2) * M, (y + bh / 2) * M);
      return add(mesh);
    };
    /** Stehender Zylinder um (cx, cy); sx/sy strecken ihn zur Ellipse */
    const cyl = (cx: number, cy: number, r: number, z0: number, z1: number, material: THREE.Material, r2 = r, sx = 1, sy = 1) => {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r * M, r2 * M, (z1 - z0) * M, 24), material);
      mesh.position.set(cx * M, ((z0 + z1) / 2) * M, cy * M);
      mesh.scale.set(sx, 1, sy);
      return add(mesh);
    };
    /** Stab zwischen zwei Punkten (x, y, z in cm) */
    const beam = (a: [number, number, number], b: [number, number, number], r: number, material: THREE.Material) => {
      const from = new THREE.Vector3(a[0] * M, a[2] * M, a[1] * M);
      const to = new THREE.Vector3(b[0] * M, b[2] * M, b[1] * M);
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r * M, r * M, from.distanceTo(to), 12), material);
      mesh.position.copy(from).add(to).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize());
      return add(mesh);
    };
    /** Prisma über einem Vieleck im Plan */
    const prism = (points: [number, number][], z0: number, z1: number, material: THREE.Material) => {
      const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x * M, y * M)));
      const geometry = new THREE.ExtrudeGeometry(shape, { depth: (z1 - z0) * M, bevelEnabled: false });
      geometry.rotateX(Math.PI / 2);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.y = z1 * M;
      return add(mesh);
    };
    const whole = (z0: number, z1: number, material: THREE.Material) => part(-w / 2, -h / 2, w, h, z0, z1, material);
    const legs = (height: number, material: THREE.Material, inset = 5, r = 2.2) => {
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) cyl(sx * (w / 2 - inset), sy * (h / 2 - inset), r, 0, height, material, r * 0.8);
    };
    const tableLike = (height: number, material: THREE.Material) => {
      soft(-w / 2, -h / 2, w, h, height - 4, height, material, 1.2);
      part(-w / 2 + 6, -h / 2 + 6, w - 12, h - 12, height - 10, height - 4, WOOD_DARK);
      legs(height - 4, WOOD_DARK, 7, 2.6);
    };
    /** Fronten eines Schranks: Fugen und Griffe auf der Vorderseite */
    const fronts = (z0: number, z1: number, doorWidth: number, handle: "bar" | "knob" = "bar") => {
      const count = Math.max(1, Math.round(w / doorWidth));
      for (let i = 1; i < count; i++) part(-w / 2 + (i * w) / count - 0.3, h / 2 - 0.4, 0.6, 0.6, z0 + 1, z1 - 1, GAP);
      for (let i = 0; i < count; i++) {
        const cx = -w / 2 + ((i + 0.5) * w) / count;
        const hx = count > 1 ? cx + ((i % 2 ? -1 : 1) * w) / count / 2 - (i % 2 ? -4 : 4) : cx;
        if (handle === "knob") cyl(cx, h / 2 + 1, 1.3, (z0 + z1) / 2 - 1.3, (z0 + z1) / 2 + 1.3, CHROME);
        else beam([hx, h / 2 + 1.5, (z0 + z1) / 2 - 8], [hx, h / 2 + 1.5, (z0 + z1) / 2 + 8], 0.6, CHROME);
      }
    };
    const faucet = (cx: number, cy: number, z: number, dir: 1 | -1 = 1) => {
      cyl(cx, cy, 1.3, z, z + 14, CHROME);
      beam([cx, cy, z + 13], [cx, cy + dir * 11, z + 13], 1, CHROME);
      beam([cx, cy + dir * 11, z + 13], [cx, cy + dir * 11, z + 10], 0.9, CHROME);
    };
    switch (f.type) {
      case "bed_double":
      case "bed_single":
      case "bed_water": {
        const frame = f.type === "bed_water" ? FABRIC_DARK : WOOD;
        part(-w / 2, -h / 2, w, h, 12, 30, frame);
        legs(12, WOOD_DARK, 6, 3);
        part(-w / 2, -h / 2 - 1, w, 7, 0, 95, frame);
        soft(-w / 2 + 4, -h / 2 + 6, w - 8, h - 10, 28, 50, WHITE, 6);
        // Decke mit Umschlag
        soft(-w / 2 + 2, -h / 2 + 66, w - 4, h - 68, 44, 54, LINEN, 5);
        soft(-w / 2 + 2, -h / 2 + 58, w - 4, 16, 47, 56, WHITE, 4);
        const pillows = f.type === "bed_single" ? 1 : 2;
        for (let i = 0; i < pillows; i++) {
          const pw = (w - 16) / pillows - 6;
          soft(-w / 2 + 11 + i * (pw + 6), -h / 2 + 10, pw, 42, 48, 61, WHITE, 6).rotation.x = -0.18;
        }
        break;
      }
      case "sofa":
      case "armchair": {
        const arm = Math.min(16, w * 0.16);
        const back = Math.min(22, h * 0.28);
        soft(-w / 2, -h / 2, w, h, 8, 30, FABRIC_DARK, 5);
        legs(8, WOOD_DARK, 7, 2.2);
        soft(-w / 2, -h / 2, w, back, 26, 82, FABRIC_DARK, 7);
        soft(-w / 2, -h / 2, arm, h, 26, 62, FABRIC_DARK, 7);
        soft(w / 2 - arm, -h / 2, arm, h, 26, 62, FABRIC_DARK, 7);
        const count = Math.max(1, Math.round((w - 2 * arm) / 75));
        const cw = (w - 2 * arm) / count;
        for (let i = 0; i < count; i++) {
          soft(-w / 2 + arm + i * cw + 1, -h / 2 + back - 2, cw - 2, h - back + 1, 28, 46, FABRIC, 6);
          soft(-w / 2 + arm + i * cw + 2, -h / 2 + back - 4, cw - 4, 14, 44, 78, FABRIC, 7).rotation.x = -0.14;
        }
        break;
      }
      case "sofa_corner": {
        const d = Math.min(95, w * 0.4, h * 0.5);
        soft(-w / 2, -h / 2, w, d, 8, 30, FABRIC_DARK, 5);
        soft(w / 2 - d, -h / 2, d, h, 8, 30, FABRIC_DARK, 5);
        soft(-w / 2, -h / 2, w, 20, 26, 82, FABRIC_DARK, 7);
        soft(w / 2 - 20, -h / 2, 20, h, 26, 82, FABRIC_DARK, 7);
        soft(-w / 2, -h / 2, 16, d, 26, 62, FABRIC_DARK, 7);
        const across = Math.max(1, Math.round((w - 16 - d) / 80));
        const cw = (w - 16 - d) / across;
        for (let i = 0; i < across; i++) soft(-w / 2 + 16 + i * cw + 1, -h / 2 + 18, cw - 2, d - 17, 28, 46, FABRIC, 6);
        const along = Math.max(1, Math.round((h - 20) / 80));
        const ch = (h - 20) / along;
        for (let i = 0; i < along; i++) soft(w / 2 - d + 1, -h / 2 + 20 + i * ch + 1, d - 21, ch - 2, 28, 46, FABRIC, 6);
        break;
      }
      case "chair":
      case "balcony_chair": {
        const m = f.type === "chair" ? RED : GREY;
        const frame = f.type === "chair" ? WOOD_DARK : STEEL;
        soft(-w / 2, -h / 2, w, h, 42, 48, m, 2.5);
        soft(-w / 2 + 1, -h / 2, w - 2, 4.5, 56, 90, m, 2);
        beam([-w / 2 + 4, -h / 2 + 2.5, 40], [-w / 2 + 4, -h / 2 + 2.5, 60], 1.6, frame);
        beam([w / 2 - 4, -h / 2 + 2.5, 40], [w / 2 - 4, -h / 2 + 2.5, 60], 1.6, frame);
        legs(42, frame, 4, 1.7);
        break;
      }
      case "dining_table":
      case "desk":
        tableLike(75, WOOD);
        break;
      case "coffee_table":
        tableLike(42, WOOD);
        part(-w / 2 + 8, -h / 2 + 8, w - 16, h - 16, 14, 16, WOOD);
        break;
      case "balcony_table": {
        const r = Math.min(w, h) / 2;
        cyl(0, 0, r, 70, 73, GREY);
        cyl(0, 0, 3, 3, 70, STEEL);
        cyl(0, 0, r * 0.45, 0, 3, STEEL);
        break;
      }
      case "nightstand":
        soft(-w / 2, -h / 2, w, h, 6, 50, WHITE, 1.5);
        legs(6, WOOD_DARK, 5, 1.8);
        part(-w / 2 + 2, h / 2 - 0.4, w - 4, 0.6, 27.7, 28.3, GAP);
        fronts(8, 27, 200, "knob");
        fronts(29, 48, 200, "knob");
        cyl(0, 0, 7, 50, 51.5, WOOD);
        cyl(0, 0, 1, 51.5, 68, CHROME);
        cyl(0, 0, 9, 68, 84, LINEN, 6);
        break;
      case "tv":
        part(-w / 2, -h / 2, w, Math.min(h, 6), 85, 85 + w * 0.56, DARK);
        part(-w / 2 + 2, -h / 2 + Math.min(h, 6), w - 4, 0.4, 87, 83 + w * 0.56, SCREEN);
        break;
      case "rug":
        part(-w / 2, -h / 2, w, h, 0.6, 2, FABRIC_DARK).castShadow = false;
        break;
      case "floor_lamp": {
        const r = Math.min(w, h) / 2;
        cyl(0, 0, r * 0.6, 0, 3, DARK);
        cyl(0, 0, 1.4, 3, 150, STEEL);
        cyl(0, 0, r * 0.7, 145, 175, LINEN, r);
        break;
      }
      case "tree": {
        const r = Math.min(w, h) / 2;
        const top = Math.max(300, r * 2.6);
        cyl(0, 0, Math.max(6, r * 0.09), 0, top - r, WOOD_DARK, Math.max(8, r * 0.12));
        for (const [x, y, z, k] of [[0, 0, top - r * 0.5, 1], [r * 0.4, r * 0.1, top - r, 0.7], [-r * 0.35, -r * 0.3, top - r * 0.9, 0.72], [0, r * 0.4, top - r * 1.1, 0.6]]) {
          const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(r * k * M, 1), GREEN);
          crown.position.set(x * M, z * M, y * M);
          add(crown);
        }
        break;
      }
      case "bush": {
        const r = Math.min(w, h) / 2;
        for (const [x, y, k] of [[0, 0, 1], [r * 0.4, r * 0.2, 0.7], [-r * 0.4, -r * 0.1, 0.75]]) {
          const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(r * k * M, 1), GREEN);
          ball.position.set(x * M, r * k * 0.8 * M, y * M);
          add(ball);
        }
        break;
      }
      case "hedge":
        soft(-w / 2, -h / 2, w, h, 0, 120, GREEN, 10);
        break;
      case "tv_unit":
        soft(-w / 2, -h / 2, w, h, 8, 48, WHITE, 1.5);
        legs(8, WOOD_DARK, 6, 2);
        fronts(10, 46, 60, "knob");
        part(-w * 0.12, -4, w * 0.24, 10, 48, 50, DARK);
        part(-2, -2, 4, 4, 50, 58, DARK);
        part(-w * 0.36, -2, w * 0.72, 3, 56, 56 + w * 0.41, DARK);
        part(-w * 0.36 + 1.5, 0.9, w * 0.72 - 3, 0.4, 57.5, 54.5 + w * 0.41, SCREEN);
        break;
      case "wardrobe":
        part(-w / 2, -h / 2, w, h, 6, 212, WHITE);
        part(-w / 2 + 2, -h / 2 + 2, w - 4, h - 5, 0, 6, GAP);
        fronts(8, 210, 55);
        break;
      case "shelf": {
        part(-w / 2, -h / 2, 2, h, 0, 180, WHITE);
        part(w / 2 - 2, -h / 2, 2, h, 0, 180, WHITE);
        part(-w / 2, -h / 2, w, 1.2, 0, 180, WHITE);
        const books = [RED, WOOD, GREY, LINEN, GREEN, FABRIC];
        for (let i = 0; i <= 5; i++) {
          const z = i * 35.6;
          part(-w / 2, -h / 2, w, h, z, z + 2, WHITE);
          if (i === 5) break;
          // Bücherreihe in wechselnder Höhe
          let x = -w / 2 + 4;
          let k = i * 3;
          while (x < w / 2 - 12 && k < i * 3 + 9) {
            const bw = 3 + ((k * 7) % 4);
            part(x, -h / 2 + 3, bw, h * 0.6, z + 2, z + 20 + ((k * 5) % 9), books[k % books.length]);
            x += bw + 0.4;
            k++;
          }
        }
        break;
      }
      case "kitchen_counter":
        part(-w / 2, -h / 2, w, h - 3, 10, 86, WHITE);
        part(-w / 2, -h / 2, w, h - 8, 0, 10, GAP);
        soft(-w / 2, -h / 2, w, h + 1.5, 86, 90, STONE, 0.8);
        part(-w / 2, -h / 2 + h - 3.2, w, 0.4, 70, 70.6, GAP);
        fronts(10, 86, 60);
        break;
      case "stove": {
        part(-w / 2, -h / 2, w, h - 3, 10, 86, WHITE);
        part(-w / 2, -h / 2, w, h - 8, 0, 10, GAP);
        soft(-w / 2, -h / 2, w, h + 1.5, 86, 90, STONE, 0.8);
        part(-w / 2 + 3, -h / 2 + 4, w - 6, h - 10, 90, 90.6, SCREEN);
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          cyl(sx * w * 0.2, sy * h * 0.18 - 1, Math.min(w, h) * 0.13, 90.6, 90.9, GLOW);
          cyl(sx * w * 0.2, sy * h * 0.18 - 1, Math.min(w, h) * 0.09, 90.9, 91.1, SCREEN);
        }
        // Backofen
        part(-w / 2 + 4, h / 2 - 3.2, w - 8, 0.8, 22, 72, SCREEN);
        beam([-w / 2 + 8, h / 2 - 0.5, 76], [w / 2 - 8, h / 2 - 0.5, 76], 0.8, CHROME);
        break;
      }
      case "sink": {
        part(-w / 2, -h / 2, w, h - 3, 10, 86, WHITE);
        part(-w / 2, -h / 2, w, h - 8, 0, 10, GAP);
        soft(-w / 2, -h / 2, w, h + 1.5, 86, 90, STONE, 0.8);
        soft(-w / 2 + 7, -h / 2 + 11, w - 14, h - 22, 89.4, 90.5, STEEL, 2);
        soft(-w / 2 + 10, -h / 2 + 14, w - 20, h - 28, 90.2, 90.8, SINK_DARK, 2);
        faucet(0, -h / 2 + 7, 90);
        fronts(10, 86, 60);
        break;
      }
      case "fridge":
        soft(-w / 2, -h / 2, w, h, 2, 182, STEEL, 2);
        part(-w / 2, h / 2 - 0.3, w, 0.6, 64, 64.8, GAP);
        beam([w / 2 - 6, h / 2 + 1.5, 76], [w / 2 - 6, h / 2 + 1.5, 126], 0.9, CHROME);
        beam([w / 2 - 6, h / 2 + 1.5, 36], [w / 2 - 6, h / 2 + 1.5, 56], 0.9, CHROME);
        break;
      case "washing_machine": {
        soft(-w / 2, -h / 2, w, h, 1, 85, WHITE, 2);
        const r = Math.min(w, 60) * 0.3;
        const ring = cyl(0, 0, r, 0, 2, CHROME);
        ring.rotation.x = Math.PI / 2;
        ring.position.set(0, 42 * M, (h / 2 + 0.5) * M);
        const glass = cyl(0, 0, r * 0.78, 0, 2.6, SCREEN);
        glass.rotation.x = Math.PI / 2;
        glass.position.set(0, 42 * M, (h / 2 + 0.6) * M);
        part(-w / 2 + 4, h / 2 - 0.3, w - 8, 0.7, 72, 81, STONE);
        break;
      }
      case "bathtub": {
        const rim = 6;
        soft(-w / 2, -h / 2, w, rim, 0, 58, WHITE, 3);
        soft(-w / 2, h / 2 - rim, w, rim, 0, 58, WHITE, 3);
        soft(-w / 2, -h / 2, rim, h, 0, 58, WHITE, 3);
        soft(w / 2 - rim, -h / 2, rim, h, 0, 58, WHITE, 3);
        part(-w / 2 + rim - 1, -h / 2 + rim - 1, w - 2 * rim + 2, h - 2 * rim + 2, 0, 18, WHITE);
        part(-w / 2 + rim, -h / 2 + rim, w - 2 * rim, h - 2 * rim, 18, 44, WATER).castShadow = false;
        cyl(-w / 2 + rim / 2 + 1, 0, 1.3, 58, 70, CHROME);
        beam([-w / 2 + rim / 2 + 1, 0, 69], [-w / 2 + rim + 10, 0, 69], 1, CHROME);
        break;
      }
      case "shower": {
        soft(-w / 2, -h / 2, w, h, 0, 6, WHITE, 2);
        cyl(0, 0, 3.5, 6, 6.4, CHROME);
        part(-w / 2, h / 2 - 1, w, 1, 6, 200, GLASS).castShadow = false;
        part(w / 2 - 1, -h / 2, 1, h, 6, 200, GLASS).castShadow = false;
        beam([-w / 2 + 6, -h / 2 + 4, 100], [-w / 2 + 6, -h / 2 + 4, 205], 1, CHROME);
        beam([-w / 2 + 6, -h / 2 + 4, 205], [-w / 2 + 6, -h / 2 + 24, 205], 1, CHROME);
        cyl(-w / 2 + 6, -h / 2 + 24, 9, 201, 203, CHROME);
        break;
      }
      case "toilet": {
        const tank = h * 0.26;
        soft(-w / 2 + 1, -h / 2, w - 2, tank, 40, 82, WHITE, 3);
        cyl(0, -h / 2 + tank + (h - tank) * 0.5, w * 0.36, 0, 36, WHITE, w * 0.26, 1, ((h - tank) * 0.5) / (w * 0.36));
        cyl(0, -h / 2 + tank + (h - tank) * 0.5, w * 0.44, 36, 41, WHITE, w * 0.42, 1, ((h - tank) * 0.52) / (w * 0.44));
        cyl(0, -h / 2 + tank + (h - tank) * 0.5, w * 0.4, 41, 43, LINEN, w * 0.4, 1, ((h - tank) * 0.48) / (w * 0.4));
        part(-4, -h / 2 + tank * 0.3, 8, 5, 82, 83.2, CHROME);
        break;
      }
      case "washbasin": {
        cyl(0, -h / 2 + h * 0.3, 7, 0, 70, WHITE, 9);
        cyl(0, 0, w / 2, 70, 86, WHITE, w * 0.36, 1, h / w);
        cyl(0, 1, w / 2 - 5, 85.6, 86.3, SINK_LIGHT, w / 2 - 5, 1, h / w);
        faucet(0, -h / 2 + 5, 86);
        break;
      }
      case "plant": {
        const r = Math.min(w, h) / 2;
        cyl(0, 0, r * 0.55, 0, 34, POT, r * 0.42);
        cyl(0, 0, r * 0.5, 33, 34.5, SOIL);
        const leaves: [number, number, number, number][] = [
          [0, 0, 34 + r * 1.3, 0.85],
          [r * 0.5, r * 0.2, 34 + r * 0.8, 0.65],
          [-r * 0.45, r * 0.3, 34 + r * 0.9, 0.6],
          [r * 0.1, -r * 0.5, 34 + r * 0.75, 0.62],
          [-r * 0.2, -r * 0.25, 34 + r * 1.9, 0.55],
        ];
        for (const [x, y, z, k] of leaves) {
          const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(r * k * M, 1), GREEN);
          crown.position.set(x * M, z * M, y * M);
          add(crown);
        }
        break;
      }
      case "flower_box":
        part(-w / 2, -h / 2, w, h, 80, 100, POT);
        part(-w / 2 + 2, -h / 2 + 2, w - 4, h - 4, 99, 101, SOIL);
        for (let i = 0; i < Math.max(2, Math.round(w / 22)); i++) {
          const cx = -w / 2 + ((i + 0.5) * w) / Math.max(2, Math.round(w / 22));
          const bush = new THREE.Mesh(new THREE.IcosahedronGeometry(Math.min(11, h * 0.6) * M, 1), i % 2 ? GREEN : RED);
          bush.position.set(cx * M, 108 * M, 0);
          add(bush);
        }
        break;
      case "shaft":
        // Baukörper auf Raumhöhe, rund als (elliptischer) Zylinder
        if (f.round) cyl(0, 0, w / 2, 0, WALL_H, WALL, w / 2, 1, h / w);
        else whole(0, WALL_H, WALL);
        // Schachtöffnungen als dunkle Vertiefung auf der Oberseite
        for (const o of shaftOpenings(w, h, f)) {
          if ("r" in o) cyl(o.cx, o.cy, o.r, WALL_H - 1, WALL_H + 0.4, SHAFT_HOLE);
          else part(o.x0, o.y0, o.x1 - o.x0, o.y1 - o.y0, WALL_H - 1, WALL_H + 0.4, SHAFT_HOLE);
        }
        break;
      case "stairs_straight":
      case "stairs_winder_left":
      case "stairs_winder_right": {
        const winder = f.type !== "stairs_straight";
        // Bei „Antritt links“ ist alles gespiegelt
        const mx = f.type === "stairs_winder_left" ? -1 : 1;
        const l = -w / 2;
        const r = w / 2;
        const b = h / 2;
        const base = winder ? Math.max(-h / 2 + 40, h / 2 - w) : h / 2;
        const run = base + h / 2;
        const count = Math.max(3, Math.round(run / 27));
        const tread = run / count;
        const rise = 18;
        const flip = (pts: [number, number][]) => pts.map(([x, y]) => [x * mx, y] as [number, number]);
        const rect = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
        if (f.down) {
          // Treppe nach unten: dunkle Öffnung mit Geländer an drei Seiten
          prism(flip(rect(l, -h / 2, r, b)), 0.6, 1.4, DARK).castShadow = false;
          const corners: [number, number][] = flip([[l, b], [l, -h / 2], [r, -h / 2], [r, b]]);
          for (const [x, y] of corners) cyl(x, y, 2.2, 0, 95, WOOD_DARK);
          for (let i = 0; i < 3; i++) {
            beam([...corners[i], 92] as [number, number, number], [...corners[i + 1], 92] as [number, number, number], 2, WOOD_DARK);
            beam([...corners[i], 48] as [number, number, number], [...corners[i + 1], 48] as [number, number, number], 1, STEEL);
          }
          break;
        }
        const kind = f.stair ?? "stringer";
        const rails = f.rail ?? "inner";
        const harp = kind === "harp";
        const concrete = kind === "concrete";
        const RAIL = concrete ? STEEL : WOOD_DARK;
        // Senkrechte Dicke der Laufplatte einer Betontreppe
        const drop = Math.max(4, f.slab ?? 18) * (Math.hypot(tread, rise) / tread);
        /** Körper mit schräger Unterseite zwischen Vorder- und Hinterkante einer Stufe */
        const ramp = (front: [number, number][], back: [number, number][], top: number, zf: number, zb: number) => {
          const v = (p: [number, number], z: number) => [p[0] * mx * M, z * M, p[1] * M];
          const [a, bb, c, d] = [front[0], front[1], back[1], back[0]];
          const P = [v(a, top), v(bb, top), v(c, top), v(d, top), v(a, zf), v(bb, zf), v(c, zb), v(d, zb)];
          const quads = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
          const pos: number[] = [];
          for (const [i, j, k, m] of quads) for (const n of [i, j, k, i, k, m]) pos.push(...P[n]);
          const geometry = new THREE.BufferGeometry();
          geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
          geometry.computeVertexNormals();
          add(new THREE.Mesh(geometry, CONCRETE));
        };
        /** Eine Stufe. edges = Vorder- und Hinterkante für die schräge Unterseite der Betontreppe */
        const step = (pts: [number, number][], level: number, edges?: [[number, number][], [number, number][]]) => {
          const top = level * rise;
          if (top > WALL_H + rise) return;
          if (concrete) {
            if (edges) ramp(edges[0], edges[1], top, Math.max(0, top - rise - drop), Math.max(0, top - drop));
            else prism(flip(pts), Math.max(0, top - rise - drop), top, CONCRETE);
          } else if (kind === "solid") {
            prism(flip(pts), 0, top - 4, WOOD_DARK);
            prism(flip(pts), top - 4, top, WOOD);
          } else prism(flip(pts), top - 5, top, WOOD);
        };
        /** Wange: hochkant stehende Bohle zwischen zwei Punkten, unter den Trittstufen */
        const stringer = (a: [number, number, number], b: [number, number, number], inner = false) => {
          if (kind !== "stringer" && !(harp && !inner)) return;
          const from = new THREE.Vector3(a[0] * mx * M, (a[2] - 16) * M, a[1] * M);
          const to = new THREE.Vector3(b[0] * mx * M, (b[2] - 16) * M, b[1] * M);
          const mesh = new THREE.Mesh(new THREE.BoxGeometry(from.distanceTo(to) + 0.08, 0.24, 0.045), WOOD_DARK);
          mesh.position.copy(from).add(to).multiplyScalar(0.5);
          const flat = Math.atan2(-(to.z - from.z), to.x - from.x);
          mesh.rotation.order = "YZX";
          mesh.rotation.y = flat;
          mesh.rotation.z = Math.asin((to.y - from.y) / (from.distanceTo(to) || 1));
          add(mesh);
        };
        type P3 = [number, number, number];
        const post = (x: number, y: number, z0: number, z1: number, radius = 3.5) => cyl(mx * x, y, radius, z0, z1, RAIL);
        /**
         * Geländerstück von a nach b (z = Höhe der Stufenkante). Der Handlauf liegt 90 cm darüber,
         * die Stäbe stehen auf den Stufen (feet, z = Oberkante der Stufe). Bei der Harfentreppe
         * laufen die Stäbe als Harfe von der Stufe bis zur Decke.
         */
        const railing = (a: P3, b: P3, feet: P3[], harpSide = false) => {
          const dx = b[0] - a[0];
          const dy = b[1] - a[1];
          const len2 = dx * dx + dy * dy || 1;
          const zAt = (x: number, y: number) => a[2] + (b[2] - a[2]) * Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len2)) + 90;
          beam([mx * a[0], a[1], a[2] + 90], [mx * b[0], b[1], b[2] + 90], 2.4, RAIL);
          for (const [x, y, z] of feet) {
            if (z > WALL_H + rise) continue;
            const zr = zAt(x, y);
            if (harpSide) beam([mx * x, y, z - 5], [mx * x, y, Math.max(WALL_H, zr)], 0.9, STEEL);
            else beam([mx * x, y, z], [mx * x, y, zr], 0.8, STEEL);
          }
        };
        // Die Pfostenseite liegt in Laufrichtung rechts, bei gespiegelten Treppen links
        const postSide = mx === 1 ? "right" : "left";
        const outer = rails === "both" || ((rails === "left" || rails === "right") && rails !== postSide);
        const inner = rails === "both" || rails === "inner" || rails === postSide || harp;
        let level = 0;
        if (winder) {
          const entry = Math.max(0, f.entry ?? 0);
          const steps = Math.round(entry / 27);
          const feetIn: P3[] = [];
          const feetOut: P3[] = [];
          // Gerade Antrittsstufen laufen von außen auf den Pfosten zu
          for (let i = 0; i < steps; i++) {
            const d = entry / steps;
            const x1 = r + entry - i * d;
            step(rect(x1 - d, base, x1, b), ++level, [[[x1, base], [x1, b]], [[x1 - d, base], [x1 - d, b]]]);
            for (const q of [0.25, 0.75]) {
              feetIn.push([x1 - q * d, base + 2, level * rise]);
              feetOut.push([x1 - q * d, b - 2, level * rise]);
            }
          }
          // Wendelstufen fächern um den Pfosten
          const side = b - base;
          const fans = 5;
          const hit = (deg: number): [number, number] => {
            const a = (deg * Math.PI) / 180;
            const dx = -Math.sin(a);
            const dy = Math.cos(a);
            const k = Math.min(dx ? w / -dx : Infinity, dy ? side / dy : Infinity);
            return [r + dx * k, base + dy * k];
          };
          // Wangen: am Antritt vorn und hinten, im Wendelbereich außen herum
          if (steps) {
            stringer([r + entry, b - 2, 0], [r, b - 2, steps * rise]);
            stringer([r + entry, base + 2, 0], [r, base + 2, steps * rise], true);
          }
          stringer([r, b - 2, steps * rise], [l + 2, b - 2, (steps + 2.5) * rise]);
          stringer([l + 2, b - 2, (steps + 2.5) * rise], [l + 2, base, (steps + 5) * rise]);
          // Lage auf dem Außenrand: erst die Antrittskante entlang, dann die Außenseite hoch
          const along = (p: [number, number]) => (Math.abs(p[1] - b) < 0.01 ? r - p[0] : w + (b - p[1]));
          const at = (d: number): [number, number] => (d <= w ? [r - d, b - 2] : [l + 2, b - (d - w)]);
          const fanFeet: [number, number][] = [];
          for (let i = 0; i < fans; i++) {
            const p0 = hit((i * 90) / fans);
            const p1 = hit(((i + 1) * 90) / fans);
            const pts: [number, number][] = [[r, base], p0];
            // Liegen die Treffer auf verschiedenen Kanten, gehört die Außenecke dazu
            if (Math.abs(p0[1] - b) < 0.01 && Math.abs(p1[0] - l) < 0.01 && Math.abs(p1[1] - b) > 0.01) pts.push([l, b]);
            pts.push(p1);
            step(pts, ++level);
            const d0 = along(p0);
            const d1 = along(p1);
            for (const q of [0.3, 0.7]) fanFeet.push([d0 + (d1 - d0) * q, level * rise]);
          }
          const zStart = (steps + 1) * rise;
          const zEnd = (steps + fans + 1) * rise;
          // Mittelpfosten der Wendelung, bei der Harfe bis zur Decke
          if (inner) post(r, base, 0, harp ? Math.max(WALL_H, zEnd + 95) : zEnd + 95, 4.5);
          if (steps && inner) {
            post(r + entry, base, 0, rise + 95);
            railing([r + entry, base, rise], [r, base, zStart], feetIn, harp);
          }
          if (outer) {
            const zCorner = zStart + (zEnd - zStart) * (w / (w + side));
            post(r + (steps ? entry : 0), b, 0, rise + 95);
            if (steps) railing([r + entry, b, rise], [r, b, zStart], feetOut);
            const foot = (d: number, z: number): P3 => [...at(d), z];
            railing([r, b, zStart], [l, b, zCorner], fanFeet.filter(([d]) => d <= w).map(([d, z]) => foot(d, z)));
            railing([l, b, zCorner], [l, base, zEnd], fanFeet.filter(([d]) => d > w).map(([d, z]) => foot(d, z)));
            post(l, b, Math.max(0, zCorner - rise - 30), zCorner + 95);
            if (steps) post(r, b, Math.max(0, zStart - rise - 30), zStart + 95);
          }
        } else {
          if (inner) post(r, b, 0, rise + 95, 4.5);
          if (outer) post(l, b, 0, rise + 95, 4.5);
        }
        const first = level;
        let last = level;
        for (let i = 0; i < count && (level + 1) * rise <= WALL_H + rise; i++) {
          const y0 = base - i * tread;
          step(rect(l, y0 - tread, r, y0), ++level, [[[l, y0], [r, y0]], [[l, y0 - tread], [r, y0 - tread]]]);
          last = level;
        }
        const flight = last - first;
        if (flight > 0) {
          const y0 = base;
          const y1 = base - flight * tread;
          stringer([l + 2, y0, first * rise], [l + 2, y1, last * rise]);
          stringer([r - 2, y0, first * rise], [r - 2, y1, last * rise], true);
          for (const [x, on, harpSide] of [[r, inner, harp], [l, outer, false]] as [number, boolean, boolean][]) {
            if (!on) continue;
            const feet: P3[] = [];
            for (let i = 1; i <= flight; i++) for (const q of [0.25, 0.75]) feet.push([x + (x > 0 ? -2 : 2), base - (i - 1 + q) * tread, (first + i) * rise]);
            railing([x, y0, (first + 1) * rise], [x, y1, (last + 1) * rise], feet, harpSide);
            post(x, y1, last * rise, (last + 1) * rise + 95);
          }
        }
        break;
      }
    }
  }
}
