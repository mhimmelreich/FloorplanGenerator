import { defaultShare, livingAreas } from "../shared/area.ts";
import type { Editor } from "./editor.ts";

const de = (v: number) => v.toFixed(2).replace(".", ",");

/** Wohnflächenaufstellung: Tabelle je Raum mit Abzügen, Summe, Kopieren und CSV */
export function initArea(editor: Editor) {
  const dialog = document.getElementById("areadialog") as HTMLDialogElement;
  const table = document.getElementById("area-table") as HTMLTableElement;
  const status = document.getElementById("area-status")!;
  const head = ["Raum", "Grundfläche m²", "Schächte m²", "1 bis 2 m hoch m²", "unter 1 m hoch m²", "Anrechnung %", "Wohnfläche m²"];

  const lines = (): string[][] => {
    const plan = editor.currentPlan();
    if (!plan) return [];
    const { rows, total } = livingAreas(plan);
    return [head, ...rows.map((r) => [r.name, de(r.floor), de(r.bodies), de(r.half), de(r.none), String(r.share), de(r.living)]), ["Summe", "", "", "", "", "", de(total)]];
  };

  const build = () => {
    const plan = editor.currentPlan();
    if (!plan) return;
    const { rows, total } = livingAreas(plan);
    const input = (id: string, field: string, value: number, max: number, step: string) =>
      `<input type="number" min="0" max="${max}" step="${step}" data-room="${id}" data-field="${field}" value="${value}" />`;
    table.innerHTML =
      `<thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>` +
      rows
        .map(
          (r) =>
            `<tr><td></td><td>${de(r.floor)}</td><td>${r.bodies ? de(r.bodies) : "–"}</td><td>${input(r.id, "half", r.half, 999, "0.1")}</td><td>${input(r.id, "none", r.none, 999, "0.1")}</td><td>${input(r.id, "share", r.share, 100, "5")}</td><td data-living="${r.id}">${de(r.living)}</td></tr>`,
        )
        .join("") +
      `</tbody><tfoot><tr><td>Summe</td><td colspan="5"></td><td id="area-total">${de(total)}</td></tr></tfoot>`;
    // Raumnamen als Text setzen, nie als HTML
    table.querySelectorAll("tbody tr").forEach((tr, i) => (tr.firstElementChild!.textContent = rows[i].name));
    status.textContent = "";
  };

  table.addEventListener("change", (event) => {
    const field = event.target as HTMLInputElement;
    const id = field.dataset.room;
    const key = field.dataset.field as "half" | "none" | "share" | undefined;
    if (!id || !key) return;
    const value = Number(field.value.replace(",", "."));
    editor.change((plan) => {
      const room = plan.rooms.find((r) => r.id === id);
      if (!room) return;
      if (!Number.isFinite(value) || field.value === "" || (key === "share" ? value === defaultShare(room.type) : value <= 0)) delete room[key];
      else room[key] = key === "share" ? Math.min(100, Math.max(0, value)) : value;
    });
    build();
  });

  document.getElementById("area-open")!.addEventListener("click", () => {
    if (!editor.currentPlan()) return;
    build();
    dialog.showModal();
  });
  document.getElementById("area-close")!.addEventListener("click", () => dialog.close());
  document.getElementById("area-copy")!.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(lines().map((l) => l.join("\t")).join("\n"));
      status.textContent = "Tabelle kopiert.";
    } catch {
      status.textContent = "Kopieren ist in diesem Browser nicht erlaubt, bitte CSV nutzen.";
    }
  });
  document.getElementById("area-csv")!.addEventListener("click", () => {
    const csv = lines().map((l) => l.map((c) => `"${c.replace(/"/g, '""')}"`).join(";")).join("\r\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
    link.download = "wohnflaeche.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });
}
