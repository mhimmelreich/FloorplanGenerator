# Planwandler (Repository: FloorplanGenerator)

Wandelt einen technischen Grundriss (PDF, Scan oder Foto) automatisch in eine Exposé-Grafik um.

![Beispiel](docs/beispiel.png)

## Ablauf

1. **Erkennung** (`server/analyze.ts`): Ein Vision-Modell der Claude API liest den Plan und liefert ein strukturiertes Modell in Zentimetern: Räume, Türen, Fenster, Durchgänge, Möbel (`shared/schema.ts`).
2. **Rendering** (`shared/render.ts`, `shared/furniture.ts`): Ein deterministischer Renderer zeichnet daraus ein SVG im Format DIN A4 quer. Wände entstehen aus den Lücken zwischen den Räumen, ungenau angegebene Öffnungen werden in die Wand eingepasst. Alle Möbelsymbole und Bodenbeläge sind selbst gezeichnet.
3. **Web-App** (`web/`): Plan hochladen, bei Bedarf um 90° drehen oder per Referenzlinie ausrichten, den zu erkennenden Bereich mit einem Polygonlasso markieren, Abweichungen vom Plan als nummerierte Anmerkungen setzen (sie gehen als Vorgaben an die Erkennung), Ergebnis nachbearbeiten (Möbel verschieben, drehen, löschen, hinzufügen; Mauern einziehen oder entfernen; Anschlag und Aufschlag von Türen wechseln), Grafik als PNG oder SVG herunterladen. Zu jeder Generierung zeigt die App die API-Kosten.

## Starten

```bash
npm install
cp .env.example .env   # ANTHROPIC_API_KEY eintragen
npm run build
node --env-file=.env --import tsx server/index.ts
```

Danach läuft die App auf http://localhost:3000. Für die Entwicklung: `npm run dev` (Vite auf Port 5173, API auf Port 3000, Schlüssel als Umgebungsvariable setzen).

Mit Docker:

```bash
docker build -t floorplan-generator .
docker run -p 3000:3000 -e ANTHROPIC_API_KEY=... floorplan-generator
```

Mit Docker Compose hinter Traefik (Netz `proxy`, Einstiegspunkt `web`): `.env` anlegen, dann `docker compose up -d --build`. Die Domain steht in `docker-compose.yml`.

## Ohne API testen

`Beispiel anzeigen` in der App oder auf der Kommandozeile:

```bash
npm run render -- examples/wohnung-mitte.json out.svg
npm test
```

## Einstellungen

| Variable | Bedeutung | Standard |
|---|---|---|
| `ANTHROPIC_API_KEY` | Schlüssel für die Claude API | keiner |
| `FLOORPLAN_MODEL` | Modell für die Erkennung | `claude-opus-5-5` |
| `APP_PASSWORD` | Wenn gesetzt, verlangt die App eine Anmeldung. Beim ersten Start entsteht der Benutzer `admin` mit diesem Passwort; weitere Benutzer, Teams und Rollen legt er in der Verwaltung an | keiner |
| `FLOORPLAN_DEBUG_DIR` | Ordner, in dem Eingabebild und erkanntes Modell jeder Analyse abgelegt werden | keiner |
| `PORT` | Port des Servers | `3000` |
