// Konto-Menü oben rechts: Passkeys einrichten und entfernen, abmelden.
// Es erscheint nur, wenn der Server eine Anmeldung verlangt.

const bytes = (text: string) =>
  Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const text = (buffer: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function call(url: string, method = "GET", body?: unknown) {
  const response = await fetch(url, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Unerwartete Antwort des Servers (HTTP ${response.status}).`);
  return data;
}

/** Schlägt einen Namen für den neuen Passkey vor, damit mehrere Geräte unterscheidbar bleiben */
function deviceName() {
  const ua = navigator.userAgent;
  const system = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "Gerät";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return [system, browser].filter(Boolean).join(", ");
}

export async function initAccount() {
  const box = document.querySelector<HTMLElement>("#account")!;
  const state = await call("/api/auth/state").catch(() => ({ enabled: false }));
  if (!state.enabled) return;
  box.hidden = false;
  const toggle = box.querySelector<HTMLButtonElement>("#account-toggle")!;
  const menu = box.querySelector<HTMLElement>("#account-menu")!;
  const list = box.querySelector<HTMLElement>("#passkey-list")!;
  const add = box.querySelector<HTMLButtonElement>("#passkey-add")!;
  const status = box.querySelector<HTMLElement>("#account-status")!;
  add.hidden = !window.PublicKeyCredential;

  const showUser = (user: { name: string; role: string; team: string; admin: boolean; quota: { used: number; limit: number | null } }) => {
    box.querySelector("#account-who")!.textContent = `${user.name} · ${user.role}, Team ${user.team}`;
    box.querySelector("#account-quota")!.textContent =
      user.quota.limit === null ? `${user.quota.used} Pläne in diesem Monat, kein Limit.` : `${user.quota.used} von ${user.quota.limit} Plänen in diesem Monat verbraucht.`;
    box.querySelector<HTMLElement>("#admin-open")!.hidden = !user.admin;
  };
  if (state.user) showUser(state.user);
  box.querySelector<HTMLElement>("#admin-open")!.addEventListener("click", async () => {
    menu.hidden = true;
    (await import("./admin.ts")).openAdmin();
  });
  const form = box.querySelector<HTMLFormElement>("#password-form")!;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const current = box.querySelector<HTMLInputElement>("#pw-current")!;
    const next = box.querySelector<HTMLInputElement>("#pw-next")!;
    status.classList.remove("error");
    try {
      await call("/api/auth/password", "POST", { current: current.value, next: next.value });
      form.reset();
      status.textContent = "Passwort geändert.";
    } catch (error) {
      status.textContent = (error as Error).message;
      status.classList.add("error");
    }
  });

  const refresh = async () => {
    const keys: { id: string; name: string; created: string }[] = await call("/api/auth/passkeys");
    list.replaceChildren(
      ...keys.map((k) => {
        const row = document.createElement("div");
        row.className = "passkey";
        const label = document.createElement("span");
        label.textContent = `${k.name} (${new Date(k.created).toLocaleDateString("de-DE")})`;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "link";
        remove.textContent = "Entfernen";
        remove.addEventListener("click", async () => {
          await call(`/api/auth/passkeys/${encodeURIComponent(k.id)}`, "DELETE");
          await refresh();
        });
        row.append(label, remove);
        return row;
      }),
    );
    list.hidden = !keys.length;
  };

  toggle.addEventListener("click", () => {
    menu.hidden = !menu.hidden;
    status.textContent = "";
    if (!menu.hidden) {
      void refresh();
      void call("/api/auth/state").then((now) => now.user && showUser(now.user));
    }
  });
  document.addEventListener("pointerdown", (event) => {
    if (!box.contains(event.target as Node)) menu.hidden = true;
  });

  add.addEventListener("click", async () => {
    status.textContent = "";
    try {
      const o = await call("/api/auth/passkey/register/options", "POST", {});
      const credential = (await navigator.credentials.create({
        publicKey: {
          ...o,
          challenge: bytes(o.challenge),
          user: { ...o.user, id: bytes(o.user.id) },
          excludeCredentials: (o.excludeCredentials ?? []).map((c: { id: string }) => ({ ...c, id: bytes(c.id) })),
        },
      })) as PublicKeyCredential | null;
      if (!credential) return;
      const r = credential.response as AuthenticatorAttestationResponse;
      await call("/api/auth/passkey/register/verify", "POST", {
        name: deviceName(),
        response: {
          id: credential.id,
          rawId: text(credential.rawId),
          type: credential.type,
          clientExtensionResults: {},
          response: {
            clientDataJSON: text(r.clientDataJSON),
            attestationObject: text(r.attestationObject),
            transports: r.getTransports?.() ?? [],
          },
        },
      });
      status.textContent = "Passkey eingerichtet.";
      await refresh();
    } catch (error) {
      const name = (error as Error).name;
      if (name === "InvalidStateError") status.textContent = "Auf diesem Gerät ist bereits ein Passkey eingerichtet.";
      else if (name !== "NotAllowedError" && name !== "AbortError") status.textContent = (error as Error).message;
    }
  });

  box.querySelector<HTMLButtonElement>("#logout")!.addEventListener("click", async () => {
    await call("/api/auth/logout", "POST", {});
    location.replace("/login");
  });
}
