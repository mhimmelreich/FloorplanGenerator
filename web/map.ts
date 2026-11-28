import type { Editor } from "./editor.ts";

/** Plan an seiner Adresse auf eine OpenStreetMap-Karte legen und ausrichten, um die Nordrichtung zu bestimmen */
export function initMap(editor: Editor) {
  const dialog = document.getElementById("mapdialog") as HTMLDialogElement;
  const status = document.getElementById("map-status")!;
  const rot = document.getElementById("map-rot") as HTMLInputElement;
  const rotNum = document.getElementById("map-rotnum") as HTMLInputElement;
  const stage = document.getElementById("map")!;
  let state: { lat: number; lon: number; rotation: number } | undefined;
  let update = () => {};
  let dispose = () => {};

  const field = document.getElementById("p-address") as HTMLInputElement;
  const search = document.getElementById("map-address") as HTMLInputElement;
  let recenter = (_zoom: number) => {};
  let located = false;

  /** Sucht die Adresse und setzt den Plan dorthin */
  const find = async () => {
    const address = search.value.trim();
    if (!address || !state) {
      search.focus();
      return;
    }
    status.textContent = "Suche …";
    const response = await fetch(`/api/geocode?q=${encodeURIComponent(address)}`).catch(() => undefined);
    const found = (await response?.json().catch(() => ({}))) ?? {};
    if (!response?.ok || found.lat === undefined) {
      status.textContent = found.error || "Die Adresssuche ist gerade nicht erreichbar.";
      return;
    }
    state.lat = found.lat;
    state.lon = found.lon;
    located = true;
    field.value = address;
    status.textContent = "Plan auf das Gebäude ziehen und drehen, dann übernehmen.";
    recenter(21);
  };
  document.getElementById("map-search")!.addEventListener("click", () => void find());
  search.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    void find();
  });

  document.getElementById("map-open")!.addEventListener("click", async () => {
    const plan = editor.currentPlan();
    if (!plan) return;
    const address = field.value.trim();
    search.value = address;
    const known = !!address && plan.site?.address === address && plan.site.lat !== undefined && plan.site.lon !== undefined;
    const north = plan.compass?.north;
    // Ohne bekannte Lage startet die Karte über dem Hochtaunuskreis, bis eine Adresse gefunden ist
    state = {
      lat: known ? plan.site!.lat! : 50.2267,
      lon: known ? plan.site!.lon! : 8.6182,
      rotation: known && plan.site!.rotation !== undefined ? plan.site!.rotation : north !== undefined ? (360 - north) % 360 : 0,
    };
    located = known;
    status.textContent = address ? "" : "Adresse eingeben und suchen.";
    dialog.showModal();
    try {
      await open(address, known ? 21 : 12);
    } catch {
      // Nach einer Aktualisierung der App kennt eine noch offene Seite das Kartenmodul nicht mehr
      status.textContent = "Die Karte konnte nicht geladen werden. Die App wurde inzwischen aktualisiert: Bitte den Stand speichern und die Seite neu laden.";
      return;
    }
    if (address && !known) await find();
    else if (!address) search.focus();
  });

  const alertLine = (text: string) => {
    const toast = document.getElementById("toast")!;
    toast.textContent = text;
    toast.hidden = false;
    window.setTimeout(() => (toast.hidden = true), 4500);
  };

  async function open(address: string, zoom: number) {
    const L = (await import("leaflet")).default;
    await import("leaflet/dist/leaflet.css");
    const plan = editor.currentPlan()!;
    const pts = plan.rooms.flatMap((r) => r.polygon);
    const minX = Math.min(...pts.map((p) => p.x));
    const maxX = Math.max(...pts.map((p) => p.x));
    const minY = Math.min(...pts.map((p) => p.y));
    const maxY = Math.max(...pts.map((p) => p.y));
    const w = maxX - minX;
    const h = maxY - minY;
    dispose();
    const map = L.map(stage, { zoomAnimation: false, zoomSnap: 0.5 }).setView([state!.lat, state!.lon], zoom);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 22,
      maxNativeZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>-Mitwirkende',
    }).addTo(map);
    const pin = L.marker([state!.lat, state!.lon], { title: address, interactive: false, opacity: 0.6, icon: L.divIcon({ className: "mappin", iconSize: [12, 12] }) }).addTo(map);
    recenter = (z) => {
      pin.setLatLng([state!.lat, state!.lon]);
      map.setView([state!.lat, state!.lon], z);
      update();
    };

    // Umriss des Plans als Bild über der Karte, maßstäblich
    const overlay = document.createElement("div");
    overlay.className = "mapplan";
    const pad = 30;
    overlay.innerHTML =
      `<svg viewBox="${minX - pad} ${minY - pad} ${w + pad * 2} ${h + pad * 2}">` +
      plan.rooms.map((r) => `<path d="M${r.polygon.map((p) => `${p.x} ${p.y}`).join("L")}Z"/>`).join("") +
      `<path class="up" d="M${minX + w / 2} ${minY - pad}l${-pad} ${pad * 1.6}h${pad * 2}z"/></svg>`;
    stage.append(overlay);
    update = () => {
      const s = state!;
      overlay.hidden = !located;
      const metersPerPixel = (156543.03392 * Math.cos((s.lat * Math.PI) / 180)) / 2 ** map.getZoom();
      const at = map.latLngToContainerPoint([s.lat, s.lon]);
      const width = (w + pad * 2) / 100 / metersPerPixel;
      const height = (h + pad * 2) / 100 / metersPerPixel;
      overlay.style.width = `${width}px`;
      overlay.style.height = `${height}px`;
      overlay.style.transform = `translate(${at.x - width / 2}px, ${at.y - height / 2}px) rotate(${s.rotation}deg)`;
      rot.value = rotNum.value = String(Math.round(s.rotation));
    };
    map.on("move zoom resize", update);
    let grab: { x: number; y: number } | undefined;
    overlay.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      overlay.setPointerCapture(event.pointerId);
      const at = map.latLngToContainerPoint([state!.lat, state!.lon]);
      grab = { x: event.clientX - at.x, y: event.clientY - at.y };
    });
    overlay.addEventListener("pointermove", (event) => {
      if (!grab) return;
      const ll = map.containerPointToLatLng([event.clientX - grab.x, event.clientY - grab.y]);
      state!.lat = ll.lat;
      state!.lon = ll.lng;
      update();
    });
    overlay.addEventListener("pointerup", () => (grab = undefined));
    dispose = () => {
      map.remove();
      overlay.remove();
      recenter = () => {};
      dispose = () => {};
    };
    // Der Dialog hat seine Größe erst nach dem Öffnen
    window.setTimeout(() => {
      map.invalidateSize();
      update();
    }, 50);
  }

  const turn = (value: string) => {
    if (!state) return;
    state.rotation = (((Math.round(Number(value)) || 0) % 360) + 360) % 360;
    update();
  };
  rot.addEventListener("input", () => turn(rot.value));
  rotNum.addEventListener("change", () => turn(rotNum.value));
  document.getElementById("map-cancel")!.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dispose());
  document.getElementById("map-apply")!.addEventListener("click", () => {
    const s = state;
    const address = field.value.trim();
    if (s && located) {
      editor.change((plan) => {
        plan.site = { address, lat: s.lat, lon: s.lon, rotation: s.rotation };
        plan.compass = { north: (360 - s.rotation) % 360, show: true };
      });
    }
    dialog.close();
  });
}
