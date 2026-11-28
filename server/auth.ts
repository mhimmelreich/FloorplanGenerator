import type { Express, Request, Response } from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { loginPage } from "./login-page.ts";

// Zugangsschutz: Ist APP_PASSWORD gesetzt, verlangt die App eine Anmeldung. Angemeldet wird mit dem
// Passwort oder mit einem zuvor eingerichteten Passkey. Die Sitzung liegt in einem signierten Cookie,
// damit sie Neustarts des Servers übersteht.

const COOKIE = "fp_session";
const CHALLENGE = "fp_challenge";
const DAYS = 30;

type Passkey = {
  id: string;
  publicKey: string;
  counter: number;
  transports?: string[];
  name: string;
  created: string;
  /** Benutzer, dem der Passkey gehört */
  user?: string;
};

export type Role = { id: string; name: string; admin: boolean; /** Pläne je Monat, null = unbegrenzt */ monthlyPlans: number | null };
export type Team = { id: string; name: string; monthlyPlans: number | null };
export type User = { id: string; name: string; role: string; team: string; active: boolean; /** scrypt: salt:hash */ hash?: string };
type Accounts = { users: User[]; teams: Team[]; roles: Role[] };
type UsageLine = { time: string; id: string; user: string; userName: string; team: string; teamName: string; ok: boolean; usd?: number };

/** Was der Rest des Servers von der Anmeldung braucht */
export interface Auth {
  /** Der angemeldete Benutzer, falls die Anmeldung eingeschaltet ist */
  user(res: Response): User | undefined;
  /** Prüft das Monatskontingent. Liefert eine Fehlermeldung, wenn es ausgeschöpft ist. */
  begin(user: User | undefined, id: string): string | undefined;
  /** Schließt eine Analyse ab und hält ihre Kosten fest */
  finish(user: User | undefined, id: string, ok: boolean, usd?: number): void;
  isAdmin(user: User | undefined): boolean;
  teams(): { id: string; name: string }[];
  /** Team, dem Erkennungen aus der Zeit vor den Benutzerkonten gehören */
  legacyTeam(): string | undefined;
}

const hashPassword = (password: string) => {
  const salt = crypto.randomBytes(16);
  return `${salt.toString("base64url")}:${crypto.scryptSync(password, salt, 32).toString("base64url")}`;
};
const checkPassword = (password: string, stored: string) => {
  const [salt, hash] = stored.split(":");
  const given = crypto.scryptSync(password, Buffer.from(salt, "base64url"), 32);
  const good = Buffer.from(hash, "base64url");
  return given.length === good.length && crypto.timingSafeEqual(given, good);
};
const monthOf = (time: string | Date) => new Date(time).toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" }).slice(0, 7);

const b64 = (data: Uint8Array) => Buffer.from(data).toString("base64url");

function cookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0) out[part.slice(0, at).trim()] = decodeURIComponent(part.slice(at + 1).trim());
  }
  return out;
}

export function setupAuth(app: Express): Auth {
  const password = process.env.APP_PASSWORD;
  if (!password) {
    app.get("/api/auth/state", (_req, res) => res.json({ enabled: false }));
    return { user: () => undefined, begin: () => undefined, finish: () => {}, isAdmin: () => true, teams: () => [], legacyTeam: () => undefined };
  }
  app.set("trust proxy", true);

  const dir = process.env.FLOORPLAN_ASSETS_DIR ? path.join(process.env.FLOORPLAN_ASSETS_DIR, "auth") : undefined;
  if (dir) fs.mkdirSync(dir, { recursive: true });

  // Schlüssel für die Signatur der Sitzungen: einmal erzeugt und im Datenverzeichnis abgelegt
  let secret: Buffer;
  const secretFile = dir && path.join(dir, "secret");
  if (secretFile && fs.existsSync(secretFile)) secret = fs.readFileSync(secretFile);
  else {
    secret = crypto.randomBytes(32);
    if (secretFile) fs.writeFileSync(secretFile, secret, { mode: 0o600 });
  }
  // Ein geändertes Passwort macht alle Sitzungen ungültig
  const key = crypto.createHmac("sha256", secret).update(password).digest();
  const sign = (text: string) => crypto.createHmac("sha256", key).update(text).digest("base64url");

  const keyFile = dir && path.join(dir, "passkeys.json");
  const loadKeys = (): Passkey[] => {
    try {
      return keyFile ? JSON.parse(fs.readFileSync(keyFile, "utf8")) : memory;
    } catch {
      return [];
    }
  };
  let memory: Passkey[] = [];
  const saveKeys = (keys: Passkey[]) => {
    if (keyFile) fs.writeFileSync(keyFile, JSON.stringify(keys, null, 2), { mode: 0o600 });
    else memory = keys;
  };

  // Benutzer, Teams und Rollen. Beim ersten Start entsteht der Benutzer "admin" mit dem Passwort
  // aus APP_PASSWORD; es gilt, bis er sich selbst ein neues setzt.
  const accountFile = dir && path.join(dir, "accounts.json");
  let accounts: Accounts = { users: [], teams: [], roles: [] };
  try {
    if (accountFile) accounts = JSON.parse(fs.readFileSync(accountFile, "utf8"));
  } catch {
    // erster Start
  }
  const saveAccounts = () => {
    if (accountFile) fs.writeFileSync(accountFile, JSON.stringify(accounts, null, 2), { mode: 0o600 });
  };
  if (!accounts.roles.length) {
    accounts.roles = [
      { id: "admin", name: "Administrator", admin: true, monthlyPlans: null },
      { id: "user", name: "Benutzer", admin: false, monthlyPlans: 10 },
    ];
  }
  if (!accounts.teams.length) accounts.teams = [{ id: crypto.randomUUID(), name: "Standard", monthlyPlans: null }];
  if (!accounts.users.length) {
    accounts.users = [{ id: crypto.randomUUID(), name: "admin", role: "admin", team: accounts.teams[0].id, active: true }];
    saveAccounts();
  }
  const roleOf = (user: User) => accounts.roles.find((r) => r.id === user.role);
  const isAdmin = (user: User) => !!roleOf(user)?.admin;
  const firstAdmin = () => accounts.users.find((u) => u.active && isAdmin(u));
  const passwordFits = (user: User, given: string) => {
    if (user.hash) return checkPassword(given, user.hash);
    // Noch kein eigenes Passwort: Für den ersten Admin gilt APP_PASSWORD
    if (user.id !== firstAdmin()?.id) return false;
    const a = crypto.createHash("sha256").update(given).digest();
    const b = crypto.createHash("sha256").update(password).digest();
    return crypto.timingSafeEqual(a, b);
  };

  // Verbrauch: eine Zeile je abgeschlossener Analyse
  const usageFile = dir && path.join(dir, "usage.jsonl");
  let usage: UsageLine[] = [];
  try {
    if (usageFile) usage = fs.readFileSync(usageFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    // noch kein Verbrauch
  }
  const running = new Map<string, { user: string; team: string }>();
  const usedBy = (key: "user" | "team", id: string) => {
    const month = monthOf(new Date());
    return (
      usage.filter((u) => u.ok && u[key] === id && monthOf(u.time) === month).length +
      [...running.values()].filter((r) => r[key] === id).length
    );
  };
  const quota = (user: User) => ({
    used: usedBy("user", user.id),
    limit: roleOf(user)?.monthlyPlans ?? null,
    teamUsed: usedBy("team", user.team),
    teamLimit: accounts.teams.find((t) => t.id === user.team)?.monthlyPlans ?? null,
  });

  // Hinter dem Proxy kommt die Anfrage per HTTP an, öffentlich läuft die Seite aber nur über HTTPS
  const secure = (req: Request) => Boolean(process.env.PASSKEY_RP_ID) || req.protocol === "https";
  const setCookie = (req: Request, res: Response, name: string, value: string, seconds: number) => {
    res.append(
      "Set-Cookie",
      `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure(req) ? "; Secure" : ""}`,
    );
  };
  const startSession = (req: Request, res: Response, user: User) => {
    const body = `${user.id}.${Date.now() + DAYS * 86400_000}`;
    setCookie(req, res, COOKIE, `${body}.${sign(body)}`, DAYS * 86400);
  };
  const sessionUser = (req: Request): User | undefined => {
    const [id, expires, mac] = (cookies(req)[COOKIE] ?? "").split(".");
    if (!id || !expires || !mac || Number(expires) < Date.now()) return undefined;
    const good = Buffer.from(sign(`${id}.${expires}`));
    const given = Buffer.from(mac);
    if (good.length !== given.length || !crypto.timingSafeEqual(good, given)) return undefined;
    return accounts.users.find((u) => u.id === id && u.active);
  };
  const signedIn = (req: Request) => !!sessionUser(req);

  // Bremse gegen das Durchprobieren von Passwörtern: höchstens 8 Fehlversuche je Adresse in 10 Minuten
  const fails = new Map<string, number[]>();
  const blocked = (ip: string) => {
    const recent = (fails.get(ip) ?? []).filter((t) => t > Date.now() - 600_000);
    fails.set(ip, recent);
    return recent.length >= 8;
  };

  // Offene Anfragen an den Passkey, kurzlebig und an ein Cookie gebunden
  const challenges = new Map<string, { challenge: string; expires: number }>();
  const remember = (req: Request, res: Response, challenge: string) => {
    for (const [id, c] of challenges) if (c.expires < Date.now()) challenges.delete(id);
    const id = crypto.randomUUID();
    challenges.set(id, { challenge, expires: Date.now() + 300_000 });
    setCookie(req, res, CHALLENGE, id, 300);
  };
  const recall = (req: Request) => {
    const id = cookies(req)[CHALLENGE];
    const found = id ? challenges.get(id) : undefined;
    if (id) challenges.delete(id);
    return found && found.expires > Date.now() ? found.challenge : undefined;
  };

  const rpID = (req: Request) => process.env.PASSKEY_RP_ID || req.hostname;
  const origin = (req: Request) =>
    process.env.PASSKEY_RP_ID ? `https://${process.env.PASSKEY_RP_ID}` : `${req.protocol}://${req.get("host")}`;

  app.get("/login", (req, res) => {
    if (signedIn(req)) res.redirect("/");
    else res.type("html").set("Cache-Control", "no-store").send(loginPage);
  });

  app.get("/api/auth/state", (req, res) => {
    const user = sessionUser(req);
    res.json({
      enabled: true,
      signedIn: !!user,
      passkeys: loadKeys().length > 0,
      user: user && {
        name: user.name,
        role: roleOf(user)?.name ?? "",
        team: accounts.teams.find((t) => t.id === user.team)?.name ?? "",
        admin: isAdmin(user),
        quota: quota(user),
      },
    });
  });

  app.post("/api/auth/login", (req, res) => {
    const ip = String(req.headers["cf-connecting-ip"] ?? req.ip ?? "");
    if (blocked(ip)) {
      res.status(429).json({ error: "Zu viele Fehlversuche. Bitte in zehn Minuten noch einmal versuchen." });
      return;
    }
    const name = String(req.body?.name ?? "").trim().toLowerCase();
    const user = accounts.users.find((u) => u.active && u.name.toLowerCase() === name);
    if (!user || !passwordFits(user, String(req.body?.password ?? ""))) {
      fails.get(ip)!.push(Date.now());
      res.status(401).json({ error: "Benutzername oder Passwort stimmen nicht." });
      return;
    }
    startSession(req, res, user);
    res.json({ ok: true });
  });

  app.post("/api/auth/logout", (req, res) => {
    setCookie(req, res, COOKIE, "", 0);
    res.json({ ok: true });
  });

  // Anmeldung mit Passkey: Der Browser bietet die für diese Seite gespeicherten Passkeys an
  app.post("/api/auth/passkey/options", async (req, res) => {
    const options = await generateAuthenticationOptions({ rpID: rpID(req), userVerification: "preferred" });
    remember(req, res, options.challenge);
    res.json(options);
  });

  app.post("/api/auth/passkey/verify", async (req, res) => {
    const challenge = recall(req);
    const keys = loadKeys();
    const found = keys.find((k) => k.id === req.body?.id);
    // Passkeys aus der Zeit vor den Benutzerkonten gehören dem ersten Admin
    const owner = found && (found.user ? accounts.users.find((u) => u.id === found.user && u.active) : firstAdmin());
    if (!challenge || !found || !owner) {
      res.status(401).json({ error: "Dieser Passkey ist hier nicht eingerichtet." });
      return;
    }
    try {
      const result = await verifyAuthenticationResponse({
        response: req.body,
        expectedChallenge: challenge,
        expectedOrigin: origin(req),
        expectedRPID: rpID(req),
        requireUserVerification: false,
        credential: {
          id: found.id,
          publicKey: Buffer.from(found.publicKey, "base64url"),
          counter: found.counter,
          transports: found.transports as never,
        },
      });
      if (!result.verified) throw new Error("nicht bestätigt");
      found.counter = result.authenticationInfo.newCounter;
      saveKeys(keys);
      startSession(req, res, owner);
      res.json({ ok: true });
    } catch (error) {
      console.error("Passkey-Anmeldung abgelehnt:", error instanceof Error ? error.message : error);
      res.status(401).json({ error: "Die Anmeldung mit dem Passkey ist fehlgeschlagen." });
    }
  });

  // Ab hier nur noch angemeldet
  app.use((req, res, next) => {
    const user = sessionUser(req);
    res.locals.user = user;
    if (req.path === "/api/status" || req.path === "/logo.svg" || user) next();
    else if (req.path.startsWith("/api/")) res.status(401).json({ error: "Die Anmeldung ist abgelaufen. Bitte die Seite neu laden." });
    else if (req.method === "GET" && (req.path === "/" || req.path.endsWith(".html"))) res.redirect("/login");
    else res.status(401).send("Anmeldung erforderlich");
  });
  const me = (res: Response) => res.locals.user as User;
  const mine = (res: Response) => (k: Passkey) => (k.user ?? firstAdmin()?.id) === me(res).id;

  app.post("/api/auth/password", (req, res) => {
    const user = me(res);
    const next = String(req.body?.next ?? "");
    if (!passwordFits(user, String(req.body?.current ?? ""))) {
      res.status(400).json({ error: "Das bisherige Passwort stimmt nicht." });
      return;
    }
    if (next.length < 8) {
      res.status(400).json({ error: "Das neue Passwort braucht mindestens 8 Zeichen." });
      return;
    }
    user.hash = hashPassword(next);
    saveAccounts();
    res.json({ ok: true });
  });

  app.get("/api/auth/passkeys", (_req, res) => {
    res.json(loadKeys().filter(mine(res)).map(({ id, name, created }) => ({ id, name, created })));
  });

  app.post("/api/auth/passkey/register/options", async (req, res) => {
    const options = await generateRegistrationOptions({
      rpName: "FloorplanGenerator",
      rpID: rpID(req),
      userName: me(res).name,
      userDisplayName: me(res).name,
      userID: new TextEncoder().encode(me(res).id),
      attestationType: "none",
      excludeCredentials: loadKeys().filter(mine(res)).map((k) => ({ id: k.id, transports: k.transports as never })),
      authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
    });
    remember(req, res, options.challenge);
    res.json(options);
  });

  app.post("/api/auth/passkey/register/verify", async (req, res) => {
    const challenge = recall(req);
    try {
      if (!challenge) throw new Error("Anfrage abgelaufen");
      const result = await verifyRegistrationResponse({
        response: req.body?.response,
        expectedChallenge: challenge,
        expectedOrigin: origin(req),
        expectedRPID: rpID(req),
        requireUserVerification: false,
      });
      if (!result.verified || !result.registrationInfo) throw new Error("nicht bestätigt");
      const { credential } = result.registrationInfo;
      const name = String(req.body?.name ?? "").trim().slice(0, 60) || "Passkey";
      saveKeys([
        ...loadKeys(),
        {
          id: credential.id,
          publicKey: b64(credential.publicKey),
          counter: credential.counter,
          transports: credential.transports,
          name,
          created: new Date().toISOString(),
          user: me(res).id,
        },
      ]);
      res.json({ ok: true });
    } catch (error) {
      console.error("Passkey-Einrichtung abgelehnt:", error instanceof Error ? error.message : error);
      res.status(400).json({ error: "Der Passkey konnte nicht eingerichtet werden." });
    }
  });

  app.delete("/api/auth/passkeys/:id", (req, res) => {
    saveKeys(loadKeys().filter((k) => k.id !== req.params.id || !mine(res)(k)));
    res.json({ ok: true });
  });

  // ---------- Verwaltung, nur für Administratoren ----------

  app.use("/api/admin", (_req, res, next) => {
    if (isAdmin(me(res))) next();
    else res.status(403).json({ error: "Das dürfen nur Administratoren." });
  });

  const totals = (lines: UsageLine[]) => {
    const month = monthOf(new Date());
    const sum = (list: UsageLine[]) => ({ plans: list.filter((u) => u.ok).length, usd: list.reduce((t, u) => t + (u.usd ?? 0), 0) });
    return { month: sum(lines.filter((u) => monthOf(u.time) === month)), all: sum(lines) };
  };
  const grouped = (key: "user" | "team", label: "userName" | "teamName") => {
    const ids = [...new Set(usage.map((u) => u[key]))];
    return ids.map((id) => {
      const lines = usage.filter((u) => u[key] === id);
      const current = key === "user" ? accounts.users.find((u) => u.id === id)?.name : accounts.teams.find((t) => t.id === id)?.name;
      return { id, name: current ?? lines[lines.length - 1][label], ...totals(lines) };
    });
  };

  app.get("/api/admin/data", (_req, res) => {
    res.json({
      users: accounts.users.map(({ hash, ...u }) => ({ ...u, used: usedBy("user", u.id), ownPassword: !!hash })),
      teams: accounts.teams.map((t) => ({ ...t, used: usedBy("team", t.id) })),
      roles: accounts.roles,
      usage: { total: totals(usage), teams: grouped("team", "teamName"), users: grouped("user", "userName") },
    });
  });

  const limit = (value: unknown) => (value === null || value === "" || value === undefined ? null : Math.max(0, Math.round(Number(value)) || 0));
  const text = (value: unknown) => String(value ?? "").trim().slice(0, 60);
  const admins = (users = accounts.users) => users.filter((u) => u.active && accounts.roles.find((r) => r.id === u.role)?.admin);
  const fail = (res: Response, error: string) => void res.status(400).json({ error });

  app.put("/api/admin/users", (req, res) => {
    const body = req.body ?? {};
    const name = text(body.name);
    if (!/^[\w.@-]{2,60}$/.test(name)) return fail(res, "Der Benutzername braucht 2 bis 60 Zeichen: Buchstaben, Ziffern, Punkt, Bindestrich, Unterstrich oder @.");
    if (accounts.users.some((u) => u.id !== body.id && u.name.toLowerCase() === name.toLowerCase())) return fail(res, "Diesen Benutzernamen gibt es schon.");
    if (!accounts.roles.some((r) => r.id === body.role) || !accounts.teams.some((t) => t.id === body.team)) return fail(res, "Rolle oder Team fehlen.");
    const newPassword = String(body.password ?? "");
    if (newPassword && newPassword.length < 8) return fail(res, "Das Passwort braucht mindestens 8 Zeichen.");
    const existing = accounts.users.find((u) => u.id === body.id);
    if (!existing && !newPassword) return fail(res, "Ein neuer Benutzer braucht ein Passwort.");
    const before = admins().map((u) => u.id);
    const user: User = existing ?? { id: crypto.randomUUID(), name, role: body.role, team: body.team, active: true };
    const old = { ...user };
    Object.assign(user, { name, role: body.role, team: body.team, active: body.active !== false });
    if (newPassword) user.hash = hashPassword(newPassword);
    if (!existing) accounts.users.push(user);
    if (before.length && !admins().length) {
      Object.assign(user, old);
      return fail(res, "Es muss mindestens ein aktiver Administrator bleiben.");
    }
    saveAccounts();
    res.json({ ok: true });
  });

  app.delete("/api/admin/users/:id", (req, res) => {
    if (req.params.id === me(res).id) return fail(res, "Du kannst dich nicht selbst löschen.");
    const rest = accounts.users.filter((u) => u.id !== req.params.id);
    if (!admins(rest).length) return fail(res, "Es muss mindestens ein aktiver Administrator bleiben.");
    accounts.users = rest;
    saveKeys(loadKeys().filter((k) => k.user !== req.params.id));
    saveAccounts();
    res.json({ ok: true });
  });

  app.put("/api/admin/teams", (req, res) => {
    const name = text(req.body?.name);
    if (!name) return fail(res, "Das Team braucht einen Namen.");
    const team = accounts.teams.find((t) => t.id === req.body?.id);
    if (team) Object.assign(team, { name, monthlyPlans: limit(req.body?.monthlyPlans) });
    else accounts.teams.push({ id: crypto.randomUUID(), name, monthlyPlans: limit(req.body?.monthlyPlans) });
    saveAccounts();
    res.json({ ok: true });
  });

  app.delete("/api/admin/teams/:id", (req, res) => {
    if (accounts.users.some((u) => u.team === req.params.id)) return fail(res, "Dem Team sind noch Benutzer zugeordnet.");
    if (accounts.teams.length < 2) return fail(res, "Mindestens ein Team muss bleiben.");
    accounts.teams = accounts.teams.filter((t) => t.id !== req.params.id);
    saveAccounts();
    res.json({ ok: true });
  });

  app.put("/api/admin/roles", (req, res) => {
    const name = text(req.body?.name);
    if (!name) return fail(res, "Die Rolle braucht einen Namen.");
    const role = accounts.roles.find((r) => r.id === req.body?.id);
    const before = admins().length;
    const old = role && { ...role };
    const values = { name, admin: !!req.body?.admin, monthlyPlans: limit(req.body?.monthlyPlans) };
    if (role) Object.assign(role, values);
    else accounts.roles.push({ id: crypto.randomUUID(), ...values });
    if (role && old && before && !admins().length) {
      Object.assign(role, old);
      return fail(res, "Es muss mindestens ein aktiver Administrator bleiben.");
    }
    saveAccounts();
    res.json({ ok: true });
  });

  app.delete("/api/admin/roles/:id", (req, res) => {
    if (accounts.users.some((u) => u.role === req.params.id)) return fail(res, "Die Rolle ist noch Benutzern zugeordnet.");
    accounts.roles = accounts.roles.filter((r) => r.id !== req.params.id);
    saveAccounts();
    res.json({ ok: true });
  });

  return {
    user: (res) => res.locals.user as User | undefined,
    isAdmin: (user) => !!user && isAdmin(user),
    teams: () => accounts.teams.map(({ id, name }) => ({ id, name })),
    legacyTeam: () => firstAdmin()?.team,
    begin(user, id) {
      if (!user) return undefined;
      const q = quota(user);
      if (q.limit !== null && q.used >= q.limit) return `Dein Kontingent von ${q.limit} Plänen in diesem Monat ist ausgeschöpft.`;
      if (q.teamLimit !== null && q.teamUsed >= q.teamLimit) return `Das Kontingent deines Teams von ${q.teamLimit} Plänen in diesem Monat ist ausgeschöpft.`;
      running.set(id, { user: user.id, team: user.team });
      return undefined;
    },
    finish(user, id, ok, usd) {
      running.delete(id);
      if (!user) return;
      const line: UsageLine = {
        time: new Date().toISOString(),
        id,
        user: user.id,
        userName: user.name,
        team: user.team,
        teamName: accounts.teams.find((t) => t.id === user.team)?.name ?? "",
        ok,
        usd,
      };
      usage.push(line);
      if (usageFile) fs.appendFileSync(usageFile, JSON.stringify(line) + "\n", { mode: 0o600 });
    },
  };
}
