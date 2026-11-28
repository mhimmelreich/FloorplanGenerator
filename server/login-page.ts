// Anmeldeseite, in sich geschlossen: Sie wird ausgeliefert, bevor die eigentliche App zugänglich ist.
export const loginPage = `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<title>Anmelden · FloorplanGenerator</title>
<link rel="icon" type="image/svg+xml" href="/logo.svg" />
<style>
  :root { --ink: #2b2b2b; --muted: #6f6c68; --line: #dcd8d1; --bg: #f4f2ee; --accent: #3d5a73; font-family: "Segoe UI", "Helvetica Neue", Helvetica, Arial, sans-serif; color: var(--ink); }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--bg); padding: 16px; }
  form { width: 100%; max-width: 360px; background: #fff; border: 1px solid var(--line); border-radius: 12px; padding: 28px 24px 24px; box-shadow: 0 8px 30px rgba(0, 0, 0, 0.06); }
  .logo { display: block; margin: 0 0 14px; }
  h1 { margin: 0 0 4px; font-size: 22px; }
  p { margin: 0 0 20px; color: var(--muted); font-size: 14px; }
  label { display: block; font-size: 13px; color: var(--muted); margin-bottom: 6px; }
  input { width: 100%; padding: 10px 12px; font: inherit; border: 1px solid var(--line); border-radius: 8px; }
  input:focus-visible, button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  button { width: 100%; padding: 10px 12px; font: inherit; font-weight: 600; border-radius: 8px; border: 1px solid var(--accent); background: var(--accent); color: #fff; cursor: pointer; margin-top: 12px; }
  button.secondary { background: #fff; color: var(--accent); }
  button:disabled { opacity: 0.6; cursor: default; }
  .or { display: flex; align-items: center; gap: 10px; color: var(--muted); font-size: 12px; margin: 18px 0 6px; }
  .or::before, .or::after { content: ""; flex: 1; height: 1px; background: var(--line); }
  #error { min-height: 20px; margin: 12px 0 0; color: #a3372f; font-size: 14px; }
  .statusleiste { position: fixed; left: 0; right: 0; bottom: 0; height: 28px; display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 16px; padding: 0 16px; background: #fff; border-top: 1px solid var(--line); font-size: 12px; color: var(--muted); white-space: nowrap; }
  .statusleiste .version { justify-self: end; }
</style>
</head>
<body>
<form id="form" autocomplete="on">
  <img class="logo" src="/logo.svg" alt="" width="56" height="56" />
  <h1>FloorplanGenerator</h1>
  <p>Bitte anmelden.</p>
  <label for="name">Benutzername</label>
  <input id="name" name="username" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus />
  <label for="password" style="margin-top:12px">Passwort</label>
  <input id="password" name="password" type="password" autocomplete="current-password" required />
  <button id="submit" type="submit">Anmelden</button>
  <div id="passkeybox" hidden>
    <div class="or">oder</div>
    <button id="passkey" class="secondary" type="button">Mit Passkey anmelden</button>
  </div>
  <div id="error" role="alert"></div>
</form>
<footer class="statusleiste"><span></span><span id="copy"></span><span id="version" class="version"></span></footer>
<script>
{
  const jahr = new Date().getFullYear();
  document.getElementById("copy").textContent = "© " + (jahr > 2026 ? "2026–" + jahr : 2026) + " himmelreich-solutions.de";
  fetch("/api/status").then((r) => r.json()).then((s) => { document.getElementById("version").textContent = "Version " + s.version; }).catch(() => {});
}
const $ = (id) => document.getElementById(id);
const error = $("error");
const bytes = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const text = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
async function post(url, body) {
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Der Server ist gerade nicht erreichbar.");
  return data;
}
$("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  error.textContent = "";
  $("submit").disabled = true;
  try {
    await post("/api/auth/login", { name: $("name").value, password: $("password").value });
    location.replace("/");
  } catch (e) {
    error.textContent = e.message;
    $("submit").disabled = false;
    $("password").select();
  }
});
if (window.PublicKeyCredential) {
  fetch("/api/auth/state").then((r) => r.json()).then((state) => { $("passkeybox").hidden = !state.passkeys; }).catch(() => {});
}
$("passkey").addEventListener("click", async () => {
  error.textContent = "";
  try {
    const options = await post("/api/auth/passkey/options");
    const credential = await navigator.credentials.get({
      publicKey: {
        challenge: bytes(options.challenge),
        rpId: options.rpId,
        timeout: options.timeout,
        userVerification: options.userVerification,
      },
    });
    const r = credential.response;
    await post("/api/auth/passkey/verify", {
      id: credential.id,
      rawId: text(credential.rawId),
      type: credential.type,
      clientExtensionResults: {},
      response: {
        clientDataJSON: text(r.clientDataJSON),
        authenticatorData: text(r.authenticatorData),
        signature: text(r.signature),
        userHandle: r.userHandle ? text(r.userHandle) : undefined,
      },
    });
    location.replace("/");
  } catch (e) {
    if (e.name !== "NotAllowedError" && e.name !== "AbortError") error.textContent = e.message;
  }
});
</script>
</body>
</html>`;
