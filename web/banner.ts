import type { Banner } from "../shared/schema.ts";
import type { Editor } from "./editor.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const RATIO = 297 / 210;

/** Banner mit Maklerlogo: Vorlagen, Schriftbibliothek und die Felder im Seitenbereich */
export function initBanner(editor: Editor) {
  const select = $<HTMLSelectElement>("banner-select");
  const drop = $("banner-drop");
  const edit = $("banner-edit");
  const name = $<HTMLInputElement>("banner-name");
  const size = $<HTMLInputElement>("banner-size");
  const color = $<HTMLInputElement>("banner-color");
  const width = $<HTMLInputElement>("banner-width");
  const logo = $<HTMLInputElement>("banner-logo");
  const rows = $("banner-texts");
  const status = $("banner-status");
  let templates: { id: string; banner: Banner }[] = [];
  let fonts: string[] = [];
  const fontData: Record<string, string> = {};
  const current = () => editor.currentPlan()?.banner;
  const say = (text: string) => (status.textContent = text);

  async function loadFonts() {
    const list: { id: string }[] = await (await fetch("/api/fonts")).json();
    fonts = list.map((f) => f.id);
    await Promise.all(
      fonts
        .filter((id) => !fontData[id])
        .map(async (id) => {
          const blob = await (await fetch(`/api/fonts/${id}`)).blob();
          const face = new FontFace(`fpf-${id}`, await blob.arrayBuffer());
          document.fonts.add(await face.load());
          fontData[id] = await new Promise<string>((done) => {
            const reader = new FileReader();
            reader.onload = () => done(String(reader.result).replace(/^data:[^;,]*/, "data:font/ttf"));
            reader.readAsDataURL(blob);
          });
        }),
    );
    editor.setFonts({ ...fontData });
    built = "";
    sync();
  }

  async function loadTemplates() {
    templates = await (await fetch("/api/banners")).json();
    select.replaceChildren(new Option("Kein Banner", ""), ...templates.map((t) => new Option(t.banner.name, t.id)));
    sync();
  }

  /** Breite eines Textes in Anteilen der Bannerhöhe */
  function measure(text: string, font: string, textSize: number) {
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.font = `100px 'fpf-${font}', sans-serif`;
    return (ctx.measureText(text).width / 100) * textSize;
  }

  select.addEventListener("change", () => {
    const template = templates.find((t) => t.id === select.value)?.banner;
    editor.editBanner((plan) => {
      if (!template) delete plan.banner;
      else plan.banner = { ...structuredClone(template), ...(plan.banner ? { x: plan.banner.x, y: plan.banner.y } : {}) };
    });
  });

  // Ablegen: SVG wird ein neuer Banner, Schriftdateien wandern in die Bibliothek
  const readAs = (file: File, how: "text" | "url") =>
    new Promise<string>((done) => {
      const reader = new FileReader();
      reader.onload = () => done(String(reader.result));
      if (how === "text") reader.readAsText(file);
      else reader.readAsDataURL(file);
    });

  async function take(files: File[]) {
    let added = 0;
    for (const file of files) {
      if (/\.(ttf|otf|woff2?)$/i.test(file.name)) {
        const res = await fetch("/api/fonts", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: file.name, data: await readAs(file, "url") }),
        });
        if (res.ok) added++;
      } else if (/\.svg$/i.test(file.name) || file.type === "image/svg+xml") {
        const doc = new DOMParser().parseFromString(await readAs(file, "text"), "image/svg+xml");
        const root = doc.documentElement;
        if (root.nodeName !== "svg") {
          say("Die Datei ist kein lesbares SVG.");
          continue;
        }
        for (const bad of root.querySelectorAll("script, foreignObject, style")) bad.remove();
        for (const el of root.querySelectorAll("*")) {
          for (const attr of [...el.attributes]) if (/^on/i.test(attr.name) || /javascript:/i.test(attr.value)) el.removeAttribute(attr.name);
        }
        const vb = (root.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
        const viewBox =
          vb.length === 4 && vb.every(Number.isFinite)
            ? vb
            : [0, 0, parseFloat(root.getAttribute("width") ?? "100") || 100, parseFloat(root.getAttribute("height") ?? "100") || 100];
        const old = current();
        const s = old?.size ?? 0.06;
        editor.editBanner((plan) => {
          plan.banner = {
            name: file.name.replace(/\.svg$/i, ""),
            color: old?.color ?? "#ee0000",
            viewBox,
            svg: root.innerHTML,
            x: old?.x ?? 0.022,
            y: old?.y ?? 1 - (0.022 + s) * RATIO,
            size: s,
            texts: old?.texts ?? [],
          };
        });
        say("Neuer Banner angelegt. Mit „Banner speichern“ wird er zur Vorlage.");
      }
    }
    if (added) {
      await loadFonts();
      say(`${added} Schrift${added > 1 ? "en" : ""} in die Bibliothek aufgenommen.`);
    }
  }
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
    void take([...((event as DragEvent).dataTransfer?.files ?? [])]);
  });
  const picker = document.createElement("input");
  picker.type = "file";
  picker.multiple = true;
  picker.accept = ".svg,.ttf,.otf,.woff,.woff2";
  picker.addEventListener("change", () => {
    void take([...(picker.files ?? [])]);
    picker.value = "";
  });
  drop.addEventListener("click", () => picker.click());

  name.addEventListener("change", () => editor.editBanner((plan) => (plan.banner!.name = name.value.trim())));
  size.addEventListener("change", () => {
    const value = Math.max(1, Math.min(40, Number(size.value) || 6)) / 100;
    editor.editBanner((plan) => (plan.banner!.size = value));
  });
  color.addEventListener("change", () => editor.editBanner((plan) => (plan.banner!.color = color.value)));
  width.addEventListener("change", () => {
    const value = Math.max(100, Math.min(600, Number(width.value) || 100)) / 100;
    editor.editBanner((plan) => (plan.banner!.width = value));
  });
  logo.addEventListener("change", () => {
    const value = Math.max(5, Math.min(100, Number(logo.value) || 68)) / 100;
    editor.editBanner((plan) => (plan.banner!.logo = { x: 0.5, y: 0.5, ...plan.banner!.logo, size: value }));
  });

  $("banner-addtext").addEventListener("click", () => {
    const b = current();
    if (!b) return;
    const last = b.texts[b.texts.length - 1];
    const font = last?.font ?? fonts[0] ?? "";
    editor.editBanner((plan) => {
      plan.banner!.texts.push(
        last
          ? // Wie gewünscht: darunter, um die halbe Breite der Zeile darüber nach rechts versetzt
            { text: "Text", x: last.x + measure(last.text, last.font, last.size) / 2, y: last.y + last.size * 0.95, size: last.size * 0.75, color: last.color, font }
          : { text: "Text", x: 1.25, y: 0.5, size: 0.45, color: "#333333", font },
      );
    });
    editor.selectBannerText(current()!.texts.length - 1);
  });

  $("banner-save").addEventListener("click", async () => {
    const b = current();
    if (!b) return;
    const res = await fetch("/api/banners", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ banner: b }),
    });
    if (!res.ok) {
      say((await res.json().catch(() => ({}))).error ?? "Speichern fehlgeschlagen.");
      return;
    }
    await loadTemplates();
    say(`Banner „${b.name}“ als Vorlage gespeichert.`);
  });

  $("banner-delete").addEventListener("click", async () => {
    const template = templates.find((t) => t.banner.name === current()?.name);
    if (!template) {
      say("Dieser Banner ist noch keine gespeicherte Vorlage.");
      return;
    }
    await fetch(`/api/banners/${template.id}`, { method: "DELETE" });
    await loadTemplates();
    say("Vorlage gelöscht. Der Banner auf diesem Plan bleibt.");
  });

  let built = "";
  function sync() {
    const b = current();
    edit.hidden = !b;
    const match = b && templates.find((t) => t.banner.name === b.name);
    if (document.activeElement !== select) select.value = match?.id ?? "";
    if (!b) return;
    const active = document.activeElement;
    if (active !== name) name.value = b.name;
    if (active !== size) size.value = String(Math.round(b.size * 1000) / 10);
    if (active !== color) color.value = b.color;
    if (active !== width) width.value = String(Math.round((b.width ?? 1) * 100));
    if (active !== logo) logo.value = String(Math.round((b.logo?.size ?? 0.68) * 100));
    // Zeilen nur neu aufbauen, wenn sich ihre Anzahl oder die Schriftliste ändert
    const key = `${b.texts.length}|${fonts.join(",")}`;
    if (key !== built) {
      built = key;
      rows.replaceChildren(
        ...b.texts.map((_, i) => {
          const row = document.createElement("div");
          row.className = "btext";
          const text = Object.assign(document.createElement("input"), { type: "text", title: "Text" });
          const textSize = Object.assign(document.createElement("input"), { type: "number", min: "5", max: "300", step: "1", title: "Größe in % der Bannerhöhe" });
          const textColor = Object.assign(document.createElement("input"), { type: "color", title: "Farbe" });
          const del = Object.assign(document.createElement("button"), { type: "button", className: "secondary", textContent: "×", title: "Zeile entfernen" });
          const font = document.createElement("select");
          font.title = "Schrift";
          text.dataset.k = "text";
          textSize.dataset.k = "size";
          textColor.dataset.k = "color";
          font.dataset.k = "font";
          text.addEventListener("input", () => editor.editBanner((plan) => (plan.banner!.texts[i].text = text.value), false));
          textSize.addEventListener("change", () => editor.editBanner((plan) => (plan.banner!.texts[i].size = (Number(textSize.value) || 40) / 100), false));
          textColor.addEventListener("change", () => editor.editBanner((plan) => (plan.banner!.texts[i].color = textColor.value), false));
          font.addEventListener("change", () => editor.editBanner((plan) => (plan.banner!.texts[i].font = font.value), false));
          del.addEventListener("click", () => editor.editBanner((plan) => plan.banner!.texts.splice(i, 1)));
          row.addEventListener("focusin", () => editor.selectBannerText(i));
          row.append(text, textSize, textColor, del, font);
          return row;
        }),
      );
    }
    const sel = editor.selection;
    b.texts.forEach((t, i) => {
      const row = rows.children[i] as HTMLElement | undefined;
      if (!row) return;
      row.classList.toggle("active", sel?.kind === "bannertext" && sel.index === i);
      const field = (k: string) => row.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-k="${k}"]`)!;
      const fontSelect = field("font") as HTMLSelectElement;
      const options = [...new Set([...fonts, t.font])].filter(Boolean);
      if (fontSelect.options.length !== options.length + 1) {
        fontSelect.replaceChildren(new Option("Standardschrift", ""), ...options.map((id) => new Option(fonts.includes(id) ? id : `${id} (fehlt)`, id)));
      }
      if (active !== field("text")) field("text").value = t.text;
      if (active !== field("size")) field("size").value = String(Math.round(t.size * 100));
      if (active !== field("color")) field("color").value = /^#[0-9a-f]{6}$/i.test(t.color) ? t.color : "#333333";
      if (active !== fontSelect) fontSelect.value = t.font;
    });
  }

  editor.onRender = sync;
  void loadTemplates();
  void loadFonts();
}
