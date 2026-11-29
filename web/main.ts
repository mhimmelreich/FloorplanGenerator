import { toExchange } from "../shared/exchange.ts";
import { straighten } from "../shared/straighten.ts";
import { imagePdf } from "./pdf.ts";
import { initArea } from "./area.ts";
import { initAccount } from "./account.ts";
import * as pdfjs from "pdfjs-dist";
import pdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { FloorPlan } from "../shared/schema.ts";
import { CATALOG, Editor } from "./editor.ts";
import { initLibrary } from "./library.ts";
import { clearDoorSwings } from "../shared/render.ts";
import { initMap } from "./map.ts";
import { initBanner } from "./banner.ts";

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorker;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const upload = $("upload");
const drop = $("drop");
const fileInput = $<HTMLInputElement>("file");
const source = $("source");
const view = $<HTMLCanvasElement>("view");
const notesList = $("notes");
const modeHint = $("modehint");
const titleInput = $<HTMLInputElement>("title");
const goButton = $<HTMLButtonElement>("go");
const status = $("status");
const result = $("result");
const graphic = $("graphic");

interface P {
  x: number;
  y: number;
}
type Mode = "line" | "lasso" | "note";

/** Hochgeladener Plan in voller Auflösung, unverändert */
let page: HTMLCanvasElement | undefined;
/** Gedrehter und ausgerichteter Plan; alle Koordinaten unten beziehen sich auf dieses Bild (0 bis 1). */
let work: HTMLCanvasElement | undefined;
/** Drehung des Plans in Grad im Uhrzeigersinn */
let angle = 0;
let mode: Mode = "lasso";
/** Polygonlasso um den zu erkennenden Bereich */
let lasso: P[] = [];
let lassoClosed = false;
/** Anmerkungen zu Abweichungen vom Plan */
let notes: { p: P; text: string }[] = [];
/** Referenzlinie, während sie gezogen wird */
let line: { a: P; b: P } | undefined;
let hover: P | undefined;

const HINTS: Record<Mode, string> = {
  line: "Ziehe eine Linie entlang einer Wand, die waagerecht oder senkrecht sein soll. Der Plan wird danach ausgerichtet.",
  lasso:
    "Klicke die Ecken des Bereichs an, der erkannt werden soll. Ein Klick auf den ersten Punkt oder ein Doppelklick schließt die Fläche. Ohne Bereich wird der ganze Plan verwendet.",
  note: "Klicke auf eine Stelle im Plan und beschreibe darunter, was dort vom Plan abweicht, zum Beispiel „Wand entfernt“ oder „Tür zugemauert“.",
};

// ---------- Karteireiter ----------

let tab: "home" | "source" | "result" | "3d" = "source";
let view3d: import("./view3d.ts").View3D | undefined;
let hasResult = false;
const tabs = $("tabs");
const tabButtons = [...tabs.querySelectorAll<HTMLButtonElement>("button[data-view]")];

/** Zeigt je nach Karteireiter den Originalplan oder bildschirmfüllend das Ergebnis. */
function updateView() {
  const showResult = tab === "result" && hasResult;
  tabs.hidden = !page && !hasResult;
  upload.hidden = showResult || !!page;
  source.hidden = showResult || !page;
  result.hidden = !showResult;
  const show3d = tab === "3d" && hasResult;
  if (show3d) {
    upload.hidden = true;
    source.hidden = true;
  }
  // Startseite: Upload und gespeicherte Erkennungen, der geöffnete Plan bleibt in den anderen Reitern erhalten
  const home = tab === "home";
  $("floors").classList.toggle("off", home);
  if (home) {
    upload.hidden = false;
    source.hidden = true;
    result.hidden = true;
  }
  $("view3d").hidden = !show3d;
  $("tabtools").hidden = home || !(showResult || show3d);
  document.body.classList.toggle("wide", showResult || show3d);
  const active = home ? "home" : show3d ? "3d" : showResult ? "result" : "source";
  for (const button of tabButtons) {
    button.classList.toggle("active", button.dataset.view === active);
    if (button.dataset.view === "source") button.disabled = !page;
    else if (button.dataset.view !== "home") button.disabled = !hasResult;
  }
  if (showResult) editor.refresh();
  if (show3d) void open3d();
  else {
    view3d?.stop();
    stopSunPlay();
  }
}

// Sonnenlauf in der 3D-Ansicht
const sunOn = $("sun-on") as HTMLInputElement;
const sunNorth = $("sun-north") as HTMLInputElement;
const sunDate = $("sun-date") as HTMLInputElement;
const sunTime = $("sun-time") as HTMLInputElement;
const sunPlay = $("sun-play") as HTMLButtonElement;
let sunTimer = 0;
{
  const now = new Date();
  sunDate.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function stopSunPlay() {
  clearInterval(sunTimer);
  sunTimer = 0;
  sunPlay.textContent = "Tag abspielen";
}

function updateSun() {
  const plan = editor.currentPlan();
  if (document.activeElement !== sunNorth) sunNorth.value = plan?.compass ? String(plan.compass.north) : "";
  const minutes = Number(sunTime.value);
  $("sun-clock").textContent = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  for (const el of [sunDate, sunTime, sunPlay]) el.disabled = !sunOn.checked;
  const info = $("sun-info");
  if (!sunOn.checked) {
    view3d?.setSun(undefined);
    info.textContent = "";
    return;
  }
  const [y, m, d] = (sunDate.value || "2026-06-21").split("-").map(Number);
  // Die Uhrzeit gilt am Standort (deutsche Zeit, mit Sommerzeit), egal wo der Browser läuft
  const guess = Date.UTC(y, m - 1, d, 0, minutes);
  const wall = new Date(new Date(guess).toLocaleString("en-US", { timeZone: "Europe/Berlin" }) + " UTC").getTime();
  const pos = view3d?.setSun(new Date(guess - (wall - guess)));
  if (!pos) return;
  const names = ["Norden", "Nordosten", "Osten", "Südosten", "Süden", "Südwesten", "Westen", "Nordwesten"];
  const from = names[Math.round(pos.azimuth / (Math.PI / 4)) % 8];
  const height = Math.round((pos.altitude * 180) / Math.PI);
  info.textContent =
    (height > 0 ? `Sonne aus ${from}, ${height}° über dem Horizont.` : "Die Sonne steht unter dem Horizont.") +
    (plan?.compass ? "" : " Norden ist noch nicht angegeben, angenommen wird oben.");
}

for (const el of [sunOn, sunDate, sunTime]) el.addEventListener("input", updateSun);
sunNorth.addEventListener("input", () => {
  editor.setNorth(sunNorth.value);
  const plan = editor.currentPlan();
  if (plan && view3d) {
    view3d.setPlan(plan);
    updateSun();
  }
});
sunPlay.addEventListener("click", () => {
  if (sunTimer) {
    stopSunPlay();
    return;
  }
  sunPlay.textContent = "Anhalten";
  sunTimer = window.setInterval(() => {
    const next = Number(sunTime.value) + 10;
    sunTime.value = String(next > Number(sunTime.max) ? Number(sunTime.min) : next);
    updateSun();
  }, 120);
});

// Auswahl in 3D: Felder für das angeklickte Objekt
let picked3d: number | undefined;
let pickedWindow: number | undefined;
function showPick3d(index: number | undefined, kind: "furniture" | "window" = "furniture") {
  const win = kind === "window" && index !== undefined ? editor.currentPlan()?.windows[index] : undefined;
  pickedWindow = win ? index : undefined;
  for (const el of document.querySelectorAll<HTMLElement>("#pick3d .furn3d")) el.hidden = !!win;
  $("pick3d-sill-field").hidden = !win;
  if (win) {
    picked3d = undefined;
    $("pick3d").hidden = false;
    $("pick3d-name").textContent = "Fenster";
    const sill = $<HTMLInputElement>("pick3d-sill");
    if (document.activeElement !== sill) sill.value = String(win.sill ?? 90);
    return;
  }
  const f = index === undefined ? undefined : editor.currentPlan()?.furniture[index];
  picked3d = f ? index : undefined;
  $("pick3d").hidden = !f;
  if (!f || index === undefined) return;
  $("pick3d-name").textContent = CATALOG[f.type][0];
  const set = (id: string, value: string) => {
    const input = $<HTMLInputElement>(id);
    if (document.activeElement !== input) input.value = value;
  };
  const stair = f.type.startsWith("stairs");
  $<HTMLInputElement>("pick3d-z").disabled = stair;
  set("pick3d-z", f.height ? String(Math.round(f.height)) : "");
  $<HTMLInputElement>("pick3d-z").placeholder = stair ? "–" : String(view3d?.heightOf(index) || "auto");
  set("pick3d-w", String(Math.round(f.w)));
  set("pick3d-h", String(Math.round(f.h)));
  set("pick3d-rot", String(Math.round(f.rotation)));
}
/** Übernimmt eine Änderung aus 3D in den Plan und baut die Ansicht neu, ohne die Kamera zu bewegen */
function change3d(apply: (f: FloorPlan["furniture"][number], plan: FloorPlan) => void) {
  const index = picked3d;
  if (index === undefined || !editor.currentPlan()?.furniture[index]) return;
  editor.change((plan) => apply(plan.furniture[index], plan));
  refresh3d();
}
function refresh3d() {
  const plan = editor.currentPlan();
  if (!plan || !view3d || tab !== "3d") return;
  view3d.setPlan(plan, true);
  if (pickedWindow !== undefined) showPick3d(pickedWindow, "window");
  else showPick3d(picked3d);
}
$("pick3d-sill").addEventListener("change", () => {
  const index = pickedWindow;
  if (index === undefined || !editor.currentPlan()?.windows[index]) return;
  editor.change((plan) => {
    const win = plan.windows[index];
    win.sill = Math.max(0, Math.min(195, Number($<HTMLInputElement>("pick3d-sill").value) || 0));
    if (win.sill === 90) delete win.sill;
  });
  refresh3d();
});
const num3d = (id: string, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number($<HTMLInputElement>(id).value) || lo));
$("pick3d-z").addEventListener("change", () =>
  change3d((f) => {
    const value = Number($<HTMLInputElement>("pick3d-z").value);
    if (value > 0) f.height = Math.min(400, value);
    else delete f.height;
  }),
);
$("pick3d-w").addEventListener("change", () => change3d((f) => (f.w = num3d("pick3d-w", 5, 1000))));
$("pick3d-h").addEventListener("change", () => change3d((f) => (f.h = num3d("pick3d-h", 5, 1000))));
$("pick3d-rot").addEventListener("change", () => change3d((f) => (f.rotation = ((Math.round(Number($<HTMLInputElement>("pick3d-rot").value) || 0) % 360) + 360) % 360)));
$("pick3d-remove").addEventListener("click", () => {
  const index = picked3d;
  if (index === undefined) return;
  editor.change((plan) => plan.furniture.splice(index, 1));
  view3d?.pick(undefined);
  showPick3d(undefined);
  refresh3d();
});
// Rückgängig wirkt auch in der 3D-Ansicht
$("e-undo").addEventListener("click", () => setTimeout(refresh3d, 0));

/** Lädt die 3D-Ansicht erst bei Bedarf und zeigt den aktuellen Bearbeitungsstand. */
async function open3d() {
  const plan = editor.currentPlan();
  if (!plan) return;
  try {
    if (!view3d) {
      view3d = new (await import("./view3d.ts")).View3D($("stage3d"));
      view3d.onPick = showPick3d;
      view3d.onMove = (index, dx, dy) => {
        picked3d = index;
        change3d((f) => {
          f.x = Math.round((f.x + dx) * 10) / 10;
          f.y = Math.round((f.y + dy) * 10) / 10;
        });
      };
    }
    view3d.pick(undefined);
    showPick3d(undefined);
    view3d.setPlan(plan);
    updateSun();
    if (tab === "3d") view3d.start();
  } catch (error) {
    console.error(error);
    setStatus("Die 3D-Ansicht konnte nicht gestartet werden. Der Browser unterstützt vermutlich kein WebGL.", true);
  }
}

function setStatus(text: string, error = false) {
  status.hidden = !text;
  status.textContent = text;
  status.classList.toggle("error", error);
}

function setMode(next: Mode) {
  mode = next;
  line = undefined;
  for (const button of document.querySelectorAll<HTMLButtonElement>("button.tool")) {
    button.classList.toggle("active", button.dataset.mode === mode);
  }
  modeHint.textContent = HINTS[mode];
  draw();
}

// ---------- Datei laden ----------

async function loadFile(file: File) {
  setStatus("");
  hasResult = false;
  try {
    const canvas = document.createElement("canvas");
    if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
      const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
      const first = await pdf.getPage(1);
      const base = first.getViewport({ scale: 1 });
      const viewport = first.getViewport({ scale: 3200 / Math.max(base.width, base.height) });
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await first.render({ canvas, viewport }).promise;
    } else {
      const bitmap = await createImageBitmap(file);
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    }
    page = canvas;
    angle = 0;
    tab = "source";
    updateView();
    rebuild();
    setMode("lasso");
  } catch (error) {
    console.error(error);
    setStatus("Die Datei konnte nicht gelesen werden. Unterstützt werden PDF, JPG und PNG.", true);
  }
}

fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  if (file) void loadFile(file);
  fileInput.value = "";
});
for (const type of ["dragenter", "dragover"]) {
  drop.addEventListener(type, (event) => {
    event.preventDefault();
    drop.classList.add("over");
  });
}
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (event) => {
  event.preventDefault();
  drop.classList.remove("over");
  const file = (event as DragEvent).dataTransfer?.files[0];
  if (file) void loadFile(file);
});

$("reset").addEventListener("click", () => {
  page = undefined;
  work = undefined;
  hasResult = false;
  tab = "source";
  updateView();
  setStatus("");
});

// ---------- Drehen und Ausrichten ----------

/** Baut das Arbeitsbild aus dem Original und dem aktuellen Winkel neu auf. */
function rebuild(keep?: (p: P) => P) {
  if (!page) return;
  const rad = (angle * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(page.width * cos + page.height * sin);
  canvas.height = Math.round(page.width * sin + page.height * cos);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(rad);
  ctx.drawImage(page, -page.width / 2, -page.height / 2);
  work = canvas;
  if (keep) {
    lasso = lasso.map(keep);
    notes = notes.map((note) => ({ ...note, p: keep(note.p) }));
  } else {
    lasso = [];
    lassoClosed = false;
    notes = [];
    renderNotes();
  }
  const scale = Math.min(1, 1800 / canvas.width);
  view.width = Math.round(canvas.width * scale);
  view.height = Math.round(canvas.height * scale);
  draw();
}

/** Dreht den Plan um `delta` Grad und nimmt Lasso und Anmerkungen mit. */
function rotateBy(delta: number) {
  if (!work) return;
  const old = { w: work.width, h: work.height };
  const rad = (delta * Math.PI) / 180;
  angle = (angle + delta) % 360;
  let next = { w: 1, h: 1 };
  rebuild((p) => {
    // Punkt um die Bildmitte drehen; die neue Bildgröße steht erst nach dem Aufbau fest.
    const x = (p.x - 0.5) * old.w;
    const y = (p.y - 0.5) * old.h;
    return { x: x * Math.cos(rad) - y * Math.sin(rad), y: x * Math.sin(rad) + y * Math.cos(rad) };
  });
  next = { w: work!.width, h: work!.height };
  const back = (p: P) => ({ x: p.x / next.w + 0.5, y: p.y / next.h + 0.5 });
  lasso = lasso.map(back);
  notes = notes.map((note) => ({ ...note, p: back(note.p) }));
  draw();
}

$("rot-left").addEventListener("click", () => rotateBy(-90));
$("rot-right").addEventListener("click", () => rotateBy(90));
$("clear").addEventListener("click", () => {
  angle = 0;
  rebuild();
});
for (const button of document.querySelectorAll<HTMLButtonElement>("button.tool")) {
  button.addEventListener("click", () => setMode(button.dataset.mode as Mode));
}

// ---------- Zeichnen der Arbeitsfläche ----------

function draw() {
  if (!work) return;
  const ctx = view.getContext("2d")!;
  const w = view.width;
  const h = view.height;
  const px = (p: P) => [p.x * w, p.y * h] as const;
  const unit = w / 900;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(work, 0, 0, w, h);

  if (lasso.length) {
    const outline = () => {
      ctx.beginPath();
      lasso.forEach((p, i) => (i ? ctx.lineTo(...px(p)) : ctx.moveTo(...px(p))));
    };
    if (lassoClosed) {
      // Alles außerhalb des Bereichs abdunkeln
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      lasso.forEach((p, i) => (i ? ctx.lineTo(...px(p)) : ctx.moveTo(...px(p))));
      ctx.closePath();
      ctx.fillStyle = "rgba(30, 40, 50, 0.45)";
      ctx.fill("evenodd");
      ctx.restore();
    }
    outline();
    if (lassoClosed) ctx.closePath();
    else if (hover && mode === "lasso") ctx.lineTo(...px(hover));
    ctx.strokeStyle = "#3d5a73";
    ctx.lineWidth = 2 * unit;
    ctx.stroke();
    for (const [i, p] of lasso.entries()) {
      ctx.beginPath();
      ctx.arc(...px(p), (i === 0 && !lassoClosed ? 6 : 3.5) * unit, 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.stroke();
    }
  }

  if (line) {
    ctx.beginPath();
    ctx.moveTo(...px(line.a));
    ctx.lineTo(...px(line.b));
    ctx.strokeStyle = "#d5463d";
    ctx.lineWidth = 2 * unit;
    ctx.setLineDash([8 * unit, 5 * unit]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  notes.forEach((note, i) => drawMarker(ctx, px(note.p)[0], px(note.p)[1], 11 * unit, i + 1));
}

function drawMarker(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, num: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = "#d5463d";
  ctx.fill();
  ctx.lineWidth = r * 0.18;
  ctx.strokeStyle = "#fff";
  ctx.stroke();
  ctx.fillStyle = "#fff";
  ctx.font = `700 ${r * 1.25}px 'Segoe UI', Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(num), x, y + r * 0.06);
}

// ---------- Eingaben auf der Arbeitsfläche ----------

function relative(event: MouseEvent): P {
  const box = view.getBoundingClientRect();
  return {
    x: Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)),
    y: Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)),
  };
}

/** Abstand zweier Punkte in Bildschirmpixeln */
function screenDistance(a: P, b: P) {
  const box = view.getBoundingClientRect();
  return Math.hypot((a.x - b.x) * box.width, (a.y - b.y) * box.height);
}

function closeLasso() {
  if (lasso.length >= 3) lassoClosed = true;
  else lasso = [];
  draw();
}

view.addEventListener("pointerdown", (event) => {
  if (!work) return;
  const p = relative(event);
  if (mode === "line") {
    line = { a: p, b: p };
    view.setPointerCapture(event.pointerId);
  } else if (mode === "lasso") {
    if (lassoClosed) {
      lasso = [];
      lassoClosed = false;
    }
    if (lasso.length >= 3 && screenDistance(p, lasso[0]) < 12) closeLasso();
    else if (!lasso.length || screenDistance(p, lasso[lasso.length - 1]) > 3) lasso.push(p);
  } else {
    notes.push({ p, text: "" });
    renderNotes(notes.length - 1);
  }
  draw();
});

view.addEventListener("pointermove", (event) => {
  hover = relative(event);
  if (line) line.b = hover;
  if (line || (mode === "lasso" && lasso.length && !lassoClosed)) draw();
});

view.addEventListener("pointerup", () => {
  if (!line || !work) return;
  const dx = (line.b.x - line.a.x) * work.width;
  const dy = (line.b.y - line.a.y) * work.height;
  line = undefined;
  if (Math.hypot(dx, dy) * (view.getBoundingClientRect().width / work.width) < 25) {
    draw();
    return;
  }
  // Abweichung der Linie von der nächsten Waagerechten oder Senkrechten ausgleichen
  const theta = (Math.atan2(dy, dx) * 180) / Math.PI;
  rotateBy(-(theta - Math.round(theta / 90) * 90));
});

view.addEventListener("dblclick", () => {
  if (mode === "lasso" && !lassoClosed) closeLasso();
});

function renderNotes(focus?: number) {
  notesList.replaceChildren(
    ...notes.map((note, i) => {
      const item = document.createElement("li");
      const num = document.createElement("span");
      num.className = "num";
      num.textContent = String(i + 1);
      const input = document.createElement("input");
      input.type = "text";
      input.placeholder = "Was weicht hier vom Plan ab?";
      input.value = note.text;
      input.addEventListener("input", () => (note.text = input.value));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "secondary";
      remove.textContent = "Entfernen";
      remove.addEventListener("click", () => {
        notes.splice(i, 1);
        renderNotes();
        draw();
      });
      item.append(num, input, remove);
      if (i === focus) setTimeout(() => input.focus());
      return item;
    }),
  );
}

/**
 * Liefert das Bild für die Erkennung: auf den gewählten Bereich beschnitten, außerhalb weiß,
 * Anmerkungen als rote Nummern eingezeichnet, lange Kante höchstens 2400 px.
 */
function preparedImage(): { image: string; overview?: string; notes: { number: number; text: string }[] } {
  const src = work!;
  const area = lassoClosed ? lasso : [];
  const xs = area.length ? area.map((p) => p.x) : [0, 1];
  const ys = area.length ? area.map((p) => p.y) : [0, 1];
  const pad = area.length ? 0.01 : 0;
  const x0 = Math.max(0, Math.min(...xs) - pad) * src.width;
  const y0 = Math.max(0, Math.min(...ys) - pad) * src.height;
  const sw = Math.min(1, Math.max(...xs) + pad) * src.width - x0;
  const sh = Math.min(1, Math.max(...ys) + pad) * src.height - y0;
  const scale = Math.min(1, 2400 / Math.max(sw, sh));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(sw * scale);
  canvas.height = Math.round(sh * scale);
  const ctx = canvas.getContext("2d")!;
  const at = (p: P) => [(p.x * src.width - x0) * scale, (p.y * src.height - y0) * scale] as const;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  if (area.length) {
    ctx.beginPath();
    area.forEach((p, i) => (i ? ctx.lineTo(...at(p)) : ctx.moveTo(...at(p))));
    ctx.closePath();
    ctx.clip();
  }
  ctx.drawImage(src, x0, y0, sw, sh, 0, 0, canvas.width, canvas.height);
  ctx.restore();
  const used = notes
    .map((note, i) => ({ ...note, number: i + 1 }))
    .filter((note) => note.text.trim());
  const r = Math.max(canvas.width, canvas.height) / 65;
  for (const note of used) drawMarker(ctx, at(note.p)[0], at(note.p)[1], r, note.number);
  return {
    image: canvas.toDataURL("image/jpeg", 0.92),
    overview: area.length ? overviewImage(area) : undefined,
    notes: used.map((note) => ({ number: note.number, text: note.text.trim() })),
  };
}

/**
 * Der ganze Plan als Übersicht mit blau umrandetem Zielbereich. So bleiben Maßketten,
 * die außerhalb des Bereichs liegen, für die Erkennung als Referenz lesbar.
 */
function overviewImage(area: P[]): string {
  const src = work!;
  const scale = Math.min(1, 2400 / Math.max(src.width, src.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(src.width * scale);
  canvas.height = Math.round(src.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
  ctx.beginPath();
  area.forEach((p, i) =>
    i ? ctx.lineTo(p.x * canvas.width, p.y * canvas.height) : ctx.moveTo(p.x * canvas.width, p.y * canvas.height),
  );
  ctx.closePath();
  ctx.strokeStyle = "#1f6fd6";
  ctx.lineWidth = Math.max(3, canvas.width / 500);
  ctx.stroke();
  return canvas.toDataURL("image/jpeg", 0.88);
}

// ---------- Erzeugen ----------

const editor = new Editor(graphic, {
  hint: $("edithint"),
  tools: [...document.querySelectorAll<HTMLButtonElement>("button.rtool")],
  add: $<HTMLSelectElement>("add"),
  rotate: $<HTMLButtonElement>("e-rotate"),
  hinge: $<HTMLButtonElement>("e-hinge"),
  swing: $<HTMLButtonElement>("e-swing"),
  entrance: $<HTMLButtonElement>("e-entrance"),
  remove: $<HTMLButtonElement>("e-remove"),
  undo: $<HTMLButtonElement>("e-undo"),
  traceImage: $<HTMLImageElement>("trace"),
  traceOpacity: $<HTMLInputElement>("trace-opacity"),
  traceControls: $("tracecontrols"),
  traceReset: $<HTMLButtonElement>("trace-reset"),
  traceFix: $<HTMLButtonElement>("trace-fix"),
  tracePins: $("tracepins"),
  wallOptions: $("walloptions"),
  wallThickness: $<HTMLInputElement>("wall-thickness"),
  wallPresets: [...document.querySelectorAll<HTMLButtonElement>("#wall-presets button")],
  wallStraight: $<HTMLInputElement>("wall-straight"),
  wallTip: $("walltip"),
  zoomReset: $<HTMLButtonElement>("zoom-reset"),
  doorOptions: $("dooroptions"),
  doorW: $<HTMLInputElement>("d-w"),
  furnOptions: $("furnoptions"),
  furnW: $<HTMLInputElement>("f-w"),
  furnH: $<HTMLInputElement>("f-h"),
  furnRot: $<HTMLInputElement>("f-rot"),
  snap: $<HTMLInputElement>("snap"),
  stairOptions: $("stairoptions"),
  stairType: $<HTMLSelectElement>("stair-type"),
  groupOptions: $("groupoptions"),
  groupCount: $("group-count"),
  groupMake: $<HTMLButtonElement>("group-make"),
  groupBreak: $<HTMLButtonElement>("group-break"),
  dimensions: $<HTMLInputElement>("dimensions"),
  flueOptions: $("flueoptions"),
  stairDown: $<HTMLInputElement>("stair-down"),
  stairEntry: $<HTMLInputElement>("stair-entry"),
  stairEntryField: $("stair-entry-field"),
});
const costLine = $("cost");
for (const button of tabButtons) {
  button.addEventListener("click", () => {
    tab = button.dataset.view as typeof tab;
    updateView();
    if (tab === "home") void loadHistory();
  });
}

interface Cost {
  model: string;
  inputTokens: number;
  outputTokens: number;
  usd?: number;
}

/** Kennung der gespeicherten Erkennung, zu der das gezeigte Ergebnis gehört */
let savedId: string | undefined;
/** Zuletzt gespeicherter Stand als JSON, zum Vergleich für das automatische Speichern */
let storedPlan: string | undefined;
let saving = false;

function setSaveState(state: "none" | "saved" | "saving" | "error") {
  const save = $<HTMLButtonElement>("save");
  save.dataset.state = state;
  save.textContent = state === "saved" ? "Gespeichert" : state === "saving" ? "Speichert …" : state === "error" ? "Erneut speichern" : "Stand speichern";
}

/** Speichert den Bearbeitungsstand, wenn er sich seit dem letzten Speichern geändert hat. */
async function saveNow(manual = false): Promise<boolean> {
  if (!savedId || saving) return false;
  const plan = editor.currentPlan();
  const json = JSON.stringify(plan);
  if (!plan || (json === storedPlan && !manual)) return true;
  const id = savedId;
  saving = true;
  setSaveState("saving");
  try {
    await readJson(await fetch(`/api/history/${id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: json === undefined ? "{}" : `{"plan":${json}}`, keepalive: json.length < 60000 }));
    if (savedId === id) {
      storedPlan = json;
      setSaveState(JSON.stringify(editor.currentPlan()) === json ? "saved" : "none");
    }
    return true;
  } catch (error) {
    if (savedId === id) setSaveState("error");
    if (manual) setStatus(error instanceof Error ? error.message : "Speichern fehlgeschlagen.", true);
    return false;
  } finally {
    saving = false;
  }
}

// Automatisch speichern: kurz nach jeder Änderung, nicht mitten in einem Zug mit der Maus
let pointerDown = false;
window.addEventListener("pointerdown", () => (pointerDown = true), true);
window.addEventListener("pointerup", () => (pointerDown = false), true);
window.addEventListener("pointercancel", () => (pointerDown = false), true);
setInterval(() => {
  if (!savedId || saving || pointerDown) return;
  const changed = JSON.stringify(editor.currentPlan()) !== storedPlan;
  if (changed) void saveNow();
}, 1500);
// Beim Verlassen oder Verdecken der Seite sofort sichern
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") void saveNow();
});
window.addEventListener("pagehide", () => void saveNow());

function show(plan: FloorPlan, cost?: Cost, image?: string, saved?: string) {
  savedId = saved;
  $("savebar").hidden = !saved;
  const save = $<HTMLButtonElement>("save");
  save.disabled = !saved;
  save.title = saved ? "Dein Stand wird automatisch gespeichert. Ein Klick speichert sofort (Strg+S)." : "Nur für gespeicherte Erkennungen: Das Beispiel lässt sich nicht speichern.";
  editor.setPlan(plan);
  editor.setTrace(image, plan);
  // Stand, der auf dem Server liegt: Basis für das automatische Speichern
  storedPlan = saved ? JSON.stringify(editor.currentPlan()) : undefined;
  setSaveState(saved ? "saved" : "none");
  showFloors();
  history.replaceState(null, "", saved ? `#plan=${saved}` : location.pathname + location.search);
  costLine.hidden = !cost;
  if (cost) {
    const tokens = `${cost.inputTokens.toLocaleString("de-DE")} Eingabe- und ${cost.outputTokens.toLocaleString("de-DE")} Ausgabe-Token, ${cost.model}`;
    costLine.textContent =
      cost.usd === undefined
        ? `API-Verbrauch dieser Generierung: ${tokens}. Für dieses Modell ist kein Preis hinterlegt.`
        : `API-Kosten dieser Generierung: ${cost.usd.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} US-Dollar (${tokens}).`;
  }
  hasResult = true;
  tab = "result";
  updateView();
  window.scrollTo({ top: 0 });
}

/** Liest eine Antwort des Servers und macht aus Fehlern eine verständliche Meldung. */
async function readJson(response: Response) {
  const body = await response.json().catch(() => undefined);
  if (response.ok && body) return body;
  if (response.status === 401) {
    location.assign("/login");
    throw new Error("Die Anmeldung ist abgelaufen.");
  }
  if (body?.error) throw new Error(body.error);
  if (response.status === 413) throw new Error("Das Bild ist zu groß für den Server.");
  if ([502, 503, 504, 520, 521, 522, 523, 524].includes(response.status)) {
    throw new Error(
      `Der Server ist gerade nicht erreichbar (HTTP ${response.status}), vermutlich startet er neu. Bitte in einer Minute noch einmal versuchen.`,
    );
  }
  throw new Error(`Unerwartete Antwort des Servers (HTTP ${response.status}).`);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

goButton.addEventListener("click", async () => {
  if (!work) return;
  goButton.disabled = true;
  const started = Date.now();
  const progress = () =>
    setStatus(
      `Der Plan wird analysiert, das dauert meist ein bis drei Minuten. Bisher ${Math.round((Date.now() - started) / 1000)} s.`,
    );
  progress();
  const timer = setInterval(progress, 1000);
  try {
    const prepared = preparedImage();
    const { id } = await readJson(
      await fetch("/api/analyze", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...prepared, title: titleInput.value }),
      }),
    );
    let misses = 0;
    for (;;) {
      await wait(3000);
      let job;
      try {
        const response = await fetch(`/api/analyze/${id}`);
        if (response.status === 404) job = await readJson(response);
        else if (!response.ok) throw new TypeError(`HTTP ${response.status}`);
        else job = await response.json();
        misses = 0;
      } catch (error) {
        // Kurze Aussetzer der Verbindung überbrücken, echte Fehlermeldungen durchreichen
        if (!(error instanceof TypeError) || ++misses > 10) throw error;
        continue;
      }
      if (job.status === "done") {
        show(FloorPlan.parse(job.plan), job.cost, prepared.image, job.saved);
          void loadHistory();
        break;
      }
      if (job.status === "error") throw new Error(job.error ?? "Die Analyse ist fehlgeschlagen.");
      if (Date.now() - started > 15 * 60_000) throw new Error("Die Analyse hat nach 15 Minuten kein Ergebnis geliefert.");
    }
    setStatus("");
  } catch (error) {
    setStatus(
      error instanceof TypeError
        ? "Keine Verbindung zum Server. Bitte Internetverbindung prüfen und noch einmal versuchen."
        : error instanceof Error
          ? error.message
          : "Die Analyse ist fehlgeschlagen.",
      true,
    );
  } finally {
    clearInterval(timer);
    goButton.disabled = false;
  }
});

$("example").addEventListener("click", async () => {
  try {
    const response = await fetch("/api/example");
    show(FloorPlan.parse(await response.json()));
  } catch {
    setStatus("Das Beispiel konnte nicht geladen werden.", true);
  }
});

// ---------- Gespeicherte Erkennungen ----------

interface HistoryEntry {
  id: string;
  time: string;
  title: string;
  rooms: string[];
  edited: boolean;
  team?: string;
  teamName?: string;
  by?: string;
  /** Objekt, zu dem die Erkennung gehört */
  project?: string;
}

/** Zuletzt geladene Liste, für die Geschosse eines Objekts */
let historyEntries: HistoryEntry[] = [];

async function loadHistory() {
  try {
    const data: { entries: HistoryEntry[]; teams: { id: string; name: string }[]; admin: boolean } = await readJson(await fetch("/api/history"));
    const change = async (id: string, method: string, body?: unknown) => {
      try {
        await readJson(
          await fetch(`/api/history/${id}`, {
            method,
            headers: body ? { "content-type": "application/json" } : undefined,
            body: body ? JSON.stringify(body) : undefined,
          }),
        );
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "Das hat nicht geklappt.", true);
      }
      void loadHistory();
    };
    const list = $("history-list");
    list.replaceChildren();
    historyEntries = data.entries;
    showFloors();
    // Geschosse eines Objekts stehen zusammen, an der Stelle des jüngsten Eintrags
    const projects = [...new Set(data.entries.map((e) => e.project).filter((p): p is string => Boolean(p)))];
    const names = document.createElement("datalist");
    names.id = "project-names";
    for (const p of projects) names.append(new Option(p));
    list.append(names);
    const ordered: HistoryEntry[] = [];
    for (const entry of data.entries) {
      if (ordered.includes(entry)) continue;
      ordered.push(...(entry.project ? data.entries.filter((e) => e.project === entry.project).sort((a, b) => a.time.localeCompare(b.time)) : [entry]));
    }
    let heading: string | undefined;
    for (const entry of ordered) {
      if (entry.project !== heading) {
        heading = entry.project;
        if (heading) {
          const head = document.createElement("li");
          head.className = "project-head";
          head.textContent = heading;
          list.append(head);
        }
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "open";
      const when = document.createElement("span");
      when.className = "when";
      when.textContent = new Date(entry.time).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" });
      const what = document.createElement("span");
      what.className = "what";
      what.textContent = [entry.title, entry.rooms.join(", ")].filter(Boolean).join(" · ");
      button.append(when, what);
      const badge = (text: string, cls = "") => {
        const el = document.createElement("span");
        el.className = `badge ${cls}`;
        el.textContent = text;
        button.append(el);
      };
      if (entry.by) badge(entry.by, "plain");
      if (entry.edited) badge("bearbeitet");
      button.addEventListener("click", () => void openSaved(entry.id));
      const item = document.createElement("li");
      item.append(button);

      // Umbenennen: Das Namensfeld erscheint an Ort und Stelle
      const rename = document.createElement("button");
      rename.type = "button";
      rename.className = "secondary act rename";
      rename.textContent = "Umbenennen";
      rename.addEventListener("click", () => {
        const input = document.createElement("input");
        input.type = "text";
        input.value = entry.title;
        input.className = "rename-input";
        const done = (save: boolean) => {
          if (save && input.value.trim() !== entry.title) void change(entry.id, "PATCH", { name: input.value });
          else void loadHistory();
        };
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") done(true);
          if (e.key === "Escape") done(false);
        });
        input.addEventListener("blur", () => done(true));
        button.replaceWith(input);
        input.focus();
        input.select();
      });
      item.append(rename);
      if (entry.project) item.classList.add("in-project");

      // Objekt: Geschosse eines Hauses bekommen denselben Namen und lassen sich dann im Plan umschalten
      const project = document.createElement("button");
      project.type = "button";
      project.className = "secondary act";
      project.textContent = "Objekt";
      project.title = "Einem Objekt zuordnen: Mehrere Geschosse eines Hauses bekommen denselben Objektnamen und lassen sich dann über dem Plan umschalten.";
      project.addEventListener("click", () => {
        const input = document.createElement("input");
        input.type = "text";
        input.value = entry.project ?? "";
        input.placeholder = "Name des Objekts, leer löst die Zuordnung";
        input.className = "rename-input";
        input.setAttribute("list", "project-names");
        const done = (save: boolean) => {
          if (save && input.value.trim() !== (entry.project ?? "")) void change(entry.id, "PATCH", { project: input.value });
          else void loadHistory();
        };
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") done(true);
          if (e.key === "Escape") done(false);
        });
        input.addEventListener("blur", () => done(true));
        button.replaceWith(input);
        input.focus();
      });
      item.append(project);

      if (data.admin && data.teams.length > 1) {
        const team = document.createElement("select");
        team.className = "act team";
        team.title = "In ein anderes Team verschieben";
        for (const t of data.teams) team.append(new Option(t.name, t.id));
        team.value = entry.team ?? "";
        team.addEventListener("change", () => void change(entry.id, "PATCH", { team: team.value }));
        item.append(team);
      }

      // Löschen verlangt einen zweiten Klick, weil es sich nicht rückgängig machen lässt
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "secondary act remove";
      remove.textContent = "Löschen";
      let armed = 0;
      remove.addEventListener("click", () => {
        if (armed) {
          clearTimeout(armed);
          void change(entry.id, "DELETE");
          return;
        }
        remove.textContent = "Wirklich löschen?";
        remove.classList.add("danger");
        armed = window.setTimeout(() => {
          armed = 0;
          remove.textContent = "Löschen";
          remove.classList.remove("danger");
        }, 4000);
      });
      item.append(remove);
      list.append(item);
    }
    $("history").hidden = !data.entries.length;
  } catch {
    $("history").hidden = true;
  }
}

/** Die Geschosse des Objekts, zu dem die offene Erkennung gehört, in der Reihenfolge ihrer Entstehung */
function floorsOfOpen(): HistoryEntry[] {
  const project = historyEntries.find((e) => e.id === savedId)?.project;
  return project ? historyEntries.filter((e) => e.project === project).sort((a, b) => a.time.localeCompare(b.time)) : [];
}

/** Leiste über dem Plan zum Umschalten zwischen den Geschossen eines Objekts */
function showFloors() {
  const bar = $("floors");
  const floors = floorsOfOpen();
  bar.hidden = floors.length < 2;
  bar.replaceChildren();
  if (bar.hidden) return;
  const label = document.createElement("span");
  label.className = "floors-label";
  label.textContent = floors[0].project ?? "";
  bar.append(label);
  for (const floor of floors) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = floor.id === savedId ? "active" : "secondary";
    button.textContent = floor.title;
    button.addEventListener("click", async () => {
      if (floor.id === savedId) return;
      await saveNow();
      await openSaved(floor.id);
    });
    bar.append(button);
  }
}

/** Öffnet eine gespeicherte Erkennung samt Originalbild, ohne neue Analyse. */
async function openSaved(id: string) {
  try {
    setStatus("Gespeicherte Erkennung wird geladen.");
    const saved = await readJson(await fetch(`/api/history/${id}`));
    if (saved.image) {
      const blob = await (await fetch(saved.image)).blob();
      await loadFile(new File([blob], "plan", { type: blob.type }));
    }
    setStatus("");
    show(FloorPlan.parse(saved.plan), undefined, saved.image, id);
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Die gespeicherte Erkennung konnte nicht geladen werden.", true);
  }
}

$("save").addEventListener("click", async () => {
  if (await saveNow(true)) void loadHistory();
});

$("straighten").addEventListener("click", () => {
  let moved = 0;
  editor.change((plan) => (moved = straighten(plan)));
  setStatus(moved ? `Geradegezogen: ${moved} Koordinaten angepasst.` : "Der Plan ist bereits gerade.");
});

$("revert").addEventListener("click", async () => {
  if (!savedId) return;
  try {
    await readJson(await fetch(`/api/history/${savedId}/edit`, { method: "DELETE" }));
    await openSaved(savedId);
    void loadHistory();
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Wiederherstellen fehlgeschlagen.", true);
  }
});

void loadHistory();
// Nach dem Neuladen die zuletzt geöffnete Erkennung wieder öffnen
{
  const reopen = /^#plan=([\w-]+)$/.exec(location.hash)?.[1];
  if (reopen) void openSaved(reopen);
}

// ---------- Herunterladen ----------

function download(blob: Blob, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// Herunterladen: kleines Menü in der Menüzeile
$("dl").addEventListener("click", (event) => {
  event.stopPropagation();
  $("dl-menu").hidden = !$("dl-menu").hidden;
});
document.addEventListener("click", () => ($("dl-menu").hidden = true));

$("svg").addEventListener("click", () => {
  download(new Blob([editor.exportSvg()], { type: "image/svg+xml" }), `${fileName()}.svg`);
});

/** Rastert die Grafik im Format A4 quer in der gewünschten Breite */
async function rasterize(width: number): Promise<HTMLCanvasElement> {
  const image = new Image();
  const url = URL.createObjectURL(new Blob([editor.exportSvg()], { type: "image/svg+xml" }));
  image.src = url;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.round(width / Math.SQRT2);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  URL.revokeObjectURL(url);
  return canvas;
}

const fileName = () => (editor.currentPlan()?.title.trim().replace(/[^\p{L}\p{N} _-]+/gu, "").replace(/\s+/g, "-") || "exposeplan").slice(0, 60);

$("png").addEventListener("click", async () => {
  (await rasterize(2480)).toBlob((blob) => blob && download(blob, `${fileName()}.png`), "image/png");
});

$("exchange").addEventListener("click", () => {
  const plan = editor.currentPlan();
  if (plan) download(new Blob([JSON.stringify(toExchange(plan), null, 2)], { type: "application/json" }), `${fileName()}.planwandler.json`);
});

$("pdf").addEventListener("click", async () => {
  try {
    // 400 dpi auf A4 quer
    const canvas = await rasterize(4677);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.95));
    if (!blob) throw new Error("leer");
    download(imagePdf(new Uint8Array(await blob.arrayBuffer()), canvas.width, canvas.height, editor.currentPlan()?.title ?? "Grundriss"), `${fileName()}.pdf`);
  } catch {
    setStatus("Das PDF konnte nicht erzeugt werden.", true);
  }
});

initBanner(editor);
initLibrary(editor);
initMap(editor);
initArea(editor, () => floorsOfOpen().map((f) => ({ id: f.id, title: f.title, current: f.id === savedId })));
$("clear-swings").addEventListener("click", () => {
  let count = 0;
  editor.change((plan) => (count = clearDoorSwings(plan)));
  const toast = $("toast");
  toast.textContent = count ? `${count} Möbel aus Türbereichen gerückt oder gekürzt.` : "Kein Möbel steht im Schwenkbereich einer Tür.";
  toast.hidden = false;
  window.setTimeout(() => (toast.hidden = true), 4500);
});

// Hilfetexte erscheinen nur beim Überfahren eines (i)
const tip = $("tip");
function showTip(target: HTMLElement) {
  const text = target.id === "tool-info" ? $("edithint").textContent : target.dataset.tip;
  if (!text) return;
  tip.textContent = text;
  tip.hidden = false;
  const box = target.getBoundingClientRect();
  const width = tip.offsetWidth;
  const height = tip.offsetHeight;
  tip.style.left = `${Math.max(8, Math.min(window.innerWidth - width - 8, box.right + 8))}px`;
  tip.style.top = `${Math.max(8, Math.min(window.innerHeight - height - 8, box.top - 4))}px`;
}
for (const type of ["mouseover", "focusin"] as const) {
  document.addEventListener(type, (event) => {
    const target = (event.target as HTMLElement).closest?.<HTMLElement>(".info");
    if (target) showTip(target);
  });
}
for (const type of ["mouseout", "focusout"] as const) {
  document.addEventListener(type, (event) => {
    if ((event.target as HTMLElement).closest?.(".info")) tip.hidden = true;
  });
}
void initAccount();

// Statusleiste: mittig ©, rechts die Version
{
  const SEIT = 2026;
  const jahr = new Date().getFullYear();
  $("status-copy").textContent = `© ${jahr > SEIT ? `${SEIT}–${jahr}` : SEIT} himmelreich-solutions.de`;
  fetch("/api/status")
    .then((r) => r.json())
    .then((s) => ($("status-version").textContent = `Version ${s.version}`))
    .catch(() => {});
}

// Nach einer Aktualisierung der App lassen sich Module einer noch offenen Seite nicht mehr nachladen
window.addEventListener("vite:preloadError", () => {
  const toast = $("toast");
  void saveNow();
  toast.textContent = "Die App wurde aktualisiert. Dein Stand wird automatisch gespeichert, bitte die Seite neu laden.";
  toast.hidden = false;
  setStatus("Die App wurde aktualisiert. Dein Stand wird automatisch gespeichert, bitte die Seite neu laden.", true);
});
