// Ajoute une commune : trouve les stations de mesure les plus proches et les écrit dans config/communes.json.
// Usage :  node scripts/ajouter-commune.mjs Nontron          (nom, code postal ou code INSEE)
//          node scripts/ajouter-commune.mjs 24100 --insee   si le nombre est à la fois un code INSEE et un code postal
//          node scripts/ajouter-commune.mjs 24311 --essai   montre le résultat sans rien écrire
// Une commune déjà suivie n'est jamais modifiée. Relire le résultat : il se corrige à la main dans le fichier.
import { readFile, writeFile } from 'node:fs/promises';

const RACINE = new URL('../', import.meta.url);
const HUBEAU = 'https://hubeau.eaufrance.fr/api';
const FICHIER = new URL('config/communes.json', RACINE);
// Distance maximale, en km : au-delà, la station ne dit plus rien de la commune.
const MAX = { riviere: 25, qualite: 10, nappe: 20, crues: 15 };

const demande = process.argv.slice(2).filter((a) => !a.startsWith('--')).join(' ');
const essai = process.argv.includes('--essai');
if (!demande) { console.error('Indiquez une commune (nom, code postal ou code INSEE)'); process.exit(1); }

async function interroger(url) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`HTTP ${r.status} sur ${new URL(url).host}`);
      return await r.json();
    } catch (e) { if (i === 3) throw e; await new Promise((ok) => setTimeout(ok, i * 1500)); }
  }
}
const ilYA = (jours) => new Date(Date.now() - jours * 864e5).toISOString().slice(0, 10);

// ---------- La commune ----------
const geo = (filtre) => interroger(`https://geo.api.gouv.fr/communes?${new URLSearchParams({ ...filtre, fields: 'code,nom,centre,departement,population' })}`);
let trouvees = [];
if (/^\d[\dAB]\d{3}$/.test(demande)) trouvees = [...await geo({ code: demande }), ...(process.argv.includes('--insee') ? [] : await geo({ codePostal: demande }))];
else {
  const simple = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();
  trouvees = (await geo({ nom: demande })).filter((c) => simple(c.nom) === simple(demande));
}
trouvees = [...new Map(trouvees.map((c) => [c.code, c])).values()];
if (trouvees.length !== 1) {
  console.error(trouvees.length ? 'Plusieurs communes correspondent. Relancez avec le code INSEE suivi de --insee :' : 'Commune introuvable');
  for (const c of trouvees) console.error(`  ${c.code}  ${c.nom} (${c.departement.nom})`);
  process.exit(1);
}
const commune = trouvees[0], [lon, lat] = commune.centre.coordinates;
const config = JSON.parse(await readFile(FICHIER, 'utf8'));
if (config[commune.code] && !essai) { console.log(`${commune.nom} (${commune.code}) est déjà suivie.`); process.exit(0); }

const distance = (x, y) => Math.hypot((x - lon) * 111.32 * Math.cos((lat * Math.PI) / 180), (y - lat) * 111.32);
const proches = (liste, x, y, max) => liste.map((s) => ({ ...s, km: Math.round(distance(s[x], s[y]) * 10) / 10 })).filter((s) => s.km <= max).sort((a, b) => a.km - b.km);
// Premier élément (du plus proche au plus lointain) qui passe le test
async function premier(liste, test) { for (const s of liste) if (await test(s)) return s; return null; }

// ---------- Rivières ----------
// « La Durance à Val-des-Prés [Les Alberts] - Station EDF » -> « La Durance à Val-des-Prés »
const propre = (t) => t.replace(/\s*\[[^\]]*\]/g, '').replace(/ - .*$/, '').replace(/\s+/g, ' ').trim();
const elabore = (code, grandeur, depuis) => interroger(`${HUBEAU}/v2/hydrometrie/obs_elab?${new URLSearchParams({ code_entite: code, grandeur_hydro_elab: grandeur, size: 5000, ...(depuis && { date_debut_obs_elab: depuis }) })}`);
const stations = proches((await interroger(`${HUBEAU}/v2/hydrometrie/referentiel/stations?longitude=${lon}&latitude=${lat}&distance=${MAX.riviere}&en_service=true&size=500`)).data, 'longitude_station', 'latitude_station', MAX.riviere);
// Débit : il faut au moins 15 ans d'historique pour dire ce qui est normal, et des mesures récentes.
const debit = await premier(stations, async (s) => {
  if (new Date().getFullYear() - Number(s.date_ouverture_station?.slice(0, 4) ?? 0) < 15) return false;
  const annees = new Set((await elabore(s.code_station, 'QmM')).data.map((m) => m.date_obs_elab.slice(0, 4)));
  return annees.size >= 15 && (await elabore(s.code_station, 'QmnJ', ilYA(10))).data.length > 0;
});
// Hauteur : de préférence une autre rivière que celle du débit, pour montrer deux cours d'eau.
const aHauteur = async (s) => (await elabore(s.code_station, 'HIXnJ', ilYA(60))).data.length >= 20;
const riviere = (s) => propre(s.libelle_station).split(/ (?:à|au|aux) /)[0];
const hauteur = await premier(stations.filter((s) => !debit || riviere(s) !== riviere(debit)), aHauteur) ?? await premier(stations, aHauteur);

// ---------- Qualité de l'eau : jusqu'à deux cours d'eau différents ----------
const qualite = [];
for (const s of proches((await interroger(`${HUBEAU}/v2/qualite_rivieres/station_pc?longitude=${lon}&latitude=${lat}&distance=${MAX.qualite}&size=500`)).data, 'longitude', 'latitude', MAX.qualite)) {
  if (qualite.length === 2) break;
  if (!s.nom_cours_eau || s.date_arret || qualite.some((q) => q.nom_cours_eau === s.nom_cours_eau)) continue;
  const a = (await interroger(`${HUBEAU}/v2/qualite_rivieres/analyse_pc?${new URLSearchParams({ code_station: s.code_station, code_parametre: '1311', date_debut_prelevement: ilYA(3 * 365), sort: 'desc', size: 200, fields: 'date_prelevement' })}`)).data;
  const jours = new Set(a.map((l) => l.date_prelevement.slice(0, 10)));
  if (jours.size >= 8 && [...jours].some((j) => j > ilYA(2 * 365))) qualite.push(s); // au moins 8 prélèvements en 3 ans (ils sont publiés avec environ un an de retard)
}

// ---------- Nappe ----------
const dLat = MAX.nappe / 111.32, dLon = dLat / Math.cos((lat * Math.PI) / 180);
const nappe = await premier(
  proches((await interroger(`${HUBEAU}/v1/niveaux_nappes/stations?bbox=${[lon - dLon, lat - dLat, lon + dLon, lat + dLat].map((v) => v.toFixed(4)).join(',')}&size=1000`)).data, 'x', 'y', MAX.nappe),
  (s) => s.date_fin_mesure > ilYA(60) && s.date_debut_mesure < ilYA(8 * 365) && s.nb_mesures_piezo >= 1000);

// ---------- Vigicrues : jusqu'à deux tronçons ----------
const carte = await interroger('https://www.vigicrues.gouv.fr/services/1/InfoVigiCru.geojson');
const crues = carte.features.map((f) => {
  const points = f.geometry.type === 'MultiLineString' ? f.geometry.coordinates.flat() : f.geometry.coordinates;
  return { troncon: f.properties.CdEntCru, libelle: f.properties.LbEntCru, km: Math.round(Math.min(...points.map(([x, y]) => distance(x, y)))) };
}).filter((t) => t.km <= MAX.crues).sort((a, b) => a.km - b.km).slice(0, 2);

// ---------- Résultat ----------
const fiche = {
  nom: commune.nom, departement: commune.departement.nom,
  hauteur: hauteur && { station: hauteur.code_station, libelle: propre(hauteur.libelle_station), km: hauteur.km },
  debit: debit && { station: debit.code_station, libelle: propre(debit.libelle_station), km: debit.km },
  qualite: qualite.length ? qualite.map((s) => ({ station: s.code_station, cours_eau: s.nom_cours_eau, km: s.km })) : null,
  nappe: nappe && { code_bss: nappe.code_bss, libelle: nappe.nom_commune, km: nappe.km },
  crues: crues.length ? crues : null,
};
console.log(`${commune.nom} (${commune.code}, ${commune.departement.nom}, ${commune.population} habitants)`);
console.log(JSON.stringify(fiche, null, 2));
if (!essai) {
  config[commune.code] = fiche;
  await writeFile(FICHIER, JSON.stringify(config, null, 2) + '\n');
  console.log(`\nAjoutée à config/communes.json. Ensuite :\n  node scripts/extraire-ciel.mjs <fichier .gpkg du Cerema>\n  node scripts/collecte.mjs ${commune.code}`);
}
