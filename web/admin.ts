// Verwaltung für Administratoren: Verbrauch, Benutzer, Teams und Rollen.

type Sum = { plans: number; usd: number };
type Totals = { month: Sum; all: Sum };
type Role = { id: string; name: string; admin: boolean; monthlyPlans: number | null };
type Team = { id: string; name: string; monthlyPlans: number | null; used: number };
type User = { id: string; name: string; role: string; team: string; active: boolean; used: number; ownPassword: boolean };
type Data = {
  users: User[];
  teams: Team[];
  roles: Role[];
  usage: { total: Totals; teams: ({ id: string; name: string } & Totals)[]; users: ({ id: string; name: string } & Totals)[] };
};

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

const usd = (value: number) => value.toLocaleString("de-DE", { style: "currency", currency: "USD" });

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  Object.assign(el, props);
  el.append(...children);
  return el;
}

function table(head: string[], rows: (Node | string)[][]) {
  return h(
    "table",
    { className: "admin-table" },
    h("thead", {}, h("tr", {}, ...head.map((t) => h("th", {}, t)))),
    h("tbody", {}, ...rows.map((cells) => h("tr", {}, ...cells.map((c) => h("td", {}, c))))),
  );
}

const limitInput = (value: number | null) => h("input", { type: "number", min: "0", placeholder: "unbegrenzt", value: value === null ? "" : String(value), className: "narrow2" });
const select = (options: { id: string; name: string }[], value: string) => {
  const el = h("select", {}, ...options.map((o) => h("option", { value: o.id }, o.name)));
  el.value = value;
  return el;
};

export function openAdmin() {
  const dialog = document.querySelector<HTMLDialogElement>("#admin")!;
  const body = dialog.querySelector<HTMLElement>("#admin-body")!;
  const status = dialog.querySelector<HTMLElement>("#admin-status")!;
  const tabs = [...dialog.querySelectorAll<HTMLButtonElement>("[data-admin]")];
  let tab = "usage";

  const run = async (action: () => Promise<unknown>, done = "Gespeichert.") => {
    status.textContent = "";
    status.classList.remove("error");
    try {
      await action();
      await draw();
      status.textContent = done;
    } catch (error) {
      status.textContent = (error as Error).message;
      status.classList.add("error");
    }
  };
  const button = (label: string, action: () => void, secondary = true) => {
    const el = h("button", { type: "button", className: secondary ? "secondary" : "" }, label);
    el.addEventListener("click", action);
    return el;
  };

  const draw = async () => {
    const data: Data = await call("/api/admin/data");
    for (const t of tabs) t.classList.toggle("active", t.dataset.admin === tab);
    const usageRows = (list: ({ name: string } & Totals)[]) =>
      list
        .sort((a, b) => b.all.usd - a.all.usd)
        .map((u) => [u.name, String(u.month.plans), usd(u.month.usd), String(u.all.plans), usd(u.all.usd)]);
    const head = ["", "Pläne diesen Monat", "Kosten diesen Monat", "Pläne gesamt", "Kosten gesamt"];
    if (tab === "usage") {
      const t = data.usage.total;
      body.replaceChildren(
        h("h4", {}, "Gesamt"),
        table(head, [["Alle", String(t.month.plans), usd(t.month.usd), String(t.all.plans), usd(t.all.usd)]]),
        h("h4", {}, "Je Team"),
        data.usage.teams.length ? table(head, usageRows(data.usage.teams)) : h("p", { className: "hint" }, "Noch kein Verbrauch."),
        h("h4", {}, "Je Benutzer"),
        data.usage.users.length ? table(head, usageRows(data.usage.users)) : h("p", { className: "hint" }, "Noch kein Verbrauch."),
        h("p", { className: "hint" }, "Gezählt wird ab der Einführung der Benutzerkonten. Kosten sind die API-Kosten der Analysen in US-Dollar."),
      );
    } else if (tab === "users") {
      const row = (u?: User) => {
        const name = h("input", { type: "text", value: u?.name ?? "", placeholder: "Benutzername" });
        const password = h("input", { type: "password", placeholder: u ? "unverändert" : "Passwort", autocomplete: "new-password" });
        const role = select(data.roles, u?.role ?? data.roles.find((r) => !r.admin)?.id ?? data.roles[0].id);
        const team = select(data.teams, u?.team ?? data.teams[0].id);
        const active = h("input", { type: "checkbox", checked: u?.active ?? true });
        const limit = data.roles.find((r) => r.id === u?.role)?.monthlyPlans;
        const save = button(u ? "Speichern" : "Anlegen", () =>
          run(() => call("/api/admin/users", "PUT", { id: u?.id, name: name.value, password: password.value, role: role.value, team: team.value, active: active.checked })),
        );
        const remove = u ? button("Löschen", () => run(() => call(`/api/admin/users/${u.id}`, "DELETE"), "Gelöscht.")) : "";
        return [name, password, role, team, active, u ? `${u.used} von ${limit ?? "∞"}` : "", h("span", { className: "admin-actions" }, save, remove)];
      };
      body.replaceChildren(
        table(["Benutzername", "Neues Passwort", "Rolle", "Team", "Aktiv", "Pläne diesen Monat", ""], [...data.users.map(row), row()]),
        h("p", { className: "hint" }, "Die letzte Zeile legt einen neuen Benutzer an. Jeder Benutzer kann sein Passwort im Konto-Menü selbst ändern und dort Passkeys einrichten."),
      );
    } else if (tab === "teams") {
      const row = (t?: Team) => {
        const name = h("input", { type: "text", value: t?.name ?? "", placeholder: "Neues Team" });
        const limit = limitInput(t?.monthlyPlans ?? null);
        const save = button(t ? "Speichern" : "Anlegen", () => run(() => call("/api/admin/teams", "PUT", { id: t?.id, name: name.value, monthlyPlans: limit.value })));
        const remove = t ? button("Löschen", () => run(() => call(`/api/admin/teams/${t.id}`, "DELETE"), "Gelöscht.")) : "";
        return [name, limit, t ? String(t.used) : "", h("span", { className: "admin-actions" }, save, remove)];
      };
      body.replaceChildren(
        table(["Team", "Pläne je Monat für das ganze Team", "Diesen Monat verbraucht", ""], [...data.teams.map(row), row()]),
        h("p", { className: "hint" }, "Ein leeres Feld heißt unbegrenzt. Das Team-Kontingent gilt zusätzlich zum Kontingent der Rolle."),
      );
    } else {
      const row = (r?: Role) => {
        const name = h("input", { type: "text", value: r?.name ?? "", placeholder: "Neue Rolle" });
        const limit = limitInput(r?.monthlyPlans ?? null);
        const admin = h("input", { type: "checkbox", checked: r?.admin ?? false });
        const save = button(r ? "Speichern" : "Anlegen", () => run(() => call("/api/admin/roles", "PUT", { id: r?.id, name: name.value, monthlyPlans: limit.value, admin: admin.checked })));
        const remove = r ? button("Löschen", () => run(() => call(`/api/admin/roles/${r.id}`, "DELETE"), "Gelöscht.")) : "";
        return [name, limit, admin, h("span", { className: "admin-actions" }, save, remove)];
      };
      body.replaceChildren(
        table(["Rolle", "Pläne je Monat und Benutzer", "Darf verwalten", ""], [...data.roles.map(row), row()]),
        h("p", { className: "hint" }, "Die Rolle legt fest, wie viele Pläne ein Benutzer im Monat beauftragen darf. Ein leeres Feld heißt unbegrenzt, 0 heißt keine."),
      );
    }
  };

  for (const t of tabs) {
    t.onclick = () => {
      tab = t.dataset.admin!;
      status.textContent = "";
      void draw();
    };
  }
  dialog.querySelector<HTMLButtonElement>("#admin-close")!.onclick = () => dialog.close();
  status.textContent = "";
  void draw().then(() => dialog.showModal());
}
