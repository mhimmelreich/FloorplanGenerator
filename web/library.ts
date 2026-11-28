import type { FurnitureType } from "../shared/schema.ts";
import { drawFurniture } from "../shared/furniture.ts";
import { CATALOG, type Editor } from "./editor.ts";

const GROUPS: [string, FurnitureType[]][] = [
  ["Wohnen", ["sofa", "sofa_corner", "armchair", "coffee_table", "tv_unit", "tv", "shelf", "desk", "rug", "floor_lamp", "plant"]],
  ["Essen", ["dining_table", "chair"]],
  ["Schlafen", ["bed_double", "bed_single", "bed_water", "nightstand", "wardrobe"]],
  ["Küche", ["kitchen_counter", "stove", "sink", "fridge", "washing_machine"]],
  ["Bad", ["bathtub", "shower", "toilet", "washbasin"]],
  ["Balkon", ["balcony_table", "balcony_chair", "flower_box"]],
  ["Garten", ["tree", "bush", "hedge", "plant", "flower_box"]],
  ["Treppen und Baukörper", ["stairs_straight", "stairs_winder_left", "stairs_winder_right", "shaft"]],
];

const thumb = (type: FurnitureType) => {
  const [, w, h] = CATALOG[type];
  const pad = Math.max(w, h) * 0.08 + 4;
  const body = drawFurniture({ type, x: 0, y: 0, w, h, rotation: 0, entry: 0, down: false });
  return `<svg viewBox="${-w / 2 - pad} ${-h / 2 - pad} ${w + pad * 2} ${h + pad * 2}" aria-hidden="true">${body}</svg>`;
};

/** Möbelbibliothek: einblendbare Palette, aus der sich Möbel in den Plan ziehen lassen */
export function initLibrary(editor: Editor) {
  const panel = document.getElementById("library")!;
  const toggle = document.getElementById("library-toggle")!;
  const graphic = document.getElementById("graphic")!;
  const list = panel.querySelector<HTMLElement>(".library-list")!;
  let built = false;

  const build = () => {
    built = true;
    {
      // Türen und Fenster gehören in eine Wand und werden deshalb immer dorthin gezogen
      const head = document.createElement("h4");
      head.textContent = "Türen und Fenster";
      const grid = document.createElement("div");
      grid.className = "library-grid";
      const art = {
        window: '<svg viewBox="0 0 60 40" aria-hidden="true"><rect x="0" y="14" width="60" height="12" fill="#a59c9b"/><rect x="10" y="14" width="40" height="12" fill="#fff" stroke="#8fb9c4"/><line x1="10" y1="20" x2="50" y2="20" stroke="#8fb9c4" stroke-width="2"/></svg>',
        door: '<svg viewBox="0 0 60 40" aria-hidden="true"><rect x="0" y="28" width="60" height="9" fill="#a59c9b"/><rect x="14" y="28" width="30" height="9" fill="#fff"/><path d="M14 28V0M14 0A30 30 0 0 1 44 28" fill="none" stroke="#6d6a66" stroke-width="1.5" stroke-dasharray="3 3"/></svg>',
      };
      for (const [kind, name] of [["window", "Fenster"], ["door", "Tür"]] as const) {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "library-item";
        item.dataset.opening = kind;
        item.innerHTML = `${art[kind]}<span>${name}</span>`;
        grid.append(item);
      }
      list.append(head, grid);
    }
    for (const [title, types] of GROUPS) {
      const head = document.createElement("h4");
      head.textContent = title;
      const grid = document.createElement("div");
      grid.className = "library-grid";
      for (const type of types) {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "library-item";
        item.dataset.type = type;
        item.innerHTML = `${thumb(type)}<span></span>`;
        item.querySelector("span")!.textContent = CATALOG[type][0];
        grid.append(item);
      }
      list.append(head, grid);
    }
  };
  const edit = document.getElementById("pane-edit")!;
  const tabs = [...document.querySelectorAll<HTMLButtonElement>(".paneltabs button")];
  const search = document.getElementById("library-search") as HTMLInputElement;
  const show = (on: boolean) => {
    if (on && !built) build();
    panel.hidden = !on;
    edit.hidden = on;
    toggle.classList.toggle("on", on);
    for (const tab of tabs) tab.classList.toggle("active", (tab.dataset.pane === "library") === on);
  };
  toggle.addEventListener("click", () => show(!!panel.hidden));
  for (const tab of tabs) tab.addEventListener("click", () => show(tab.dataset.pane === "library"));
  // Suche: zeigt nur Möbel, deren Name passt, leere Gruppen verschwinden
  search.addEventListener("input", () => {
    const q = search.value.trim().toLowerCase();
    for (const grid of list.querySelectorAll<HTMLElement>(".library-grid")) {
      let any = false;
      for (const item of grid.querySelectorAll<HTMLElement>(".library-item")) {
        item.hidden = !!q && !(item.textContent ?? "").toLowerCase().includes(q);
        any ||= !item.hidden;
      }
      grid.hidden = !any;
      (grid.previousElementSibling as HTMLElement).hidden = !any;
    }
  });

  // Ziehen mit der Maus oder dem Finger: Ein Abbild folgt dem Zeiger, Loslassen über dem Plan legt das Möbel ab
  let drag: { type: FurnitureType; opening?: "door" | "window"; art: string; x: number; y: number; ghost?: HTMLElement } | undefined;
  list.addEventListener("pointerdown", (event) => {
    const item = (event.target as Element).closest<HTMLElement>(".library-item");
    if (!item || event.button !== 0) return;
    event.preventDefault();
    const opening = item.dataset.opening as "door" | "window" | undefined;
    drag = { type: item.dataset.type as FurnitureType, opening, art: opening ? item.querySelector("svg")!.outerHTML : thumb(item.dataset.type as FurnitureType), x: event.clientX, y: event.clientY };
  });
  window.addEventListener("pointermove", (event) => {
    if (!drag) return;
    if (!drag.ghost) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
      drag.ghost = document.createElement("div");
      drag.ghost.className = "library-ghost";
      drag.ghost.innerHTML = drag.art;
      document.body.append(drag.ghost);
    }
    drag.ghost.style.left = `${event.clientX}px`;
    drag.ghost.style.top = `${event.clientY}px`;
  });
  const end = (event: PointerEvent) => {
    if (!drag) return;
    const { type, ghost, opening } = drag;
    drag = undefined;
    ghost?.remove();
    if (opening) {
      if (ghost) editor.addOpening(opening, event);
      else editor.say("Bitte auf die gewünschte Wand ziehen.");
      return;
    }
    if (!ghost) {
      // Einfacher Klick: mitten in den passenden Raum
      editor.addFurniture(type);
      return;
    }
    const box = graphic.getBoundingClientRect();
    const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    if (inside && !panel.contains(document.elementFromPoint(event.clientX, event.clientY) as Node | null)) editor.addFurniture(type, event);
  };
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", () => {
    drag?.ghost?.remove();
    drag = undefined;
  });
}
