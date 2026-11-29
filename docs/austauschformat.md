# Austauschformat `planwandler-exchange`, Version 1

Die Datei entsteht im Planwandler über „Herunterladen“ und „Austauschdatei (JSON)“.
Sie ist dafür gedacht, einen Plan in einem anderen Programm weiterzubearbeiten.

Alle Maße sind Zentimeter. Der Ursprung liegt oben links, x zeigt nach rechts, y nach unten.

| Feld | Inhalt |
| --- | --- |
| `format`, `version`, `unit` | Kennung `planwandler-exchange`, `1`, `cm` |
| `title` | Titel des Plans |
| `walls` | Wandstücke mit `id`, Achse von `a` nach `b` und `thickness` |
| `openings` | Türen, Fenster und Durchgänge: `kind`, Ränder `a` und `b` auf der Wandachse, `width`; bei Türen `hinge`, `swingInto` (Raum-id) und `entrance`, bei Fenstern `sill` (Brüstung) |
| `rooms` | `id`, `name`, `type`, lichte Innenkontur `polygon`, `area` in m² |
| `furniture` | `type`, Mittelpunkt `x`/`y`, `w`, `h`, `rotation` in Grad im Uhrzeigersinn |
| `plan` | das vollständige Planwandler-Modell (siehe `shared/schema.ts`), verlustfrei |

Hinweise:

- Wände sind achsparallele Stücke. An Kreuzungen und T-Stößen ist eine Wand in mehrere Stücke geteilt,
  die Stücke überlappen nicht. Öffnungen unterbrechen die Wand nicht, sie liegen in ihr.
- Schräge Wände werden derzeit als Treppe aus kurzen Stücken ausgegeben. Für sie ist `plan.rooms` die genauere Quelle.
- Die Wandlage ist auf 1 cm gerastert.
