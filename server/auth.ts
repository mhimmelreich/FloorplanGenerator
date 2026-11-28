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
};

const b64 = (data: Uint8Array) => Buffer.from(data).toString("base64url");

function cookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0) out[part.slice(0, at).trim()] = decodeURIComponent(part.slice(at + 1).trim());
  }
  return out;
}

export function setupAuth(app: Express) {
  const password = process.env.APP_PASSWORD;
  if (!password) {
    app.get("/api/auth/state", (_req, res) => res.json({ enabled: false }));
    return;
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

  // Hinter dem Proxy kommt die Anfrage per HTTP an, öffentlich läuft die Seite aber nur über HTTPS
  const secure = (req: Request) => Boolean(process.env.PASSKEY_RP_ID) || req.protocol === "https";
  const setCookie = (req: Request, res: Response, name: string, value: string, seconds: number) => {
    res.append(
      "Set-Cookie",
      `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure(req) ? "; Secure" : ""}`,
    );
  };
  const startSession = (req: Request, res: Response) => {
    const expires = String(Date.now() + DAYS * 86400_000);
    setCookie(req, res, COOKIE, `${expires}.${sign(expires)}`, DAYS * 86400);
  };
  const signedIn = (req: Request) => {
    const [expires, mac] = (cookies(req)[COOKIE] ?? "").split(".");
    if (!expires || !mac || Number(expires) < Date.now()) return false;
    const good = Buffer.from(sign(expires));
    const given = Buffer.from(mac);
    return good.length === given.length && crypto.timingSafeEqual(good, given);
  };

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
    res.json({ enabled: true, signedIn: signedIn(req), passkeys: loadKeys().length > 0 });
  });

  app.post("/api/auth/login", (req, res) => {
    const ip = String(req.headers["cf-connecting-ip"] ?? req.ip ?? "");
    if (blocked(ip)) {
      res.status(429).json({ error: "Zu viele Fehlversuche. Bitte in zehn Minuten noch einmal versuchen." });
      return;
    }
    const given = crypto.createHash("sha256").update(String(req.body?.password ?? "")).digest();
    const expected = crypto.createHash("sha256").update(password).digest();
    if (!crypto.timingSafeEqual(given, expected)) {
      fails.get(ip)!.push(Date.now());
      res.status(401).json({ error: "Das Passwort stimmt nicht." });
      return;
    }
    startSession(req, res);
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
    if (!challenge || !found) {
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
      startSession(req, res);
      res.json({ ok: true });
    } catch (error) {
      console.error("Passkey-Anmeldung abgelehnt:", error instanceof Error ? error.message : error);
      res.status(401).json({ error: "Die Anmeldung mit dem Passkey ist fehlgeschlagen." });
    }
  });

  // Ab hier nur noch angemeldet
  app.use((req, res, next) => {
    if (req.path === "/api/status" || signedIn(req)) next();
    else if (req.path.startsWith("/api/")) res.status(401).json({ error: "Die Anmeldung ist abgelaufen. Bitte die Seite neu laden." });
    else if (req.method === "GET" && (req.path === "/" || req.path.endsWith(".html"))) res.redirect("/login");
    else res.status(401).send("Anmeldung erforderlich");
  });

  app.get("/api/auth/passkeys", (_req, res) => {
    res.json(loadKeys().map(({ id, name, created }) => ({ id, name, created })));
  });

  app.post("/api/auth/passkey/register/options", async (req, res) => {
    const options = await generateRegistrationOptions({
      rpName: "FloorplanGenerator",
      rpID: rpID(req),
      userName: "FloorplanGenerator",
      userDisplayName: "FloorplanGenerator",
      // Immer derselbe Nutzer: Die App kennt nur einen gemeinsamen Zugang
      userID: new TextEncoder().encode("floorplangenerator"),
      attestationType: "none",
      excludeCredentials: loadKeys().map((k) => ({ id: k.id, transports: k.transports as never })),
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
        },
      ]);
      res.json({ ok: true });
    } catch (error) {
      console.error("Passkey-Einrichtung abgelehnt:", error instanceof Error ? error.message : error);
      res.status(400).json({ error: "Der Passkey konnte nicht eingerichtet werden." });
    }
  });

  app.delete("/api/auth/passkeys/:id", (req, res) => {
    saveKeys(loadKeys().filter((k) => k.id !== req.params.id));
    res.json({ ok: true });
  });
}
