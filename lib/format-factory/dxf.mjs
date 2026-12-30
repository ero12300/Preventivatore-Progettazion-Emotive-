// EMOTIVE Format Factory — parametric CAD/DXF library (ASCII DXF R12).
// Every drawing is an ORIGINAL parametric study (target di studio), not a survey
// and not a copy of third-party drawings. Text notes state this explicitly.
const fmt = (n) => {
  const v = Math.round(Number(n) * 1000) / 1000;
  return Number.isFinite(v) ? String(v) : "0";
};
const escText = (s) => String(s || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7E]/g, " ").slice(0, 120);

export const DEFAULT_CAD_PARAMS = {
  moduloMm: 400,                // D01 ritmo modulare 300-500 mm (target)
  altezzaBancoMm: 1100,         // D02 piano cliente 1050-1150 mm (target)
  altezzaOperativaMm: 900,      // D02 piano operativo ~900 mm (target)
  profonditaBancoMm: 650,       // D02 profondita da verificare (target)
  sviluppoBanconeMm: 4000,      // sviluppo lineare banco
  moduliRetrobanco: 3,          // D03 tre moduli di studio
  arcoCentraleMm: 1200,         // D03 arco centrale piu ampio
  arcoLateraleMm: 900,          // D03 archi laterali
  altezzaRetrobancoMm: 2200,    // D03 altezza di studio
  ripianiMm: [1000, 1400, 1800],
  pancaModuloMm: 1000,          // D04 modulo panca
  altezzaSedutaMm: 450,         // D04 seduta ~450 mm (target)
  altezzaSchienaleMm: 1000,     // D04 schienale
  passoCanaliMm: 120,           // D04 cuciture verticali ripetute
  tavoloMm: 600,                // D05 piano campione 60x60 cm
  corniceMm: 60,                // D05 cornice noce
  colonnaMm: 500,               // D06 colonna/arco
  altezzaColonnaMm: 2600,       // D06 altezza di studio
  ledSegmenti: 4,               // D07 segmenti strip
};

function layerNames() {
  return ["AMBRA_GEOM", "AMBRA_QUOTE", "AMBRA_NOTE"];
}

function makeCollector(detailId, params) {
  const entities = [];
  const add = (e) => entities.push(e);
  const line = (x1, y1, x2, y2, layer = "AMBRA_GEOM") => add({ type: "LINE", layer, x1, y1, x2, y2 });
  const rect = (x, y, w, h, layer = "AMBRA_GEOM") => {
    line(x, y, x + w, y, layer); line(x + w, y, x + w, y + h, layer);
    line(x + w, y + h, x, y + h, layer); line(x, y + h, x, y, layer);
  };
  const poly = (pts, layer = "AMBRA_GEOM") => {
    for (let i = 1; i < pts.length; i++) line(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], layer);
  };
  const circle = (cx, cy, r, layer = "AMBRA_GEOM") => add({ type: "CIRCLE", layer, cx, cy, r });
  const arc = (cx, cy, r, startDeg, endDeg, layer = "AMBRA_GEOM") => add({ type: "ARC", layer, cx, cy, r, startDeg, endDeg });
  const text = (x, y, height, value, layer = "AMBRA_QUOTE") => add({ type: "TEXT", layer, x, y, height, value: escText(value) });
  return { entities, line, rect, poly, circle, arc, text, detailId, params };
}

function note(c, textValue, yOffset = 0) {
  c.text(0, -260 - yOffset, 45, "TARGET DI STUDIO - VERIFICARE SU RILIEVO REALE - NON E' UN PROGETTO ESECUTIVO", "AMBRA_NOTE");
  c.text(0, -330 - yOffset, 45, textValue, "AMBRA_NOTE");
}

function d01(p) {
  const c = makeCollector("D01", p);
  const w = p.moduloMm, h = p.altezzaBancoMm;
  const modules = Math.max(1, Math.min(6, Math.round(p.moduliRetrobanco)));
  for (let m = 0; m < modules; m++) {
    const ox = m * (w + 20);
    c.rect(ox, 0, w, h);
    c.rect(ox + 40, 40, w - 80, h - 120);            // vano tecnico / diffusore
    c.rect(ox + 40, 0, w - 80, 40);                  // zoccolo
    for (let band = 0; band < 3; band++) {           // motivo curvilineo originale AMBRA
      const pts = [];
      for (let i = 0; i <= 24; i++) {
        const x = ox + 60 + (i / 24) * (w - 120);
        const y = 180 + band * 240 + 70 * Math.sin((i / 24) * Math.PI * 2 + band * 0.9);
        pts.push([x, y]);
      }
      c.poly(pts);
    }
    c.line(ox + 60, h - 80, ox + w - 60, h - 80);    // strip LED schermata
    c.text(ox + 10, h + 60, 40, `MODULO ${m + 1} - L=${w} (STUDIO) - H=${h}`);
  }
  c.text(0, -80, 55, `D01 - MODULO FRONTALE RETROILLUMINATO - ${modules} MODULI`);
  c.text(0, -160, 40, "STRATIGRAFIA: TELAIO > SUPPORTO > VANO LED > DIFFUSORE > FINITURA LEGNO > BORDO/ZOCCOLO");
  note(c, "SEZIONE 1:5 E ANGOLO 1:2 DA SVILUPPARE IN ESECUTIVO; CAMPIONE 1:1 UN MODULO");
  return c;
}

function d02(p) {
  const c = makeCollector("D02", p);
  const L = p.sviluppoBanconeMm, D = p.profonditaBancoMm, H = p.altezzaBancoMm, O = p.altezzaOperativaMm;
  // Plan
  c.rect(0, 0, L, D);
  const joint = 1200; // modulo trasportabile indicativo di studio
  for (let x = joint; x < L; x += joint) c.line(x, 0, x, D);
  c.text(0, D + 60, 50, `D02 - PIANTA BANCO - SVILUPPO ${L} x PROFONDITA ${D} (STUDIO)`);
  c.text(0, D + 130, 38, "MODULI TRASPORTABILI INDICATIVI 1200 - GIUNTI LONTANO DA ZONE ACQUA");
  // Section below
  const y0 = -(D + 500);
  c.rect(0, y0, L, H);
  c.rect(0, y0, L, 100);                  // zoccolo removibile
  c.line(0, y0 + O, L, y0 + O);           // piano operativo inox
  c.line(0, y0 + H, L, y0 + H);           // piano cliente
  c.rect(0, y0 + H, L, 30);               // top
  c.text(0, y0 + O + 30, 38, `PIANO OPERATIVO ~${O} (target) - INOX`);
  c.text(0, y0 + H + 70, 38, `PIANO CLIENTE ${H} (target 1050-1150)`);
  c.text(0, y0 - 80, 38, "SEZIONE - PREVEDERE GOCCIOLATOI, RISVOLTI, VASCHE, VENTILAZIONE FRIGORIFERI, ISPEZIONE SIFONI");
  note(c, "PREDISPORRE SCHEDA IMPIANTI: ACQUA, SCARICO, PRESE, POTENZE, VENTILAZIONE MACCHINE", D + 900);
  return c;
}

function d03(p) {
  const c = makeCollector("D03", p);
  const H = p.altezzaRetrobancoMm;
  const widths = [];
  const side = p.arcoLateraleMm;
  const count = Math.max(1, Math.min(6, Math.round(p.moduliRetrobanco)));
  if (count === 1) widths.push(p.arcoCentraleMm);
  else {
    const sides = Math.floor((count - 1) / 2);
    for (let i = 0; i < sides; i++) widths.push(side);
    if (count % 2 === 1) widths.push(p.arcoCentraleMm);
    for (let i = 0; i < sides; i++) widths.push(side);
  }
  let ox = 0;
  widths.forEach((w, idx) => {
    c.rect(ox, 0, w, H);
    const r = w * 0.38;
    const cx = ox + w / 2, cy = H - 80 - r;
    c.arc(cx, cy, r, 0, 180);                       // arco luminoso
    c.line(cx - r, cy, cx - r, 150);                // spalle arco
    c.line(cx + r, cy, cx + r, 150);
    for (const shelfY of p.ripianiMm) if (shelfY < cy - r * 0.2) c.line(ox + 25, shelfY, ox + w - 25, shelfY);
    c.text(ox + 10, H + 60, 40, `MODULO ${idx + 1} - L=${w} - ARCO LUMINOSO`);
    ox += w + 30;
  });
  c.text(0, -80, 55, `D03 - RETROBANCO AD ARCHI - ${count} MODULI DI STUDIO - H=${H}`);
  c.text(0, -155, 38, "PANNELLO TRASLUCIDO RETROILLUMINATO DEDICATO (NON SOSTITUIBILE CON LAMINATO EGGER)");
  c.text(0, -215, 38, "RIPIANI CON PORTATA VERIFICATA - FISSAGGI E TRATTENIMENTO BOTTIGLIE - INSEGNA REMOVIBILE");
  note(c, "CAMPIONE 1:1 PANNELLO ILLUMINABILE: UNIFORMITA LUCE, TEMPERATURA, VENA, OMBRE");
  return c;
}

function d04(p) {
  const c = makeCollector("D04", p);
  const W = p.pancaModuloMm, seat = p.altezzaSedutaMm, back = p.altezzaSchienaleMm;
  c.rect(0, 0, W, back);                               // profilo panca
  c.rect(0, 0, W, 100);                                // base ispezionabile
  c.rect(0, 100, W, seat - 100);                       // imbottitura sedile
  c.rect(0, seat, W, back - seat);                     // schienale
  for (let x = p.passoCanaliMm; x < W; x += p.passoCanaliMm) c.line(x, seat, x, back); // canalettatura
  for (let x = 50; x < W; x += 100) c.circle(x, seat - 25, 10);                          // borchie ottone
  c.text(0, back + 60, 45, `D04 - PANCA CANALETTATA - MODULO ${W} - SEDUTA ~${seat} - SCHIENALE ${back}`);
  c.text(0, back + 125, 36, "CUCITURE VERTICALI RIPETUTE - TESSUTO CONTRACT BORDEAUX - BORCHIE OTTONE");
  note(c, "MOCKUP ERGONOMICO OBBLIGATORIO: PROFONDITA, INCLINAZIONE E DISTANZA TAVOLO DA VERIFICARE");
  return c;
}

function d05(p) {
  const c = makeCollector("D05", p);
  const T = p.tavoloMm, fr = p.corniceMm;
  c.rect(0, 0, T, T);                      // piano
  c.rect(fr, fr, T - 2 * fr, T - 2 * fr);  // specchio interno / cornice noce
  c.circle(T / 2, T / 2, Math.min(T * 0.33, 200)); // basamento nero
  c.line(T / 2 - 60, T / 2, T / 2 + 60, T / 2);
  c.line(T / 2, T / 2 - 60, T / 2, T / 2 + 60);
  c.text(0, T + 60, 45, `D05 - TAVOLO MIELE - PIANO ${T} x ${T} - CORNICE NOCE ${fr}`);
  c.text(0, T + 125, 36, "ANGOLI PROTETTI - BASAMENTO NERO ANTIRIBALTAMENTO - TEST MACCHIE/CALORE");
  // bordo section
  const sy = -220;
  c.rect(0, sy, T, 30);
  c.rect(0, sy - 40, T, 40);
  c.text(0, sy - 120, 36, "SEZIONE BORDO: FINITURA SUPERIORE + CORNICE + SOTTOFONDO STABILE");
  note(c, "SUPERFICIE NON POROSA PROTETTA - CAMPIONE 60x60 DA APPROVARE PRIMA DELLA PRODUZIONE", 260);
  return c;
}

function d06(p) {
  const c = makeCollector("D06", p);
  const W = p.colonnaMm, H = p.altezzaColonnaMm;
  c.rect(0, 0, W, H);
  c.rect(-W * 0.15, 0, W * 1.3, 120);
  c.arc(W / 2, H, W / 2, 0, 180);
  c.line(W / 2 - W / 2, H, W / 2 - W / 2, H - 200);
  c.line(W / 2 + W / 2, H, W / 2 + W / 2, H - 200);
  c.text(0, H + 160, 45, `D06 - ARCO/COLONNA CHIARA - LARGHEZZA ${W} - H=${H} (STUDIO)`);
  c.text(0, H + 95, 36, "RILIEVO ARCHI, COLONNE, INFISSI E SOGLIE PRIMA DI QUALSIASI INTERVENTO");
  note(c, "NESSUN INTERVENTO STRUTTURALE SENZA PROGETTAZIONE E APPROVAZIONI - SPECCHI SOLO DOPO VERIFICA SPECIALISTA");
  return c;
}

function d07(p) {
  const c = makeCollector("D07", p);
  const L = p.sviluppoBanconeMm;
  const segs = Math.max(1, Math.min(24, Math.round(p.ledSegmenti)));
  c.rect(0, 0, L, 180);                                                // banco schematico
  for (let i = 0; i < segs; i++) {
    const x1 = (i * L) / segs + 20, x2 = ((i + 1) * L) / segs - 20;
    c.line(x1, 200, x2, 200);                                          // strip LED fronte
    c.line(x1, 240, x2, 240);                                          // strip LED retro/retrobar
    c.text(x1 + 10, 280, 30, `SEG ${i + 1}`);
  }
  c.rect(L + 120, 0, 320, 220);                                        // driver
  c.text(L + 140, 240, 32, "DRIVER");
  c.circle(L + 420, 110, 70);                                          // dimmer
  c.text(L + 470, 190, 32, "DIMMER");
  c.line(L, 90, L + 120, 90);
  c.line(L + 320, 110, L + 350, 110);
  c.text(0, 380, 48, `D07 - SCHEMA LUCE DI PRINCIPIO - SVILUPPO ${L} - ${segs} SEGMENTI`);
  c.text(0, 320, 36, "2700 K - CRI >= 90 obiettivo - DIMMER SEPARATI BANCO / RETROBANCO / SALA / SERVIZIO");
  note(c, "SCHEMA DI PRINCIPIO: NON E' PROGETTO ELETTRICO. CIRCUITI, SEZIONI E PROTEZIONI DA ELETTRICISTA ABILITATO");
  return c;
}

const BUILDERS = { D01: d01, D02: d02, D03: d03, D04: d04, D05: d05, D06: d06, D07: d07 };

export const DETAIL_META = [
  { id: "D01", title: "Modulo frontale retroilluminato", file: "D01-modulo-frontale.dxf" },
  { id: "D02", title: "Banco bar e piano", file: "D02-banco-bar-piano.dxf" },
  { id: "D03", title: "Retrobanco ad archi", file: "D03-retrobanco-archi.dxf" },
  { id: "D04", title: "Panca canalettata e sedute", file: "D04-panca-canalettata.dxf" },
  { id: "D05", title: "Tavolo miele", file: "D05-tavolo-miele.dxf" },
  { id: "D06", title: "Pareti, archi e colonne", file: "D06-pareti-archi.dxf" },
  { id: "D07", title: "Illuminazione e atmosfera", file: "D07-illuminazione.dxf" },
];

export function normalizeCadParams(raw = {}) {
  const out = { ...DEFAULT_CAD_PARAMS };
  for (const key of Object.keys(DEFAULT_CAD_PARAMS)) {
    if (raw[key] === undefined || raw[key] === null || raw[key] === "") continue;
    const n = Number(raw[key]);
    if (Number.isFinite(n) && n > 0) out[key] = n;
  }
  if (Array.isArray(raw.ripianiMm)) {
    const arr = raw.ripianiMm.map(Number).filter(n => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
    if (arr.length) out.ripianiMm = arr;
  }
  return out;
}

export function buildDetail(detailId, rawParams = {}) {
  const id = String(detailId || "").toUpperCase();
  const builder = BUILDERS[id];
  if (!builder) throw new Error("Dettaglio CAD non valido: " + detailId);
  const params = normalizeCadParams(rawParams);
  const c = builder(params);
  const meta = DETAIL_META.find(d => d.id === id);
  return { detailId: id, title: meta.title, file: meta.file, layers: layerNames(), params, entities: c.entities, entityCount: c.entities.length };
}

function entityToDxf(e) {
  const base = (type) => `0\n${type}\n8\n${e.layer}\n`;
  if (e.type === "LINE") return base("LINE") + `10\n${fmt(e.x1)}\n20\n${fmt(e.y1)}\n30\n0\n11\n${fmt(e.x2)}\n21\n${fmt(e.y2)}\n31\n0\n`;
  if (e.type === "CIRCLE") return base("CIRCLE") + `10\n${fmt(e.cx)}\n20\n${fmt(e.cy)}\n30\n0\n40\n${fmt(e.r)}\n`;
  if (e.type === "ARC") return base("ARC") + `10\n${fmt(e.cx)}\n20\n${fmt(e.cy)}\n30\n0\n40\n${fmt(e.r)}\n50\n${fmt(e.startDeg)}\n51\n${fmt(e.endDeg)}\n`;
  if (e.type === "TEXT") return base("TEXT") + `10\n${fmt(e.x)}\n20\n${fmt(e.y)}\n30\n0\n40\n${fmt(e.height)}\n1\n${escText(e.value)}\n`;
  throw new Error("Entità DXF non supportata: " + e.type);
}

export function renderDxf(detail) {
  const layerRows = detail.layers.map((name, i) => `0\nLAYER\n2\n${name}\n70\n0\n62\n${[7, 3, 8][i] || 7}\n6\nCONTINUOUS\n`).join("");
  const header = `0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n`;
  const tables = `0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n70\n${detail.layers.length}\n${layerRows}0\nENDTAB\n0\nENDSEC\n`;
  const entities = detail.entities.map(entityToDxf).join("");
  const sections = `0\nSECTION\n2\nENTITIES\n${entities}0\nENDSEC\n0\nEOF\n`;
  return (header + tables + sections).replace(/\n/g, "\r\n");
}

export function generateCadLibrary(rawParams = {}) {
  return DETAIL_META.map(meta => {
    const detail = buildDetail(meta.id, rawParams);
    return { ...detail, dxf: renderDxf(detail) };
  });
}
