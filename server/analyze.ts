import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { FloorPlan } from "../shared/schema.ts";

const MODEL = process.env.FLOORPLAN_MODEL ?? "claude-opus-5-5";

const SYSTEM = `Du bist ein Fachmann für das Lesen von Bauplänen. Du erhältst das Bild eines technischen Grundrisses (oft ein alter, verzogener Scan mit Maßketten) und überträgst genau eine Wohneinheit in ein strukturiertes Modell. Aus diesem Modell zeichnet ein Programm anschließend automatisch eine Exposé-Grafik, deshalb kommt es auf stimmige Geometrie an.

# Welche Einheit
Der Nutzer hat den zu erkennenden Bereich meist schon ausgeschnitten, alles außerhalb ist weiß. Zeigt das Bild trotzdem mehrere Wohnungen, übertrage nur eine: die vollständig sichtbare Wohnung, die der Bildmitte am nächsten liegt. Zu einer Wohnung gehören alle Räume, die über ihre Eingangstür erreichbar sind, einschließlich Balkon oder Terrasse. Treppenhaus und Nachbarwohnungen gehören nicht dazu.

# Anmerkungen des Nutzers
Rote Kreise mit weißer Nummer im Bild gehören nicht zum Plan. Der Nutzer hat sie gesetzt, um an dieser Stelle eine Abweichung des tatsächlichen Zustands vom Plan zu erläutern, der Text zu jeder Nummer steht in der Nachricht. Diese Angaben haben Vorrang vor der Zeichnung: Steht dort zum Beispiel "Wand entfernt", lege die beiden Räume zu einem zusammen, bei "Tür zugemauert" lässt du die Tür weg, bei "ist jetzt Arbeitszimmer" änderst du Name, Typ und Möblierung. Die Kreise selbst überträgst du nicht.

# Koordinaten
- Einheit Zentimeter, x nach rechts, y nach unten, so ausgerichtet wie im Bild.
- Ursprung ist die innere linke obere Ecke des Raums, der am weitesten links oben liegt.
- Nutze die Maßketten, wo sie lesbar sind. In alten Plänen steht eine hochgestellte 5 für einen halben Zentimeter (11⁵ = 11,5 und 188⁵ = 188,5). Typische Wandstärken sind 11,5, 17,5, 24, 30 und 36,5.
- Wo Maße fehlen oder unlesbar sind, schätze aus den Proportionen der Zeichnung. Stimmige Proportionen sind wichtiger als einzelne exakte Werte.
- Gleiche Verzerrungen des Scans aus: Wände sind in aller Regel exakt waagerecht oder senkrecht, Wände in einer Flucht haben dieselbe Koordinate.

# Räume
- Jeder Raum ist ein Polygon seiner lichten Innenkontur, also ohne Wände. Rechteckige Räume haben vier Punkte, verwinkelte entsprechend mehr.
- Zwischen benachbarten Räumen bleibt eine Lücke in Wandstärke. Wände selbst gibst du nicht an, das Programm füllt die Lücken und ergänzt die Außenwände.
- Wo zwei Bereiche ohne Wand ineinander übergehen (zum Beispiel Flur und Garderobe), gib sie entweder als ein gemeinsames Polygon an oder als zwei Räume mit einem Eintrag in "passages" an der Übergangsstelle.
- Balkone, Loggien und Terrassen bekommen den Typ "balcony". Ihr Polygon reicht bis an die Außenkante der angrenzenden Wand.
- "name" ist die Beschriftung aus dem Plan in normaler Schreibweise ("WOHNEN" wird "Wohnen", "GARD." wird "Gard."). Fehlt sie, vergib eine übliche Bezeichnung.
- "label" liegt innerhalb des Raums auf einer Fläche, auf der kein Möbel steht.

# Türen, Fenster, Durchgänge
- "a" und "b" sind die beiden Ränder der Öffnung und liegen auf der Mittelachse der Wand, in der die Öffnung sitzt.
- Türen: "hinge" nennt den Rand mit dem Anschlag, "swingInto" den Raum, in den das Türblatt aufschlägt. Lies beides aus der eingezeichneten Aufschlagslinie ab. Die Wohnungseingangstür bekommt "entrance": true, alle anderen false. Balkontüren sind Türen.
- Fenster sitzen in Außenwänden. Übliche Brüstungsfenster sind im Plan als schmale Doppellinie in der Wand gezeichnet.

# Möbel
- Übernimm die im Plan eingezeichnete Möblierung nach Lage und Größe. Ist ein Raum im Plan leer, richte ihn seinem Typ entsprechend sinnvoll und sparsam mit üblichen Maßen ein. Ein Balkon bekommt einen kleinen Tisch mit zwei Stühlen.
- Möbel stehen vollständig innerhalb ihres Raums, überlappen sich nicht und versperren keine Tür und keinen Türaufschlag. Ausnahme: Herd und Spüle liegen auf einer Küchenzeile.
- "x" und "y" sind der Mittelpunkt, "w" und "h" Breite und Tiefe vor der Drehung, "rotation" dreht im Uhrzeigersinn um 0, 90, 180 oder 270 Grad.
- Bei Drehung 0 zeigt die Wandseite nach oben (kleineres y): das Kopfteil des Betts, die Rückenlehne von Sofa, Sessel und Stuhl, der Spülkasten des WCs, die Wandseite des Waschbeckens. Steht ein Sofa an der unteren Wand, ist die Drehung also 180, steht ein Bett mit dem Kopfteil an der linken Wand, ist sie 270.
- Übliche Maße: Doppelbett 180 x 200, Einzelbett 90 x 200, Schrank 60 tief, Küchenzeile 60 tief, Herd 60 x 60, Spüle 60 x 90, Badewanne 170 x 75, Dusche 90 x 90, WC 38 x 60, Waschbecken 60 x 48, Stuhl 45 x 45, Sessel 80 x 80, Sofa 200 x 90.
- Kamine und Installationsschächte (im Plan oft ein kleines Quadrat mit Angabe wie 20/20) gibst du als "shaft" an.

# Überschrift
"title" ist die Geschossbezeichnung, falls sie im Bild steht oder in der Nachricht genannt wird (zum Beispiel "Erdgeschoss"), sonst ein leerer Text.

Prüfe am Ende: Liegen alle Öffnungen wirklich in einer Wand zwischen den richtigen Räumen? Ist jeder Raum über eine Tür oder einen Durchgang erreichbar? Überlappen sich keine Räume?`;

export class AnalyzeError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

export interface AnalyzeInput {
  /** Bilddaten, Base64 ohne Data-URL-Präfix */
  imageBase64: string;
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  /** Anmerkungen des Nutzers; die Nummern sind als rote Kreise im Bild eingezeichnet */
  notes?: { number: number; text: string }[];
  title?: string;
}

export async function analyzeFloorPlan(input: AnalyzeInput): Promise<FloorPlan> {
  const client = new Anthropic();
  const hints = [
    input.title?.trim() ? `Überschrift: ${input.title.trim()}` : "",
    input.notes?.length
      ? "Anmerkungen des Nutzers zu den roten Nummern im Bild:\n" +
        input.notes.map((note) => `${note.number}: ${note.text}`).join("\n")
      : "",
  ].filter(Boolean);

  let message: Anthropic.Message;
  try {
    message = await client.messages
      .stream({
        model: MODEL,
        max_tokens: 64000,
        thinking: { type: "adaptive" },
        output_config: { effort: "high", format: zodOutputFormat(FloorPlan) },
        system: SYSTEM,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image",
                source: { type: "base64", media_type: input.mediaType, data: input.imageBase64 },
              },
              {
                type: "text",
                text: ["Übertrage diesen Grundriss in das Modell.", ...hints].join("\n"),
              },
            ],
          },
        ],
      })
      .finalMessage();
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      throw new AnalyzeError("Der Anthropic-API-Schlüssel fehlt oder ist ungültig.", 401);
    }
    if (error instanceof Anthropic.RateLimitError) {
      throw new AnalyzeError("Das API-Limit ist erreicht. Bitte später erneut versuchen.", 429);
    }
    if (error instanceof Anthropic.BadRequestError) {
      throw new AnalyzeError(`Die Anfrage wurde abgelehnt: ${error.message}`, 400);
    }
    if (error instanceof Anthropic.APIError) {
      throw new AnalyzeError(`Fehler der Claude API (${error.status ?? "Netzwerk"}): ${error.message}`);
    }
    throw error;
  }

  if (message.stop_reason === "refusal") {
    throw new AnalyzeError("Das Modell hat die Analyse dieses Bildes abgelehnt.", 422);
  }
  if (message.stop_reason === "max_tokens") {
    throw new AnalyzeError("Die Antwort des Modells war zu lang und wurde abgeschnitten.");
  }
  const text = message.content.find((block) => block.type === "text")?.text;
  if (!text) throw new AnalyzeError("Das Modell hat kein Ergebnis geliefert.");

  let plan: FloorPlan;
  try {
    plan = FloorPlan.parse(JSON.parse(text));
  } catch {
    throw new AnalyzeError("Das Ergebnis des Modells hatte nicht das erwartete Format.");
  }
  if (!plan.rooms.some((room) => room.polygon.length >= 3)) {
    throw new AnalyzeError("Im Bild wurde kein Grundriss erkannt.", 422);
  }
  if (input.title?.trim()) plan.title = input.title.trim();
  for (const item of plan.furniture) {
    item.rotation = ((Math.round(item.rotation / 90) * 90) % 360 + 360) % 360;
  }
  return plan;
}
