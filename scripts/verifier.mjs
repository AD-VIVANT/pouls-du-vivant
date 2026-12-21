// Compare data/24100.json aux valeurs relevées à la main dans prototype.html (21 décembre 2026).
// Usage :  node scripts/verifier.mjs
import { readFile } from 'node:fs/promises';

const lire = (f) => readFile(new URL(`../${f}`, import.meta.url), 'utf8');
const html = await lire('prototype.html');
const d = JSON.parse(await lire('data/24100.json'));
// Récupère un tableau de la maquette, par exemple « const o2=[...] »
const tableau = (nom) => new Function(`return ${html.match(new RegExp(`const ${nom}=(\\[[\\s\\S]*?\\]);`))[1]}`)();

function comparer(titre, attendus, serie, tolerance = 0) {
  const m = new Map(serie);
  const ecarts = attendus.filter(([k, v]) => !(m.has(k) && Math.abs(m.get(k) - v) <= tolerance + 1e-9));
  console.log(`${ecarts.length ? 'ÉCART' : 'OK   '} ${titre} : ${attendus.length - ecarts.length}/${attendus.length} identiques`);
  for (const [k, v] of ecarts) console.log(`        ${k} : maquette ${v}, script ${m.get(k) ?? 'absent'}`);
}

const trieux = d.qualite.stations.find((s) => s.cours_eau === 'Le Trieux').parametres;
const nauzon = d.qualite.stations.find((s) => s.cours_eau === 'Le Nauzon').parametres;
comparer('Oxygène du Trieux', tableau('o2'), trieux.oxygene.serie, 0.005);
comparer('Hauteur du Trieux', tableau('tr').map(([j, v]) => [new Date(Date.UTC(2026, 10, j)).toISOString().slice(0, 10), v]), d.hauteur.serie_max_jour);
comparer('Débits de décembre', tableau('dec').filter(([a]) => a < 2026), d.debit.historique_meme_mois);
comparer('Nappe', tableau('np'), d.nappe.serie, 0.005);
for (const [nom, p, a, , b] of [['Nitrates', 'nitrates', 4.1, 0, 3.5], ['Oxygène', 'oxygene', 10.8, 0, 11.1], ['Phosphore', 'phosphore_total', 0.065, 0, 0.041], ['Température', 'temperature', 9.0, 0, 8.6]]) {
  comparer(`${nom} (Trieux, Nauzon)`, [['Trieux', a], ['Nauzon', b]], [['Trieux', trieux[p].valeur], ['Nauzon', nauzon[p].valeur]], p === 'phosphore_total' ? 0.0005 : 0.05);
}
console.log(`Classes Trieux : ${Object.entries(trieux).map(([k, v]) => `${k}=${v.classe}`).join(', ')}`);
console.log(`Débit : ${d.debit.moyenne_mois_en_cours} l/s (maquette 970), médiane ${d.debit.mediane_meme_mois} (maquette 2341), ${d.debit.pourcentage_normale} % (maquette 41), années plus basses : ${d.debit.annees_plus_basses.join(', ') || 'aucune'}`);
console.log(`Nappe : ${d.nappe.profondeur} m le ${d.nappe.date_donnee}, médiane même jour ${d.nappe.mediane_meme_jour}, plus haute ${d.nappe.annees_nappe_plus_haute} années sur ${d.nappe.meme_jour_annees_precedentes.length}`);
console.log(`Sécheresse : restriction=${d.secheresse.restriction}`);
console.log(`Espaces : ${d.espaces_naturels.espaces.map((e) => `${e.type} ${e.nom}`).join(' | ')}`);
console.log(`Invasives : ${d.invasives.especes.map((e) => e.nom).join(', ')}`);

const sp = tableau('sp');
// Même espèce, nom latin parfois différent (synonymes) : on rapproche alors par le nom français.
const simple = (t) => (t ?? '').replaceAll('’', "'").toLowerCase();
const trouvees = new Map(d.especes_menacees.especes.map((e) => [sp.find((s) => simple(s[0]) === simple(e.nom))?.[1] ?? e.latin, e]));
const manquantes = sp.filter((s) => !trouvees.has(s[1]));
const statuts = sp.filter((s) => trouvees.has(s[1]) && trouvees.get(s[1]).statut_france !== s[3]);
const connues = new Set(sp.map((s) => s[1]));
console.log(`\nEspèces : ${sp.length - manquantes.length}/${sp.length} de la maquette retrouvées, ${trouvees.size} au total`);
console.log(`  Comptes : ${JSON.stringify(d.especes_menacees.comptes_par_groupe)}`);
if (manquantes.length) console.log(`  Manquantes : ${manquantes.map((s) => `${s[0]} (${s[1]})`).join(', ')}`);
if (statuts.length) console.log(`  Statut différent : ${statuts.map((s) => `${s[0]} maquette ${s[3]}, script ${trouvees.get(s[1]).statut_france}`).join(', ')}`);
console.log(`  En plus : ${[...trouvees.values()].filter((e) => !connues.has(e.latin) && !sp.some((s) => simple(s[0]) === simple(e.nom))).map((e) => `${e.nom ?? e.latin} (${e.groupe}, ${e.statut})`).join(', ')}`);
const oiseaux = d.especes_menacees.especes.filter((e) => e.groupe === 'Oiseau');
console.log(`  Oiseaux gardés (vus de mai à juillet) : ${oiseaux.length}`);
console.log(`  Oiseaux écartés : ${d.especes_menacees.oiseaux_hors_saison.map((e) => e.nom).join(', ')}`);
console.log(`  Fantômes : ${d.especes_menacees.fantomes.map((e) => `${e.nom ?? e.latin} (${e.statut}, ${e.derniere_annee})`).join(', ')}`);
