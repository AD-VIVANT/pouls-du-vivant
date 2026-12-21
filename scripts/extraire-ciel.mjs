// Ciel nocturne : extrait du fichier national du Cerema un petit JSON par commune suivie.
// À lancer sur ce PC une fois par an, ou quand on ajoute une commune :
//   node scripts/extraire-ciel.mjs chemin/vers/carte-extinction-maille-communale-2026.gpkg
// Le fichier (114 Mo, à ne pas mettre dans le projet) se télécharge ici :
//   https://www.data.gouv.fr/datasets/cartographie-nationale-des-pratiques-declairage-nocturne
import { DatabaseSync } from 'node:sqlite'; // un .gpkg est une base SQLite, que Node sait lire
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const RACINE = new URL('../', import.meta.url);
if (!process.argv[2]) { console.error('Indiquez le chemin du fichier .gpkg'); process.exit(1); }
const base = new DatabaseSync(process.argv[2], { readOnly: true });
const TABLE = 'vecteur_extinction_communes';
const mois = base.prepare(`pragma table_info(${TABLE})`).all().map((c) => c.name).filter((n) => /^\d{4}-\d{2}$/.test(n)).sort();
const derniers = mois.slice(-12);
const moyenne = (ligne, liste) => {
  const v = liste.map((m) => ligne[m]).filter((x) => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};
// Luminosité moyenne des 12 derniers mois dans les communes où le satellite voit assez de lumière
// (environ 2 sur 3) : pour les autres (« HT »), la mesure est surtout du bruit et fausserait la comparaison.
const toutes = base.prepare(`select ${derniers.map((m) => `"${m}"`).join(',')} from ${TABLE} where changes_EP <> 'HT'`).all().map((l) => moyenne(l, derniers)).filter((x) => x !== null);
const arrondi = (v) => (v === null ? null : Number(v.toFixed(3)));
const dates = (t) => (t ? t.split(',').map((x) => x.trim()) : []);

await mkdir(new URL('data/ref/ciel/', RACINE), { recursive: true });
for (const insee of Object.keys(JSON.parse(await readFile(new URL('config/communes.json', RACINE), 'utf8')))) {
  const l = base.prepare(`select * from ${TABLE} where code_insee = ?`).get(insee);
  if (!l) { console.warn(`${insee} : absente du fichier Cerema`); continue; }
  const recente = moyenne(l, derniers);
  const ciel = {
    date_donnee: `${mois.at(-1)}-01`,
    hors_detection: l.changes_EP === 'HT', // trop peu de lumière pour que le satellite juge
    extinctions: dates(l.d_extinct), renovations: dates(l.d_renov), abandons: dates(l.d_abandon), extensions: dates(l.d_extens),
    moyenne_premiere_annee: arrondi(moyenne(l, mois.slice(0, 12))),
    moyenne_derniere_annee: arrondi(recente),
    pourcentage_communes_plus_lumineuses: Math.min(99, Math.floor((100 * toutes.filter((x) => x > recente).length) / toutes.length)),
    serie: mois.filter((m) => l[m] !== null).map((m) => [`${m}-01`, arrondi(l[m])]),
    source: "Cerema, Cartographie nationale des pratiques d'éclairage nocturne (2026)",
  };
  await writeFile(new URL(`data/ref/ciel/${insee}.json`, RACINE), JSON.stringify(ciel, null, 1) + '\n');
  console.log(insee, l.nom, { ...ciel, serie: `${ciel.serie.length} mois` });
}
