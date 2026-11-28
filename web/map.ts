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

  document.getElementById("map-open")!.addEventListener("click", async () => {
    const plan = editor.currentPlan();
    const address = (document.getElementById("p-address") as HTMLInputElement).value.trim();
    if (!plan) return;
    if (!address) {
      (document.getElementById("p-address") as HTMLInputElement).focus();
      return;
    }
    let { lat, lon } = plan.site?.address === address ? plan.site : ({} as { lat?: number; lon?: number });
    if (lat === undefined || lon === undefined) {
      const response = await fetch(`/api/geocode?q=${encodeURIComponent(address)}`);
      const found = await response.json().catch(() => ({}));
      if (!response.ok) {
        alertLine(found.error || "Die Adresssuche ist gerade nicht erreichbar.");
        return;
      }
      ({ lat, lon } = found);
    }
    const north = plan.compass?.north;
    state = { lat: lat!, lon: lon!, rotation: plan.site?.address === address && plan.site.rotation !== undefined ? plan.site.rotation : north !== undefined ? (360 - north) % 360 : 0 };
    status.textContent = "";
    dialog.showModal();
    await open(address);
  });

  const alertLine = (text: string) => {
    const toast = document.getElementById("toast")!;
    toast.textContent = text;
    toast.hidden = false;
    window.setTimeout(() => (toast.hidden = true), 4500);
  };

  async function open(address: string) {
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
    const map = L.map(stage, { zoomAnimation: false, zoomSnap: 0.5 }).setView([state!.lat, state!.lon], 21);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 22,
      maxNativeZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>-Mitwirkende',
    }).addTo(map);
    L.marker([state!.lat, state!.lon], { title: address, interactive: false, opacity: 0.6, icon: L.divIcon({ className: "mappin", iconSize: [12, 12] }) }).addTo(map);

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
    const address = (document.getElementById("p-address") as HTMLInputElement).value.trim();
    if (s) {
      editor.change((plan) => {
        plan.site = { address, lat: s.lat, lon: s.lon, rotation: s.rotation };
        plan.compass = { north: (360 - s.rotation) % 360, show: plan.compass?.show ?? true };
      });
    }
    dialog.close();
  });
}
