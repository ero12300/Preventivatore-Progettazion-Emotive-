import { cert, getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";

const source = {
  provider: "airtable-ui",
  baseId: "appdcjcuFRV9Bx41N",
  tableId: "tblHKASIDUkJ69y9a",
  viewId: "viwN7Qe0qG6ekRsnF",
};

const rows = [
  ["✨ 𝐓𝐄𝐑𝐑𝐀𝐑𝐀𝐌𝐄 ✨", "𝐄𝐬𝐬𝐞𝐧𝐳𝐚 𝐕𝐢𝐭𝐢𝐯𝐢𝐧𝐢𝐜𝐨-𝐌𝐚𝐭𝐞𝐫𝐢𝐜𝐚", "L'eleganza del bere contemporaneo nasce da un ritorno alle origini. Al centro dello spazio, un bancone monolitico in cemento pigmentato terracotta emerge come un altare primordiale, sospeso su un basamento rientrante in rame fiammato che cattura bagliori radenti."],
  ["✨ 𝐀𝐔𝐑𝐔𝐌 𝐆𝐑𝐀𝐘 ✨", "𝐋’Alchimia dell’Essenziale", "Non è solo un luogo; è una dichiarazione di intenti. Nel cuore pulsante del design modern minimal, dove le sfumature profonde del grigio antracite incontrano i riflessi vibranti dell’oro, nasce un’esperienza di lusso sospeso."],
  ["✧ 𝐍𝐎𝐈𝐑-𝐃𝐎𝐑𝐄́ 𝐒𝐔𝐒𝐇𝐈 𝐀𝐓𝐄𝐋𝐈𝐄𝐑 ✧", "𝐋’𝐚𝐫𝐭𝐞 𝐝𝐞𝐥𝐥’𝐞𝐬𝐬𝐞𝐧𝐳𝐢𝐚𝐥𝐞, 𝐢𝐥 𝐫𝐢𝐠𝐨𝐫𝐞 𝐝𝐞𝐥 𝐥𝐮𝐬𝐬𝐨", "Un blocco scultoreo di Marmo Nero Saharan emerge dall'oscurità, solcato da venature d’oro che danzano tra i riflessi dell’Ottone Spazzolato."],
  ["✧ 𝐊𝐎𝐃𝐀𝐌𝐀 𝐑𝐀𝐌𝐄𝐍 ✧", "𝐋’𝐚𝐫𝐜𝐡𝐢𝐭𝐞𝐭𝐭𝐮𝐫𝐚 𝐝𝐞𝐥 𝐬𝐢𝐥𝐞𝐧𝐳𝐢𝐨, 𝐥’𝐚𝐫𝐭𝐞 𝐝𝐞𝐥 𝐆𝐢𝐚𝐩𝐩𝐨𝐧𝐞.", "Varcare la soglia di Kodama Ramen significa immergersi in un santuario sensoriale dove l’estetica Zen incontra il design biofilo."],
  ["✧ 𝐒𝐈𝐋𝐕𝐄𝐒𝐓𝐑𝐄 ✧", "𝐋'alchimia perfetta tra natura e design contemporaneo.", "Un’oasi di quiete dove la materia organica dialoga con la profondità ancestrale del Verde Bosco. Il DNA mediterraneo si spoglia del superfluo per vestirsi di geometrie pure e materiali nobili."],
  ["𝐂𝐎𝐍𝐂𝐑𝐄𝐓𝐄 𝐂𝐋𝐔𝐁 | 𝐁𝐚𝐫𝐛𝐞𝐫 & 𝐈𝐝𝐞𝐧𝐭𝐢𝐭𝐲", "✧ 𝐈𝐥 𝐂𝐥𝐮𝐛 𝐔𝐫𝐛𝐚𝐧𝐨 𝐝𝐞𝐥𝐥’𝐈𝐝𝐞𝐧𝐭𝐢𝐭𝐚̀ 𝐌𝐚𝐬𝐜𝐡𝐢𝐥𝐞 ✧", "Qui il taglio non è un servizio. È affermazione."],
  ["✧ 𝐄𝐒𝐒𝐄𝐍𝐙𝐀 𝐌𝐀𝐓𝐄𝐑𝐈𝐂𝐀 ✧", "𝐋'𝐚𝐫𝐭𝐢𝐠𝐢𝐚𝐧𝐚𝐥𝐢𝐭𝐚̀ si fa arte, l'eccellenza diventa design.", "Un altare in Marmo Calacatta dalle venature dinamiche si fonde con il calore tattile del Noce Canaletto cannettato."],
  ["✧ 𝐓𝐇𝐄 𝐒𝐓𝐀𝐆𝐄 𝐆𝐎𝐔𝐑𝐌𝐄𝐓 ✧", "𝐋'𝐚𝐝𝐫𝐞𝐧𝐚𝐥𝐢𝐧𝐚 del rock si fonde con l'eccellenza gourmet.", "Il palcoscenico del design: Marmo Nero Marquina su una base di metallo Turchese, per un codice di lusso irriverente."],
  ["✧ 𝐀𝐋-𝐙𝐀𝐇𝐑𝐀 𝐋𝐔𝐗𝐔𝐑𝐘 𝐁𝐀𝐊𝐄𝐑𝐘 ✧", "𝐋’𝐞𝐬𝐬𝐞𝐧𝐳𝐚 del design incontra la perfezione dell’arte bianca.", "L’architettura del gusto: un bancone in marmo Calacatta Oro emerge come un monolito geometrico, sospeso su una lama di luce dorata."],
];

function slug(value) {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
}

function init() {
  if (getApps().length) return getApps()[0];
  return initializeApp({ credential: cert({
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: String(process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n"),
  }), storageBucket: process.env.FIREBASE_STORAGE_BUCKET });
}

const db = getFirestore(init());
const batch = db.batch();
for (const [index, [name, subtitle, description]] of rows.entries()) {
  const ref = db.collection("emotive_showcase_projects").doc(slug(name));
  batch.set(ref, {
    "Nome Progetto": name,
    "Titolo Format": subtitle,
    "Descrizione": description,
    // Do not overwrite media restored by sync-format-media-to-firebase.mjs.
    "Stato": "Disponibile",
    "Tipologia": [],
    "Link Social Media": null,
    sortOrder: index,
    source,
    sourceSyncedAt: new Date().toISOString(),
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
}
await batch.commit();
console.log(JSON.stringify({ ok: true, collection: "emotive_showcase_projects", sourceTable: "FORMAT", count: rows.length, imageAssets: 0 }));
