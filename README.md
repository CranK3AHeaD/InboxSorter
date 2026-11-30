# InboxSorter (Google Apps Script Web-App)

Eine Web-App zum Hochladen, Umbenennen und Einsortieren von Dateien in Google Drive, aufgebaut wie FlexSnap:

1. **Hochladen:** Dateien wählen, ein Foto aufnehmen oder per Drag & Drop. Die Dateien landen zuerst in
   **Meine Ablage/00 Posteingang**. Was du direkt dort hineinlegst, erscheint unter „Schon im Posteingang“.
2. **Vorschlag:** Gemini liest jede Datei und schlägt einen Namen und einen Zielordner vor.
3. **Prüfen und übernehmen:** Name und Ordner kannst du ändern. Danach „Übernehmen“ (oder
   „Alle übernehmen“). Erst dann wird umbenannt und verschoben.

- **Namensschema:** `JJJJ-MM-TT – Absender – Dokumentart Detail (Zusatz).pdf`
  z. B. `2026-11-27 – computeruniverse – Rechnung Monitor ASUS TUF.pdf`
- **Ziele:** `01 Finanzen & Rechnungen` bis `10 Zu prüfen`, inklusive der Unterordner in 01 (Kassenbons,
  Rechnungen & Schriftverkehr, Konten, Karten & Auswertungen) und in 03 (Wettkämpfe & Meisterschaften,
  Organisation & Leitbild, Finanzen & Belege, Halle & Werterhaltung, Anschaffungen, Logo & Design).
- Ist Gemini unsicher (Konfidenz < 60 %), schlägt die App `10 Zu prüfen` vor und zeigt, was Gemini gewählt hätte.
- **Gelöscht wird nie etwas.** Gibt es den Namen im Zielordner schon, wird ` (2)`, ` (3)` … angehängt.
- **Protokoll:** Jede Übernahme steht im Sheet „InboxSorter – Protokoll“.
- **Kein automatischer Hintergrundlauf:** Es passiert nur etwas, wenn du in der App etwas tust.
- **Zugriff:** Nur du, über deinen persönlichen Link mit geheimem Schlüssel (siehe unten).

| Dateityp | Was Gemini sieht |
|---|---|
| PDF, JPG/PNG/HEIC/WEBP, Text | den Inhalt (bis 14 MB) |
| Google Docs/Sheets/Slides | den Inhalt (als PDF exportiert) |
| Word, Excel, Video, ZIP, größere Dateien | nur den Dateinamen |

## So ist sie gebaut (wie der Lebenskompass)

- `src/` ist die **Apps-Script-Web-App** (Oberfläche und Server). Sie wird per GitHub Action mit clasp bereitgestellt.
- `huelle/` ist eine kleine **Hülle auf GitHub Pages**. Sie bettet die Web-App ein, damit kein Google-Hinweis
  erscheint, und liefert Manifest und App-Symbol. So startet die App auf dem iPhone im Vollbild mit eigenem Icon.
- **Zugang nur für dich:** Die Web-App steht auf „Jeder“, aber jeder Aufruf braucht einen geheimen Schlüssel
  (64 Zeichen, Skripteigenschaft `APP_SCHLUESSEL`). Der Schlüssel steht nur in deinem Home-Bildschirm-Link und wird
  **im Backend** geprüft: Ohne ihn zeigt die Web-App nur einen Hinweis, und jede Aktion (Liste, Upload, Analyse,
  Verschieben) wird abgelehnt. Editor-Funktionen laufen nur für dich als Besitzer.

| Datei oder Ordner | Inhalt |
|---|---|
| `src/Code.gs` | Server: Schlüssel-Prüfung, Gemini, Umbenennen, Verschieben, Protokoll |
| `src/WebApp.html` | Oberfläche |
| `huelle/` | Hülle ohne Google-Hinweis mit Manifest und Symbolen (GitHub Pages) |
| `assets/` | App-Icon als SVG und PNG |
| `.github/workflows/deploy.yml` | stellt `src/` per clasp bereit |
| `.github/workflows/pages.yml` | veröffentlicht `huelle/` auf GitHub Pages |

## Einrichtung

**1. Apps-Script-Projekt anlegen**
<https://script.google.com> → **Neues Projekt** → Name „InboxSorter“. ⚙️ Projekteinstellungen → **Skript-ID** kopieren.

**2. Gemini-API-Key**
Key holen: <https://aistudio.google.com/apikey>. ⚙️ Projekteinstellungen → **Skripteigenschaften** →
`GEMINI_API_KEY` = dein Key (optional `GEMINI_MODEL`, Standard `gemini-2.5-flash`).

> Datenschutz: Im kostenlosen Gemini-Tarif darf Google eingesandte Inhalte zur Verbesserung seiner Modelle
> verwenden. Für Gesundheits- oder Vertragsunterlagen empfiehlt sich ein Key mit aktivierter Abrechnung.

**3. Secrets im Repo** (Settings → Secrets and variables → Actions), wie bei FlexSnap

| Name | Wert |
|---|---|
| `CLASPRC_JSON` | Inhalt von `~/.clasprc.json` (dieselbe Datei wie bei FlexSnap) |
| `SCRIPT_ID` | Skript-ID aus Schritt 1 |
| `DEPLOYMENT_ID` | erst nach Schritt 5 |

GitHub → **Actions** → „Deploy to Apps Script“ → **Run workflow**.

> Sicherheit (empfohlen): `CLASPRC_JSON` gibt weitreichenden Zugriff auf dein Google-Konto.
> - Settings → **Environments** → `apps-script` (legt der erste Deploy an) → **Deployment branches**: nur `main`.
>   Optional **Required reviewers**: Dann wartet jeder Deploy auf deine Freigabe.
> - Die drei Secrets als **Environment secrets** in `apps-script` anlegen und die Repository-Secrets löschen.
>   So kommt nur dieser Job (und nur von `main`) an die Zugangsdaten.
> - Am besten einen eigenen clasp-Login nur für dieses Projekt verwenden statt derselben Datei wie bei FlexSnap,
>   damit ein Leck in einem Repo nicht beide Projekte betrifft.

**4. Einrichten**
Im Editor die Funktion `einrichten` ausführen. Sie legt `00 Posteingang`, das Protokoll-Sheet und den
Schlüssel an und fragt die Berechtigungen ab.

**4b. Deine Ordner (Skripteigenschaft `KONFIG`)**
Ordner-IDs, Zielordner mit Beschreibung und Namensbeispiele stehen nicht im (öffentlichen) Code, sondern als JSON
in der Skripteigenschaft `KONFIG`. Aufbau:

```json
{
  "hauptordner": { "01 Finanzen & Rechnungen": "<Ordner-ID>", "10 Zu prüfen": "<Ordner-ID>" },
  "zuPruefen": "10 Zu prüfen",
  "ziele": { "01 Finanzen & Rechnungen/Kassenbons": "Kassenbons und Quittungen", "10 Zu prüfen": "wenn unsicher" },
  "beispiele": ["2026-07-02 – Supermarkt – Kassenbon"],
  "absenderBeispiele": ["Vodafone", "Allianz Kfz"]
}
```

Ohne `KONFIG` gilt eine neutrale Vorgabe; Hauptordner ohne ID werden per Name in „Meine Ablage“ gesucht oder angelegt.

**5. Web-App bereitstellen**
Bereitstellen → **Neue Bereitstellung** → **Web-App** → Ausführen als **Ich**, Zugriff **Jeder** → Bereitstellen.
Die **Bereitstellungs-ID** (`AKfy…`) eintragen:
- als Secret `DEPLOYMENT_ID` im Repo (dann aktualisiert jeder Push die Web-App automatisch) und
- als Skripteigenschaft `APP_ID`.

**6. Hülle auf GitHub Pages**
Repo → Settings → **Pages** → Source **GitHub Actions**, dann die Action „Hülle veröffentlichen“ starten.
Die Hülle liegt danach unter `https://crank3ahead.github.io/InboxSorter/` und enthält weder Code noch Schlüssel.
(Liegt sie woanders, die Adresse als Skripteigenschaft `HUELLE_URL` eintragen.)

**7. Aufs iPhone**
Im Editor `linkOhneBanner` ausführen. Den Link aus dem Protokoll auf dem iPhone in **Safari** öffnen →
Teilen → **Zum Home-Bildschirm**. Die App startet dann im Vollbild mit eigenem Icon.
Link verloren oder weitergegeben? `schluesselErneuern` ausführen. Alte Links funktionieren danach nicht mehr.

## Anpassen

Alles steht oben in `src/Code.gs` unter **KONFIGURATION**:
- Ordner, Ziele und Beispiele: Skripteigenschaft `KONFIG` (siehe oben). Gemini wählt nur aus `ziele`. Neue Unterordner werden beim ersten Gebrauch angelegt.
- `MIN_KONFIDENZ`, `MAX_UPLOAD_MB`, `MAX_INLINE_MB`.
- Namensregeln und Beispiele: `systemPrompt_()`.
