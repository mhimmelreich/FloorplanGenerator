import * as pdfjs from "pdfjs-dist";
import pdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { FloorPlan } from "../shared/schema.ts";
import { renderSvg } from "../shared/render.ts";

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorker;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const upload = $("upload");
const drop = $("drop");
const fileInput = $<HTMLInputElement>("file");
const source = $("source");
const stage = $("stage");
const preview = $<HTMLImageElement>("preview");
const cropBox = $("crop");
const titleInput = $<HTMLInputElement>("title");
const goButton = $<HTMLButtonElement>("go");
const status = $("status");
const result = $("result");
const graphic = $("graphic");

/** Hochgeladener Plan in voller Auflösung */
let page: HTMLCanvasElement | undefined;
/** Ausschnitt in Anteilen der Bildgröße (0 bis 1) */
let crop: { x: number; y: number; w: number; h: number } | undefined;
let svg = "";

function setStatus(text: string, error = false) {
  status.hidden = !text;
  status.textContent = text;
  status.classList.toggle("error", error);
}

// ---------- Datei laden ----------

async function loadFile(file: File) {
  setStatus("");
  result.hidden = true;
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
    crop = undefined;
    cropBox.hidden = true;
    preview.src = canvas.toDataURL("image/jpeg", 0.85);
    upload.hidden = true;
    source.hidden = false;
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
  source.hidden = true;
  result.hidden = true;
  upload.hidden = false;
  setStatus("");
});

// ---------- Ausschnitt wählen ----------

let dragStart: { x: number; y: number } | undefined;

function relative(event: PointerEvent) {
  const box = stage.getBoundingClientRect();
  return {
    x: Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)),
    y: Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)),
  };
}

function showCrop() {
  cropBox.hidden = !crop;
  if (!crop) return;
  cropBox.style.left = `${crop.x * 100}%`;
  cropBox.style.top = `${crop.y * 100}%`;
  cropBox.style.width = `${crop.w * 100}%`;
  cropBox.style.height = `${crop.h * 100}%`;
}

stage.addEventListener("pointerdown", (event) => {
  dragStart = relative(event);
  stage.setPointerCapture(event.pointerId);
  crop = undefined;
  showCrop();
});
stage.addEventListener("pointermove", (event) => {
  if (!dragStart) return;
  const p = relative(event);
  crop = {
    x: Math.min(p.x, dragStart.x),
    y: Math.min(p.y, dragStart.y),
    w: Math.abs(p.x - dragStart.x),
    h: Math.abs(p.y - dragStart.y),
  };
  showCrop();
});
stage.addEventListener("pointerup", () => {
  dragStart = undefined;
  // Ein bloßer Klick hebt die Auswahl auf.
  if (crop && (crop.w < 0.03 || crop.h < 0.03)) crop = undefined;
  showCrop();
});

/** Liefert den gewählten Ausschnitt als JPEG, lange Kante höchstens 2400 px. */
function croppedImage(): string {
  const src = page!;
  const area = crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const sx = area.x * src.width;
  const sy = area.y * src.height;
  const sw = area.w * src.width;
  const sh = area.h * src.height;
  const scale = Math.min(1, 2400 / Math.max(sw, sh));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(sw * scale);
  canvas.height = Math.round(sh * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.92);
}

// ---------- Erzeugen ----------

function show(plan: FloorPlan) {
  svg = renderSvg(plan);
  graphic.innerHTML = svg;
  result.hidden = false;
  result.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

goButton.addEventListener("click", async () => {
  if (!page) return;
  goButton.disabled = true;
  result.hidden = true;
  setStatus("Der Plan wird analysiert. Das dauert etwa ein bis zwei Minuten.");
  try {
    const response = await fetch("/api/analyze", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ image: croppedImage(), title: titleInput.value }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? "Die Analyse ist fehlgeschlagen.");
    show(FloorPlan.parse(body.plan));
    setStatus("");
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Die Analyse ist fehlgeschlagen.", true);
  } finally {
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

// ---------- Herunterladen ----------

function download(blob: Blob, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

$("svg").addEventListener("click", () => {
  download(new Blob([svg], { type: "image/svg+xml" }), "exposeplan.svg");
});

$("png").addEventListener("click", async () => {
  const image = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  image.src = url;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = 2480;
  canvas.height = 1754;
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  URL.revokeObjectURL(url);
  canvas.toBlob((blob) => blob && download(blob, "exposeplan.png"), "image/png");
});
