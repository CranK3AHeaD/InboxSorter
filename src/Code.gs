/**
 * InboxSorter – Web-App zum Hochladen, Umbenennen und Einsortieren von Dateien in Google Drive
 * ---------------------------------------------------------------------------------------------
 *  • Web-App öffnen → Dateien hochladen (oder Dateien wählen, die schon in „00 Posteingang“ liegen).
 *  • Gemini liest jede Datei und schlägt einen Namen nach deinem Schema
 *      „JJJJ-MM-TT – Absender – Dokumentart (Detail).pdf“
 *    und einen Zielordner vor. Du prüfst oder änderst den Vorschlag und tippst auf „Übernehmen“.
 *  • Erst dann wird umbenannt und verschoben. Gelöscht wird nie etwas.
 *  • Jede Übernahme steht im Protokoll-Sheet „InboxSorter – Protokoll“.
 *
 * Einrichtung: siehe README.md (GEMINI_API_KEY als Skripteigenschaft, Web-App bereitstellen).
 *
 * Zugang wie beim Lebenskompass: Die Web-App steht auf „Jeder“ und wird von einer Hülle auf
 * GitHub Pages ohne Google-Hinweis eingebettet. Jeder Aufruf braucht den geheimen Schlüssel
 * (APP_SCHLUESSEL). Wichtig: Jede Funktion ohne Unterstrich am Ende kann jeder Besucher per
 * google.script.run aufrufen – darum prüfen api() den Schlüssel und alle Editor-Funktionen nurBesitzer_().
 */

// =========================================================================
// KONFIGURATION
// =========================================================================

var POSTEINGANG_NAME = "00 Posteingang";          // wird in „Meine Ablage“ angelegt
var PROTOKOLL_NAME   = "InboxSorter – Protokoll";
var MAX_UPLOAD_MB = 25;                            // Upload über die Web-App
var GEMINI_MODELL_STANDARD = "gemini-2.5-flash";  // überschreibbar per Skripteigenschaft GEMINI_MODEL
var MAX_INLINE_MB = 14;                            // größere Dateien: Erkennung nur über den Dateinamen
var MIN_KONFIDENZ = 0.6;                           // darunter schlägt die App „10 Zu prüfen“ vor

// Persönliche Ordner, Ziele und Namensbeispiele stehen NICHT im Code, sondern in der
// Skripteigenschaft KONFIG (JSON, siehe README). Ohne KONFIG gilt diese neutrale Vorgabe.
// Hauptordner ohne ID werden per Name in „Meine Ablage“ gesucht (und bei Bedarf angelegt).
var STANDARD_KONFIG = {
  hauptordner: {},
  zuPruefen: "10 Zu prüfen",
  ziele: {
    "01 Finanzen & Rechnungen/Kassenbons": "Kassenbons und Quittungen aus Läden",
    "01 Finanzen & Rechnungen/Rechnungen & Schriftverkehr": "Rechnungen, Bestellungen, Gutschriften, Mahnungen, Retouren, Nebenkosten",
    "01 Finanzen & Rechnungen/Konten, Karten & Auswertungen": "Kontoauszüge, Kreditkartenabrechnungen, Depotauszüge",
    "02 Verträge & Versicherungen": "Verträge, Kredite, Versicherungen, Kfz-Papiere, Mitgliedschaften, Kündigungen",
    "03 Verein": "Vereinsunterlagen",
    "04 Training & Ernährung": "Trainingspläne, Fitness- und Ernährungsbücher",
    "05 Gesundheit": "Ärzte, Krankenkasse, Bescheinigungen, Befunde",
    "06 Arbeit & Bewerbung": "Lebenslauf, Bewerbungen, Arbeitgeber, Entgeltabrechnungen, Zeugnisse",
    "07 Apps & Projekte": "eigene Apps, Software-Projekte, technische Konzepte",
    "08 Bilder & Medien": "Fotos, Videos, Musik, Grafiken ohne Dokumentcharakter",
    "09 Privat & Freizeit": "Reisen, Tickets, Bücher, Hobbys, Events, Flyer",
    "10 Zu prüfen": "wenn du unsicher bist oder nichts passt"
  },
  beispiele: [
    "2026-11-27 – Elektronikhändler – Rechnung Monitor",
    "2026-07-02 – Supermarkt – Kassenbon",
    "2026-06-30 – Bank – Kontoauszug Q2 2026",
    "2026-10-24 – Mobilfunkanbieter – Vertragszusammenfassung",
    "2026-11-14 – Bank – Kreditvertrag (signiert)",
    "2024-09 – Arbeitgeber – Entgeltabrechnung",
    "2026-12 – Verein – Turnier Ausschreibung",
    "Buch – Autorin – Titel"
  ],
  absenderBeispiele: ["Vodafone", "Allianz Kfz", "Telekom"]
};

var KONFIG_CACHE_ = null;
function konfig_() {
  if (KONFIG_CACHE_) return KONFIG_CACHE_;
  var k = JSON.parse(JSON.stringify(STANDARD_KONFIG));
  var roh = PropertiesService.getScriptProperties().getProperty("KONFIG");
  if (roh) {
    var eigen;
    try { eigen = JSON.parse(roh); } catch (e) { throw new Error("Skripteigenschaft KONFIG ist kein gültiges JSON: " + e.message); }
    ["hauptordner", "zuPruefen", "ziele", "beispiele", "absenderBeispiele"].forEach(function (f) { if (eigen[f]) k[f] = eigen[f]; });
  }
  if (!Object.prototype.hasOwnProperty.call(k.ziele, k.zuPruefen)) k.ziele[k.zuPruefen] = "wenn du unsicher bist oder nichts passt";
  KONFIG_CACHE_ = k;
  return k;
}

// =========================================================================
// EINSTIEGSPUNKTE
// =========================================================================

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (!zugang_(p.k)) {
    return HtmlService.createHtmlOutput(
      '<meta name="viewport" content="width=device-width, initial-scale=1">' +
      '<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:420px;margin:15vh auto;padding:0 20px;line-height:1.5">' +
      '<h2>InboxSorter</h2><p>Dieser Link ist nicht vollständig. Öffne die App bitte über das Symbol auf deinem Home-Bildschirm.</p></div>')
      .setTitle("InboxSorter")
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  }
  var t = HtmlService.createTemplateFromFile("WebApp");
  // Nur ein Schlüssel im echten Format wird an die Seite weitergereicht. Wichtig, weil der Besitzer auch
  // ohne gültigen Schlüssel hineinkommt: Sonst könnte ein präparierter Link (?k=</script><script>…)
  // Skript in die Seite einschleusen. „<“ wird zusätzlich escaped, damit kein </script> entstehen kann.
  var k = (typeof p.k === "string" && /^[A-Za-z0-9]{20,128}$/.test(p.k)) ? p.k : "";
  t.start = JSON.stringify({ k: k }).replace(/</g, "\\u003c");
  return t.evaluate()
    .setTitle("InboxSorter")
    .addMetaTag("viewport", "width=device-width, initial-scale=1, viewport-fit=cover")
    // erlaubt das Einbetten in die Hülle ohne Google-Hinweis (GitHub Pages)
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/** Einmalig im Editor ausführen: legt Posteingang, Protokoll und Schlüssel an und prüft die Konfiguration. */
function einrichten() {
  nurBesitzer_();
  var inbox = getPosteingang_();
  var sheet = getProtokoll_();
  Object.keys(konfig_().ziele).forEach(function (z) { getZielordner_(z.split("/")[0]); });
  if (!PropertiesService.getScriptProperties().getProperty("GEMINI_API_KEY")) {
    Logger.log("⚠️ Skripteigenschaft GEMINI_API_KEY fehlt noch (⚙️ Projekteinstellungen → Skripteigenschaften).");
  }
  schluessel_();
  try { Logger.log("Dein Link für den Home-Bildschirm:\n" + huellenLink_()); }
  catch (e) { Logger.log("Link ohne Banner: nach dem Bereitstellen „linkOhneBanner“ ausführen (" + e.message + ")"); }
  Logger.log("Posteingang: " + inbox.getUrl());
  Logger.log("Protokoll:   " + sheet.getParent().getUrl());
}

// =========================================================================
// ZUGANG (wie beim Lebenskompass)
// =========================================================================
//
// Die Web-App steht auf „Jeder“, damit die Hülle auf GitHub Pages sie ohne Google-Hinweis einbetten
// kann. Darum braucht jeder Aufruf den geheimen Schlüssel (Skripteigenschaft APP_SCHLUESSEL).
// Ohne Schlüssel zeigt doGet nur einen Hinweis, und api() verweigert jede Aktion.
// Du selbst kommst angemeldet (z. B. im Editor-Test) immer hinein.

var HUELLE_URL_STANDARD = "https://crank3ahead.github.io/InboxSorter/";   // überschreibbar per Skripteigenschaft HUELLE_URL

function schluessel_() {
  var props = PropertiesService.getScriptProperties();
  var k = props.getProperty("APP_SCHLUESSEL");
  if (!k) {
    k = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
    props.setProperty("APP_SCHLUESSEL", k);
  }
  return k;
}

function istBesitzer_() {
  var ich = "", aktiv = "";
  try { ich = Session.getEffectiveUser().getEmail(); } catch (e) {}
  try { aktiv = Session.getActiveUser().getEmail(); } catch (e) {}
  return !!ich && !!aktiv && ich === aktiv;
}

function zugang_(k) {
  var soll = PropertiesService.getScriptProperties().getProperty("APP_SCHLUESSEL");
  if (soll && typeof k === "string" && gleich_(k, soll)) return true;
  return istBesitzer_();
}

/** Vergleich in konstanter Zeit (verrät nicht, wie viele Zeichen stimmen). */
function gleich_(a, b) {
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Einziger Eingang für die Oberfläche: prüft den Schlüssel und ruft dann die Funktion auf. */
function api(k, fn, args) {
  if (!zugang_(k)) throw new Error("Kein Zugang. Öffne die App über deinen Home-Bildschirm-Link.");
  var ERLAUBT = { config: appConfig_, upload: uploadDatei_, analysieren: analysiereDatei_, uebernehmen: uebernehmeDatei_ };
  if (!Object.prototype.hasOwnProperty.call(ERLAUBT, fn)) throw new Error("Unbekannte Funktion");
  return ERLAUBT[fn].apply(null, Array.isArray(args) ? args : []);
}

function nurBesitzer_() {
  if (!istBesitzer_()) throw new Error("Nur im Editor");
}

/** Im Editor ausführen: Der Link für den Home-Bildschirm (ohne Google-Hinweis) steht dann im Protokoll. */
function linkOhneBanner() {
  nurBesitzer_();
  var link = huellenLink_();
  Logger.log("Dein Link ohne Banner (auf dem iPhone in Safari öffnen → Teilen → Zum Home-Bildschirm):\n" + link);
  return link;
}

/** Im Editor ausführen: neuer Schlüssel. Alte Home-Bildschirm-Links gehen danach nicht mehr. */
function schluesselErneuern() {
  nurBesitzer_();
  PropertiesService.getScriptProperties().deleteProperty("APP_SCHLUESSEL");
  schluessel_();
  var link = "";
  try { link = huellenLink_(); } catch (e) { link = "(noch nicht eingerichtet: " + e.message + ")"; }
  Logger.log("Neuer Schlüssel ist aktiv. Dein neuer Link:\n" + link);
  return link;
}

/** Adresse der Hülle mit Bereitstellungs-ID (a) und Schlüssel (k). */
function huellenLink_() {
  var props = PropertiesService.getScriptProperties();
  var id = String(props.getProperty("APP_ID") || "").trim();
  if (/\/dev\b/.test(id)) throw new Error("APP_ID: Bitte die Bereitstellungs-ID oder die /exec-Adresse eintragen, nicht die Test-Adresse (/dev).");
  var m = id.match(/\/macros\/s\/([A-Za-z0-9_-]+)/);
  if (m) id = m[1];
  if (!id) {
    var u = (ScriptApp.getService().getUrl() || "").match(/\/macros\/s\/([A-Za-z0-9_-]+)\/exec/);
    if (!u) throw new Error("Bitte die Skripteigenschaft APP_ID mit der Bereitstellungs-ID anlegen (Bereitstellen → Bereitstellungen verwalten).");
    id = u[1];
  }
  if (!/^[A-Za-z0-9_-]{20,}$/.test(id)) throw new Error("APP_ID sieht nicht wie eine Bereitstellungs-ID aus.");
  var huelle = props.getProperty("HUELLE_URL") || HUELLE_URL_STANDARD;
  return huelle + "?a=" + id + "&k=" + schluessel_();
}

// =========================================================================
// AKTIONEN (nur über api() erreichbar)
// =========================================================================

/** Startdaten: Zielordner, Links und Dateien, die schon im Posteingang liegen. */
function appConfig_() {
  var inbox = getPosteingang_();
  var offen = [], it = inbox.getFiles();
  while (it.hasNext() && offen.length < 50) offen.push(dateiInfo_(it.next()));
  offen.sort(function (a, b) { return b.erstellt - a.erstellt; });
  return {
    ziele: Object.keys(konfig_().ziele),
    zuPruefen: konfig_().zuPruefen,
    posteingangUrl: inbox.getUrl(),
    protokollUrl: getProtokoll_().getParent().getUrl(),
    keyFehlt: !PropertiesService.getScriptProperties().getProperty("GEMINI_API_KEY"),
    offen: offen
  };
}

/** Lädt eine Datei in „00 Posteingang“. p = { name, mimeType, data (Base64) } */
function uploadDatei_(p) {
  if (!p || typeof p.data !== "string" || !p.data) throw new Error("Keine Datei empfangen.");
  // Größe schon vor dem Dekodieren prüfen (Base64 ≈ 4/3 der Bytes), damit riesige Eingaben gar nicht erst dekodiert werden.
  if (p.data.length > Math.ceil(MAX_UPLOAD_MB * 1024 * 1024 * 4 / 3) + 4) throw new Error("Datei größer als " + MAX_UPLOAD_MB + " MB.");
  var bytes = Utilities.base64Decode(p.data);
  if (bytes.length > MAX_UPLOAD_MB * 1024 * 1024) throw new Error("Datei größer als " + MAX_UPLOAD_MB + " MB.");
  var name = String(p.name || "Upload").replace(/[\/\\\u0000-\u001f]/g, " ").trim().slice(0, 150) || "Upload";
  // Den Dateityp meldet der Browser. Nur ein formal gültiger, einfacher MIME-Typ wird übernommen;
  // Google-eigene Typen (application/vnd.google-apps.*) lassen sich so nicht vortäuschen.
  var mime = String(p.mimeType || "").toLowerCase();
  if (!/^[a-z0-9][a-z0-9.+-]{0,63}\/[a-z0-9][a-z0-9.+-]{0,127}$/.test(mime) || mime.indexOf("application/vnd.google-apps.") === 0) {
    mime = "application/octet-stream";
  }
  var blob = Utilities.newBlob(bytes, mime, name);
  return dateiInfo_(getPosteingang_().createFile(blob));
}

/** Gemini-Vorschlag für eine Datei im Posteingang. Ändert nichts. */
function analysiereDatei_(fileId) {
  var file = posteingangDatei_(fileId);
  var e = analysiere_(file);
  var K = konfig_(), ziel = e.zielordner, hinweis = "";
  if (!hatZiel_(ziel)) { hinweis = "Unbekanntes Ziel „" + ziel + "“"; ziel = K.zuPruefen; }
  else if (!(e.konfidenz >= MIN_KONFIDENZ) && ziel !== K.zuPruefen) {
    hinweis = "Unsicher – Gemini hätte „" + ziel + "“ gewählt";
    ziel = K.zuPruefen;
  }
  return {
    id: file.getId(),
    dateiname: baueDateiname_(e.dateiname, file.getName(), file.getMimeType()),
    ziel: ziel, konfidenz: e.konfidenz, begruendung: e.begruendung || "", hinweis: hinweis
  };
}

/** Benennt um und verschiebt. p = { id, dateiname, ziel, konfidenz?, begruendung? } */
function uebernehmeDatei_(p) {
  var file = posteingangDatei_(p && p.id);
  if (!hatZiel_(p.ziel)) throw new Error("Ungültiger Zielordner.");
  var alt = file.getName();
  var ordner = getZielordner_(p.ziel);
  var neu = eindeutigerName_(ordner, baueDateiname_(p.dateiname, alt, file.getMimeType()), file.getId());
  file.setName(neu);
  file.moveTo(ordner);
  protokoll_(getProtokoll_(), alt, neu, p.ziel, p.konfidenz === undefined ? "" : p.konfidenz,
             String(p.begruendung || "").slice(0, 300), file.getUrl());
  return { name: neu, url: file.getUrl(), ordnerUrl: ordner.getUrl(), ziel: p.ziel };
}

// =========================================================================
// KERN
// =========================================================================

/** Holt eine Datei und stellt sicher, dass sie im Posteingang liegt. */
function posteingangDatei_(fileId) {
  var file;
  try { file = DriveApp.getFileById(String(fileId)); } catch (e) { throw new Error("Datei nicht gefunden."); }
  var inboxId = getPosteingang_().getId(), drin = false, p = file.getParents();
  while (p.hasNext()) if (p.next().getId() === inboxId) drin = true;
  if (!drin) throw new Error("Die Datei liegt nicht mehr im Posteingang.");
  return file;
}

function dateiInfo_(file) {
  return { id: file.getId(), name: file.getName(), mimeType: file.getMimeType(),
           url: file.getUrl(), groesse: file.getSize(), erstellt: file.getDateCreated().getTime() };
}

/** Fragt Gemini nach Name und Zielordner. Liefert { dateiname, zielordner, konfidenz, begruendung }. */
function analysiere_(file) {
  var teil = inhaltFuerGemini_(file);
  var kontext = "Originaler Dateiname: " + file.getName() +
    "\nDateityp: " + file.getMimeType() +
    "\nHochgeladen am: " + Utilities.formatDate(file.getDateCreated(), Session.getScriptTimeZone(), "yyyy-MM-dd") +
    (teil ? "" : "\nHinweis: Der Inhalt liegt nicht vor – entscheide nur anhand des Dateinamens und sei vorsichtig.");
  var parts = teil ? [teil, { text: kontext }] : [{ text: kontext }];
  return gemini_(parts);
}

/** Bereitet den Dateiinhalt als inlineData auf (PDF, Bild, Text, Google-Dokumente als PDF). */
function inhaltFuerGemini_(file) {
  var mime = file.getMimeType();
  var blob;
  if (mime === MimeType.GOOGLE_DOCS || mime === MimeType.GOOGLE_SHEETS || mime === MimeType.GOOGLE_SLIDES) {
    blob = file.getAs(MimeType.PDF);
  } else if (mime === MimeType.PDF || /^image\/(png|jpeg|webp|heic|heif)$/.test(mime) ||
             /^text\//.test(mime) || mime === "application/json") {
    if (file.getSize() > MAX_INLINE_MB * 1024 * 1024) return null;
    blob = file.getBlob();
  } else {
    return null;   // Word, Excel, Videos, ZIP …: nur über den Dateinamen
  }
  if (blob.getBytes().length > MAX_INLINE_MB * 1024 * 1024) return null;
  var m = blob.getContentType();
  if (/^text\//.test(m) || m === "application/json") m = "text/plain";
  return { inlineData: { mimeType: m, data: Utilities.base64Encode(blob.getBytes()) } };
}

function gemini_(parts) {
  var props = PropertiesService.getScriptProperties();
  var key = props.getProperty("GEMINI_API_KEY");
  if (!key) throw new Error("Skripteigenschaft GEMINI_API_KEY fehlt");
  var modell = props.getProperty("GEMINI_MODEL") || GEMINI_MODELL_STANDARD;
  var url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(modell) + ":generateContent";

  var body = {
    systemInstruction: { parts: [{ text: systemPrompt_() }] },
    contents: [{ role: "user", parts: parts }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        properties: {
          dateiname:   { type: "STRING", description: "Neuer Dateiname OHNE Endung" },
          zielordner:  { type: "STRING", enum: Object.keys(konfig_().ziele) },
          konfidenz:   { type: "NUMBER", description: "0 bis 1" },
          begruendung: { type: "STRING", description: "ein kurzer Satz" }
        },
        required: ["dateiname", "zielordner", "konfidenz", "begruendung"]
      }
    }
  };
  var res = UrlFetchApp.fetch(url, {
    method: "post", contentType: "application/json", muteHttpExceptions: true,
    headers: { "x-goog-api-key": key }, payload: JSON.stringify(body)
  });
  var code = res.getResponseCode();
  // Details nur ins Ausführungsprotokoll (Apps Script → Ausführungen), zur Oberfläche nur eine kurze Meldung.
  if (code !== 200) {
    console.error("Gemini HTTP " + code + ": " + res.getContentText().slice(0, 1000));
    throw new Error(code === 429 ? "Gemini ist gerade ausgelastet. Bitte gleich noch einmal versuchen."
                                 : "Gemini-Anfrage fehlgeschlagen (HTTP " + code + "). Details im Ausführungsprotokoll.");
  }
  var data;
  try { data = JSON.parse(res.getContentText()); } catch (err) { data = null; }
  var text = data && data.candidates && data.candidates[0] && data.candidates[0].content &&
             data.candidates[0].content.parts && data.candidates[0].content.parts[0] && data.candidates[0].content.parts[0].text;
  if (!text) {
    console.error("Gemini ohne Antwort: " + res.getContentText().slice(0, 1000));
    throw new Error("Gemini lieferte keine Antwort. Details im Ausführungsprotokoll.");
  }
  // Die Antwort ist fremd beeinflussbar (Prompt-Injection im Dokument): nur erwartete Felder und Typen übernehmen.
  var roh;
  try { roh = JSON.parse(text); } catch (err) { throw new Error("Gemini lieferte kein gültiges JSON."); }
  var konf = Number(roh && roh.konfidenz);
  if (!isFinite(konf)) konf = 0;
  return {
    dateiname:   String((roh && roh.dateiname) || "").slice(0, 200),
    zielordner:  String((roh && roh.zielordner) || ""),
    konfidenz:   Math.round(Math.min(1, Math.max(0, konf)) * 100) / 100,
    begruendung: String((roh && roh.begruendung) || "").slice(0, 300)
  };
}

function systemPrompt_() {
  var K = konfig_();
  var ziele = Object.keys(K.ziele).map(function (k) { return "- " + k + ": " + K.ziele[k]; }).join("\n");
  var absender = K.absenderBeispiele.map(function (a) { return "„" + a + "“"; }).join(", ");
  return [
    "Du sortierst Dokumente in einer persönlichen Google-Drive-Ablage. Lies das Dokument und gib einen neuen Dateinamen und einen Zielordner zurück.",
    "",
    "NAMENSSCHEMA (Teile mit Leerzeichen–Halbgeviertstrich–Leerzeichen „ – “ trennen):",
    "  JJJJ-MM-TT – Absender – Dokumentart Detail (Zusatz)",
    "- Datum = Dokumentdatum (Rechnungs-, Bon-, Briefdatum), NICHT das Upload-Datum. Ist nur Monat/Jahr bekannt: JJJJ-MM bzw. JJJJ. Ohne erkennbares Datum: Datum weglassen.",
    "- Absender = kurzer, gebräuchlicher Firmen-/Organisationsname (z. B. " + absender + "). Bei Marktplätzen Händler (Plattform), z. B. „Händler (eBay)“.",
    "- Dokumentart auf Deutsch (Rechnung, Kassenbon, Kontoauszug, Mahnung, Gutschrift, Vertrag, Bescheinigung, Ausschreibung …), danach optional ein knappes Detail (Produkt, Zeitraum, Nummer).",
    "- Zusatz in Klammern nur für Status wie (signiert), (unsigniert), (vertraulich), (v2).",
    "- Bücher/E-Books/Infomaterial ohne Datum: „Buch – Autor – Titel“, „E-Book – Anbieter – Titel“, „Reiseführer – Titel“.",
    "- Keine Endung, keine Zeichen / \\ : * ? \" < > |, höchstens ca. 100 Zeichen.",
    "",
    "BEISPIELE:"
  ].concat(K.beispiele, [
    "",
    "ZIELORDNER (genau einen Schlüssel wählen):",
    ziele,
    "",
    "konfidenz: wie sicher du beim Zielordner UND beim Namen bist (0–1). Ist der Inhalt unlesbar oder unklar, wähle „" + K.zuPruefen + "“ und eine niedrige Konfidenz."
  ]).join("\n");
}

// =========================================================================
// HILFSFUNKTIONEN
// =========================================================================

/** Bereinigt den Vorschlag und hängt die ursprüngliche Endung an (Google-Dokumente haben keine). */
function baueDateiname_(vorschlag, alterName, mime) {
  var basis = String(vorschlag || "").replace(/[\/\\:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+-\s+/g, " – ").replace(/\s{2,}/g, " ").trim();
  var ext = (mime && mime.indexOf("application/vnd.google-apps.") === 0) ? "" : endung_(alterName);
  basis = basis.replace(/\.(pdf|jpe?g|png|heic|heif|webp|gif|txt|csv|docx?|xlsx?|pptx?|odt|ods|zip|mp4|mov)$/i, "").trim();
  basis = basis.replace(/[ .–-]+$/, "").slice(0, 120).trim();
  if (!basis) basis = alterName.slice(0, alterName.length - ext.length) || "Unbenannt";
  return basis + ext;
}

function endung_(name) {
  var m = /(\.[A-Za-z0-9]{1,5})$/.exec(name || "");
  return m ? m[1].toLowerCase() : "";
}

/** Hängt „ (2)“, „ (3)“ … an, wenn es den Namen im Zielordner schon gibt. */
function eindeutigerName_(ordner, name, eigeneId) {
  var ext = endung_(name), basis = ext ? name.slice(0, -ext.length) : name;
  var kandidat = name, n = 2;
  while (existiert_(ordner, kandidat, eigeneId)) kandidat = basis + " (" + (n++) + ")" + ext;
  return kandidat;
}

function existiert_(ordner, name, eigeneId) {
  var it = ordner.getFilesByName(name);
  while (it.hasNext()) if (it.next().getId() !== eigeneId) return true;
  return false;
}

function getZielordner_(ziel) {
  var teile = ziel.split("/");
  var id = konfig_().hauptordner[teile[0]];
  var ordner;
  if (id) ordner = DriveApp.getFolderById(id);
  else {
    var root = DriveApp.getRootFolder(), it = root.getFoldersByName(teile[0]);
    ordner = it.hasNext() ? it.next() : root.createFolder(teile[0]);
  }
  for (var i = 1; i < teile.length; i++) {
    var sub = ordner.getFoldersByName(teile[i]);
    ordner = sub.hasNext() ? sub.next() : ordner.createFolder(teile[i]);
  }
  return ordner;
}

function getPosteingang_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty("POSTEINGANG_ID");
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* gelöscht → neu suchen */ } }
  var root = DriveApp.getRootFolder();
  var it = root.getFoldersByName(POSTEINGANG_NAME);
  var f = it.hasNext() ? it.next() : root.createFolder(POSTEINGANG_NAME);
  props.setProperty("POSTEINGANG_ID", f.getId());
  return f;
}

function getProtokoll_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty("PROTOKOLL_ID");
  if (id) { try { return SpreadsheetApp.openById(id).getSheets()[0]; } catch (e) { /* neu anlegen */ } }
  var ss = SpreadsheetApp.create(PROTOKOLL_NAME);
  var sh = ss.getSheets()[0];
  sh.setName("Protokoll");
  sh.appendRow(["Zeit", "Alter Name", "Neuer Name", "Zielordner", "Konfidenz", "Begründung", "Datei"]);
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, 7).setFontWeight("bold");
  props.setProperty("PROTOKOLL_ID", ss.getId());
  return sh;
}

function protokoll_(sheet, alt, neu, ziel, konfidenz, grund, url) {
  // Dateinamen und Begründung stammen aus fremden Dokumenten bzw. von Gemini. Text, der mit = + - @
  // (oder Tab/Zeilenumbruch) beginnt, würde Sheets als Formel ausführen (z. B. =IMAGE("https://…"&B2)).
  var konf = (konfidenz === "" || konfidenz == null || !isFinite(Number(konfidenz))) ? "" : Number(konfidenz);
  sheet.appendRow([new Date(), alsText_(alt), alsText_(neu), alsText_(ziel), konf, alsText_(grund), alsText_(url)]);
}

/** Macht aus beliebigem Text einen Zellwert, den Sheets nie als Formel liest. */
function alsText_(s) {
  s = String(s == null ? "" : s);
  return /^[=+\-@\t\r\n]/.test(s) ? "'" + s : s;
}

/** Nur eigene Schlüssel des Objekts zählen („constructor“, „__proto__“ usw. nicht). */
function hatZiel_(ziel) {
  return typeof ziel === "string" && Object.prototype.hasOwnProperty.call(konfig_().ziele, ziel);
}
