// Pouls du Vivant : collecte des données d'une commune.
// Usage :  node scripts/collecte.mjs 24100              tout collecter
//          node scripts/collecte.mjs 24100 --si-besoin  seulement ce qui n'est plus à jour (tâche planifiée)
// Résultat : data/24100.json
//
// Chaque thème est un « bloc » indépendant. Si une source ne répond pas,
// on garde le bloc de la collecte précédente (statut "cache") : jamais de chiffre inventé.

import { readFile, writeFile, mkdir, rename, appendFile } from 'node:fs/promises';

const RACINE = new URL('../', import.meta.url);
const HUBEAU = 'https://hubeau.eaufrance.fr/api';
const GBIF = 'https://api.gbif.org/v1';
const TAXREF = 'https://taxref.mnhn.fr/api';

const SI_BESOIN = process.argv.includes('--si-besoin');
const insee = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? '24100';
const maintenant = new Date();
const AUJOURDHUI = maintenant.toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' }); // AAAA-MM-JJ
const ANNEE = Number(AUJOURDHUI.slice(0, 4));
const ANNEE_PRESENCE = ANNEE - 10; // une espèce est « présente » si vue depuis cette année
const ANNEE_FANTOME = ANNEE - 7; // « fantôme » si la dernière donnée date de cette année ou d'avant
const SAISON_NICHEURS = '5,7'; // mai à juillet : un oiseau vu à cette période niche probablement ici
const ANNEES_OISEAU = 2; // il faut l'avoir vu à cette période au moins 2 années différentes (écarte une partie des oiseaux de passage)
const FANTOME_DEPUIS = 2000; // on ne remonte pas plus loin pour les espèces fantômes
// Pl@ntNet identifie les plantes par photo, y compris celles des jardins : seul, il ne suffit pas.
const PLANTNET = ['7a3679ef-5582-4aaa-81f0-8c2545cafc81', '14d5676a-2c54-4f94-9023-1e8dcd822aa0'];
const MOULES = /^(Margaritifera|Pseudunio|Potomida|Unio|Anodonta|Pseudanodonta) /; // moules d'eau douce
const MIN_DONNEES_FANTOME = 5; // en dessous : probable passage isolé ou erreur, on ignore

// ---------- Outils ----------

const lireJson = async (chemin) => JSON.parse(await readFile(new URL(chemin, RACINE), 'utf8'));
const lireJsonOuNull = async (chemin) => {
  try { return await lireJson(chemin); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
};
// Écrit d'abord un fichier temporaire : une coupure ne peut pas abîmer le fichier existant.
async function ecrireJson(chemin, donnees) {
  const cible = new URL(chemin, RACINE);
  await mkdir(new URL('.', cible), { recursive: true });
  const temporaire = new URL(cible.href + '.tmp');
  await writeFile(temporaire, JSON.stringify(donnees, null, 1) + '\n');
  await rename(temporaire, cible);
}

// Interroge une adresse et renvoie le JSON. Trois essais, 30 s maximum chacun.
// Si le serveur nous trouve trop pressés (erreur 429), on attend plus longtemps, jusqu'à six essais.
async function interroger(url, options = {}) {
  let erreur, essais = 3;
  for (let essai = 1; essai <= essais; essai++) {
    let pause = essai * 1500;
    try {
      const r = await fetch(url, { ...options, signal: AbortSignal.timeout(30000) });
      if (r.ok) return await r.json();
      erreur = new Error(`HTTP ${r.status} sur ${new URL(url).host}`);
      if (r.status === 429) { essais = 6; pause = essai * 4000; }
      else if (r.status < 500) break; // la demande est mauvaise : inutile d'insister
    } catch (e) { erreur = e; }
    if (essai < essais) await new Promise((ok) => setTimeout(ok, pause));
  }
  throw erreur;
}

// Hub'Eau découpe ses réponses en pages : on suit le lien « next » jusqu'au bout.
async function hubeau(chemin, params) {
  let url = `${HUBEAU}${chemin}?${new URLSearchParams(params)}`;
  const lignes = [];
  while (url) {
    const page = await interroger(url);
    lignes.push(...page.data);
    url = page.next;
  }
  return lignes;
}

// Lance une tâche par élément, 10 à la fois au plus (pour ménager les serveurs publics).
async function parLots(elements, tache, simultanes = 10) {
  const resultats = new Array(elements.length);
  let i = 0;
  await Promise.all(Array.from({ length: simultanes }, async () => {
    while (i < elements.length) { const k = i++; resultats[k] = await tache(elements[k]); }
  }));
  return resultats;
}

const moyenne = (v) => v.reduce((a, b) => a + b, 0) / v.length;
const mediane = (v) => {
  const t = [...v].sort((a, b) => a - b), m = t.length >> 1;
  return t.length % 2 ? t[m] : (t[m - 1] + t[m]) / 2;
};
const arrondi = (v, n = 2) => Number(v.toFixed(n));
const ilYA = (jours) => new Date(maintenant - jours * 864e5).toISOString().slice(0, 10);

// ---------- Géographie ----------

// Enveloppe convexe : le plus petit « élastique » tendu autour des points (sens antihoraire).
function enveloppe(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const vire = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const demi = (liste) => {
    const h = [];
    for (const q of liste) {
      while (h.length > 1 && vire(h.at(-2), h.at(-1), q) <= 0) h.pop();
      h.push(q);
    }
    return h.slice(0, -1);
  };
  return [...demi(p), ...demi([...p].reverse())];
}

// Zone de recherche des espèces : contour de la commune élargi de `km`, au format WKT de GBIF.
function zoneElargie(contour, km) {
  const anneaux = contour.type === 'Polygon' ? [contour.coordinates[0]] : contour.coordinates.map((c) => c[0]);
  const cercle = enveloppe(anneaux.flat()).flatMap(([lon, lat]) =>
    Array.from({ length: 16 }, (_, i) => {
      const a = (i * Math.PI) / 8;
      return [
        arrondi(lon + (km * Math.cos(a)) / (111.32 * Math.cos((lat * Math.PI) / 180)), 3),
        arrondi(lat + (km * Math.sin(a)) / 111.32, 3),
      ];
    }));
  const z = enveloppe(cercle);
  return `POLYGON((${[...z, z[0]].map((c) => c.join(' ')).join(',')}))`;
}

// ---------- Les blocs ----------

async function blocHauteur({ station, libelle, km }) {
  const depuis = ilYA(60);
  const [jours, direct] = await Promise.all([
    hubeau('/v2/hydrometrie/obs_elab', { code_entite: station, grandeur_hydro_elab: 'HIXnJ', date_debut_obs_elab: depuis, size: 500 }),
    interroger(`${HUBEAU}/v2/hydrometrie/observations_tr?code_entite=${station}&grandeur_hydro=H&sort=desc&size=1`),
  ]);
  const serie = jours.filter((j) => j.resultat_obs_elab != null).map((j) => [j.date_obs_elab, j.resultat_obs_elab]);
  const derniere = direct.data[0];
  if (!serie.length && !derniere) throw new Error('aucune mesure de hauteur');
  const derniereDate = derniere?.date_obs ?? serie.at(-1)[0];
  return {
    station, libelle, km, unite: 'mm',
    date_donnee: derniereDate,
    derniere_mesure: derniere ? { date: derniere.date_obs, valeur: derniere.resultat_obs } : null,
    interrompue: maintenant - new Date(derniereDate) > 2 * 864e5, // plus de 2 jours sans mesure
    pic: serie.length ? serie.reduce((a, b) => (b[1] > a[1] ? b : a)) : null,
    serie_max_jour: serie,
    source: "Hub'Eau, Hydrométrie",
  };
}

async function blocDebit({ station, libelle, km }) {
  const mois = AUJOURDHUI.slice(5, 7), debutMois = `${AUJOURDHUI.slice(0, 7)}-01`;
  const [mensuel, jours] = await Promise.all([
    hubeau('/v2/hydrometrie/obs_elab', { code_entite: station, grandeur_hydro_elab: 'QmM', size: 5000 }),
    hubeau('/v2/hydrometrie/obs_elab', { code_entite: station, grandeur_hydro_elab: 'QmnJ', date_debut_obs_elab: ilYA(60), size: 500 }),
  ]);
  const historique = mensuel
    .filter((m) => m.date_obs_elab.slice(5, 7) === mois && Number(m.date_obs_elab.slice(0, 4)) < ANNEE && m.resultat_obs_elab != null)
    .map((m) => [Number(m.date_obs_elab.slice(0, 4)), m.resultat_obs_elab]);
  const serie = jours.filter((j) => j.resultat_obs_elab != null).map((j) => [j.date_obs_elab, j.resultat_obs_elab]);
  const duMois = serie.filter(([d]) => d >= debutMois);
  if (!historique.length || !serie.length) throw new Error('historique ou débits récents manquants');
  const med = mediane(historique.map((h) => h[1]));
  // Le 1er du mois, il n'y a pas encore de moyenne : on l'indique par null.
  const moy = duMois.length ? moyenne(duMois.map((j) => j[1])) : null;
  return {
    station, libelle, km, unite: 'l/s',
    date_donnee: serie.at(-1)[0],
    mois: Number(mois),
    moyenne_mois_en_cours: moy === null ? null : arrondi(moy, 0),
    nb_jours: duMois.length,
    mediane_meme_mois: arrondi(med, 0),
    pourcentage_normale: moy === null ? null : arrondi((100 * moy) / med, 0),
    annees_plus_basses: moy === null ? null : historique.filter((h) => h[1] < moy).map((h) => h[0]),
    historique_meme_mois: historique,
    serie_jour: serie,
    source: "Hub'Eau, Hydrométrie",
  };
}

// Limites des classes très bon / bon / moyen / médiocre (cahier des charges, partie 3)
const PARAMETRES = {
  1340: { cle: 'nitrates', unite: 'mg NO3/L', seuils: [10, 50] },
  1311: { cle: 'oxygene', unite: 'mg/L', seuils: [8, 6, 4, 3], decroissant: true },
  1301: { cle: 'temperature', unite: '°C' },
  1350: { cle: 'phosphore_total', unite: 'mg P/L', seuils: [0.05, 0.2, 0.5, 1] },
  1433: { cle: 'orthophosphates', unite: 'mg PO4/L', seuils: [0.1, 0.5, 1, 2] },
};
function classer(valeur, { seuils, decroissant }) {
  if (!seuils) return null;
  const rang = seuils.findIndex((s) => (decroissant ? valeur >= s : valeur <= s));
  if (seuils.length === 2) return ['très bon', 'bon'][rang] ?? 'moins que bon'; // nitrates : 2 seuils seulement
  return ['très bon', 'bon', 'moyen', 'médiocre'][rang] ?? 'mauvais';
}
async function blocQualite(stations) {
  const resultats = await Promise.all(stations.map(async ({ station, cours_eau, km }) => {
    const lignes = await hubeau('/v2/qualite_rivieres/analyse_pc', {
      code_station: station, code_parametre: Object.keys(PARAMETRES).join(','),
      date_debut_prelevement: `${ANNEE - 5}-01-01`, sort: 'desc', size: 5000,
      fields: 'date_prelevement,code_parametre,resultat,libelle_station',
    });
    if (!lignes.length) throw new Error(`aucune analyse pour la station ${station}`);
    const parametres = {};
    for (const [code, p] of Object.entries(PARAMETRES)) {
      const serie = lignes.filter((l) => String(l.code_parametre) === code && l.resultat != null)
        .map((l) => [l.date_prelevement.slice(0, 10), l.resultat]).sort((a, b) => a[0].localeCompare(b[0]));
      if (!serie.length) continue;
      const [date, valeur] = serie.at(-1);
      parametres[p.cle] = { unite: p.unite, date, valeur, classe: classer(valeur, p), serie };
    }
    return { station, cours_eau, km, libelle: lignes[0].libelle_station, parametres };
  }));
  return {
    date_donnee: resultats.flatMap((s) => Object.values(s.parametres).map((p) => p.date)).sort().at(-1),
    stations: resultats,
    source: "Hub'Eau, Qualité des cours d'eau",
  };
}

async function blocNappe({ code_bss, libelle, km }) {
  const lignes = await hubeau('/v1/niveaux_nappes/chroniques', {
    code_bss, sort: 'asc', size: 20000, fields: 'date_mesure,profondeur_nappe',
  });
  const serie = lignes.filter((l) => l.profondeur_nappe != null).map((l) => [l.date_mesure, l.profondeur_nappe]);
  if (!serie.length) throw new Error('aucune mesure de nappe');
  const [date, profondeur] = serie.at(-1);
  // Même jour des années précédentes (à 3 jours près)
  const comparaison = [];
  for (let a = Number(serie[0][0].slice(0, 4)); a < Number(date.slice(0, 4)); a++) {
    const cible = Date.parse(`${a}${date.slice(4)}`);
    const proche = serie.map(([d, v]) => [Math.abs(Date.parse(d) - cible), v])
      .filter(([ecart]) => ecart <= 3 * 864e5).sort((x, y) => x[0] - y[0])[0];
    if (proche) comparaison.push([a, proche[1]]);
  }
  const depuis = `${ANNEE - 2}-12-01`;
  return {
    code_bss, libelle, km, unite: 'm sous le sol',
    date_donnee: date, profondeur, suivi_depuis: serie[0][0],
    mediane_meme_jour: comparaison.length ? arrondi(mediane(comparaison.map((c) => c[1]))) : null,
    // La nappe est plus haute quand la profondeur est plus petite.
    annees_nappe_plus_haute: comparaison.filter((c) => c[1] < profondeur).length,
    meme_jour_annees_precedentes: comparaison,
    serie: serie.filter(([d]) => d >= depuis),
    source: "Hub'Eau, Piézométrie",
  };
}

async function blocSecheresse(commune) {
  const [lon, lat] = commune.centre.coordinates;
  const zones = await interroger(`https://api.vigieau.beta.gouv.fr/api/zones?lon=${lon}&lat=${lat}&commune=${insee}&profil=particulier&zoneType=SUP`);
  if (!Array.isArray(zones)) throw new Error('réponse VigiEau inattendue');
  return { date_donnee: AUJOURDHUI, restriction: zones.length > 0, zones, source: 'VigiEau' };
}

// Vigilance crues : 1 vert, 2 jaune, 3 orange, 4 rouge
async function blocCrues(troncons) {
  const carte = await interroger('https://www.vigicrues.gouv.fr/services/1/InfoVigiCru.geojson');
  return {
    date_donnee: AUJOURDHUI,
    troncons: troncons.map(({ troncon, libelle, km }) => {
      const niveau = Number(carte.features.find((f) => f.properties.CdEntCru === troncon)?.properties.NivInfViCr);
      if (!(niveau >= 1 && niveau <= 4)) throw new Error(`niveau de crue illisible pour ${troncon}`);
      return { troncon, libelle, km, niveau };
    }),
    source: 'Vigicrues',
  };
}

// Vigilance météo du département : fichiers officiels de Météo-France, publiés sur data.gouv.fr
// environ trois fois par jour. Mêmes couleurs que pour les crues.
async function blocMeteo() {
  const base = 'https://files.data.gouv.fr/meteofrance/data/vigilance';
  const arbre = await interroger(`${base}/vigilance-hexagone-tree.json`);
  // Le dernier bulletin : année / mois / jour / heure les plus récents qui contiennent la carte
  const chemins = [];
  for (const [a, lesMois] of Object.entries(arbre).filter(([a]) => Number(a) >= ANNEE - 1))
    for (const [m, jours] of Object.entries(lesMois)) for (const [j, heures] of Object.entries(jours))
      for (const [h, fichiers] of Object.entries(heures)) if (fichiers.includes('CDP_CARTE_EXTERNE.json')) chemins.push(`${a}/${m}/${j}/${h}`);
  const { product } = await interroger(`${base}/metropole/${chemins.sort().at(-1)}/CDP_CARTE_EXTERNE.json`);
  if (maintenant - new Date(product.update_time) > 30 * 36e5) throw new Error(`dernier bulletin trop ancien (${product.update_time})`);
  const departement = insee.slice(0, 2);
  const PHENOMENES = { 1: 'vent violent', 2: 'pluie et inondation', 3: 'orages', 4: 'crues', 5: 'neige et verglas', 6: 'canicule', 7: 'grand froid', 8: 'avalanches', 9: 'vagues et submersion' };
  const alertes = [];
  for (const periode of product.periods) {
    const d = periode.timelaps.domain_ids.find((x) => x.domain_id === departement);
    if (!d) throw new Error(`département ${departement} absent du bulletin`);
    for (const p of d.phenomenon_items) {
      const nom = PHENOMENES[p.phenomenon_id] ?? 'autre phénomène';
      // Les crues n'ont pas toujours d'horaires : on prend alors toute la période.
      const tranches = p.timelaps_items.length ? p.timelaps_items : [{ begin_time: periode.begin_validity_time, end_time: periode.end_validity_time, color_id: p.phenomenon_max_color_id }];
      for (const t of tranches) if (t.color_id > 1) alertes.push({ phenomene: nom, niveau: t.color_id, debut: t.begin_time, fin: t.end_time });
    }
  }
  return {
    date_donnee: AUJOURDHUI, bulletin: product.update_time, departement,
    valable_jusqu_a: product.periods.map((p) => p.end_validity_time).sort().at(-1),
    alertes, source: 'Météo-France, Vigilance',
  };
}

// Ciel nocturne : données annuelles, préparées sur PC par scripts/extraire-ciel.mjs
const blocCiel = () => lireJson(`data/ref/ciel/${insee}.json`);

async function blocEspaces(commune) {
  const types = { pnr: 'Parc naturel régional', znieff1: 'ZNIEFF de type 1', znieff2: 'ZNIEFF de type 2', 'natura-habitat': 'Natura 2000 (habitats)', 'natura-oiseaux': 'Natura 2000 (oiseaux)' };
  const listes = await Promise.all(Object.entries(types).map(async ([code, type]) => {
    const r = await interroger(`https://apicarto.ign.fr/api/nature/${code}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ geom: commune.contour }),
    });
    return r.features.map((f) => ({ type, code: f.properties.id_mnhn ?? f.properties.sitecode, nom: f.properties.nom ?? f.properties.sitename, url: f.properties.url }));
  }));
  // Les noms officiels sont en majuscules sans accents : config/mentions.json donne une version lisible.
  const { espaces: noms } = await lireJson('config/mentions.json');
  const espaces = listes.flat().map((e) => (noms[e.code] ? { ...e, nom_affiche: noms[e.code] } : e));
  return { date_donnee: AUJOURDHUI, espaces, source: 'IGN, API Carto Nature (données INPN)' };
}

// Identifiant GBIF d'un nom latin. null si le nom n'est pas reconnu avec certitude comme une espèce.
const cleGbif = async (latin, regne) => (await relierGbif(latin, regne))?.cle ?? null;
async function relierGbif(latin, regne) {
  if (/^\S+ [a-z-]+ [a-z]/.test(latin)) return null; // sous-espèce : GBIF la confondrait avec l'espèce entière
  const m = await interroger(`${GBIF}/species/match?${new URLSearchParams({ name: latin, kingdom: regne })}`);
  // On tolère une petite différence d'orthographe (sibilatrix / sibillatrix), jamais un autre genre.
  const proche = m.matchType === 'FUZZY' && m.confidence >= 95 && m.canonicalName?.split(' ')[0] === latin.split(' ')[0];
  return (m.matchType === 'EXACT' || proche) && m.rank === 'SPECIES' && m.speciesKey ? { cle: m.speciesKey, classe: m.class } : null;
}

// Toutes les lignes d'un type de liste rouge valable pour la commune : LRN (nationale) ou LRR (régionale)
async function lignesListeRouge(type) {
  const lignes = [];
  for (let page = 1, total = 1; page <= total; page++) {
    const r = await interroger(`${TAXREF}/status/search/lines?statusTypeId=${type}&locationId=INSEEC${insee}&size=5000&page=${page}`,
      { headers: { Accept: 'application/hal+json;version=1' } });
    total = r.page.totalPages;
    lignes.push(...(r._embedded?.status ?? []));
  }
  return lignes;
}

const GROUPES = [
  [/amphibien|reptile/i, 'Amphibien ou reptile'], // précisé ensuite avec la classe donnée par GBIF
  [/oiseaux/i, 'Oiseau'], [/mammif|chiropt/i, 'Mammifère'],
  [/papillons|rhopaloc|col[ée]opt|libellules|odonates|orthopt|eph[ée]m|éph[ée]m|perles/i, 'Insecte'], [/flore|orchid/i, 'Plante'],
];
const MENACE = ['CR', 'EN', 'VU', 'NT']; // du plus grave au moins grave

// Table des espèces menacées en France ou dans la région, avec leur identifiant GBIF.
// Longue à construire, donc gardée 30 jours. Une ligne par espèce et par liste rouge.
// Deux fichiers : la France (commun à toutes les communes) et la région (un par département).
const VERSION_TABLE = 3; // à augmenter si le contenu de la table change
async function tableStatuts(portee) {
  const fichier = portee === 'france' ? 'data/ref/statuts-france.json' : `data/ref/statuts-region-${insee.slice(0, 2)}.json`;
  const lu = await lireJsonOuNull(fichier);
  const cache = lu?.version === VERSION_TABLE ? lu : null;
  if (cache && maintenant - new Date(cache.date_collecte) < 30 * 864e5) return cache;
  try {
    const lignes = (await lignesListeRouge(portee === 'france' ? 'LRN' : 'LRR'))
      .filter((l) => !/hivernant|de passage|migrateur/i.test(l.source)) // on ne garde que les oiseaux nicheurs
      .filter((l) => !/reptiles et amphibiens/i.test(l.source)) // liste de 2015, remplacée par celle de 2026
      .filter((l) => !(/oiseaux/i.test(l.source) && /2011/.test(l.source))); // on garde les nicheurs (2016)
    const fiche = (l) => {
      const source = l.source.replace(/<[^>]+>/g, '').replaceAll('&amp;', '&');
      return {
        cd_nom: l.taxon.referenceId, latin: l.taxon.scientificName, statut: l.statusCode.replace('*', ''),
        groupe: GROUPES.find(([motif]) => motif.test(source))?.[1] ?? 'Autre', source, portee,
        ...(portee === 'region' && { region: l.locationName }),
      };
    };
    const toutes = lignes.map(fiche), especes = toutes.filter((e) => MENACE.includes(e.statut));
    // Statut national des espèces non menacées (« préoccupation mineure »…), pour l'afficher à côté du statut régional
    const autres = portee === 'france' ? Object.fromEntries(toutes.filter((e) => !MENACE.includes(e.statut)).map((e) => [e.cd_nom, e.statut])) : undefined;
    // Deux ajouts à la main : la liste rouge 2026 et les statuts qui manquent dans TAXREF.
    for (const f of portee === 'france' ? ['liste-rouge-reptiles-amphibiens-2026', 'complements-liste-rouge'] : []) {
      const ajout = await lireJson(`config/${f}.json`);
      especes.push(...ajout.especes.map(([cd_nom, latin, nom, statut, groupe]) => ({ cd_nom, latin, nom, statut, groupe, source: ajout.source, portee: 'france' })));
    }

    // Un même nom est souvent sur les deux listes : on ne le demande qu'une fois.
    const regne = (e) => (e.groupe === 'Plante' ? 'Plantae' : /champignons/i.test(e.source) ? 'Fungi' : 'Animalia');
    const noms = [...new Map(especes.map((e) => [e.latin, regne(e)]))];
    console.log(`  ${noms.length} espèces à relier à GBIF (une fois par mois)…`);
    const liens = await parLots(noms, ([latin, r]) => relierGbif(latin, r), 5);
    const lienDe = new Map(noms.map(([latin], i) => [latin, liens[i]]));
    for (const e of especes) {
      const lien = lienDe.get(e.latin);
      e.gbif = lien?.cle ?? null;
      if (e.groupe === 'Amphibien ou reptile') e.groupe = lien?.classe === 'Amphibia' ? 'Amphibien' : 'Reptile';
    }
    const table = { version: VERSION_TABLE, date_collecte: maintenant.toISOString(), non_reliees: especes.filter((e) => !e.gbif).length, autres, especes };
    await ecrireJson(fichier, table);
    return table;
  } catch (e) {
    if (cache) { console.warn(`  Statuts (${portee}) : table précédente conservée (${e.message})`); return cache; }
    throw e;
  }
}

// Réunit les lignes d'une même espèce. « statut » est le plus grave des deux, France ou région.
function fusionner(lignes, autres) {
  const annee = (e) => Number(e.source.match(/\b20\d\d\b/)?.[0]) || null;
  const parEspece = new Map();
  for (const e of lignes) if (e.gbif) parEspece.set(e.gbif, [...(parEspece.get(e.gbif) ?? []), e]);
  return [...parEspece.values()].map((l) => {
    const f = l.find((e) => e.portee === 'france');
    const r = l.filter((e) => e.portee === 'region').sort((a, b) => annee(b) - annee(a))[0]; // la liste la plus récente
    const statut = MENACE.find((st) => st === f?.statut || st === r?.statut);
    return {
      ...(f ?? r), statut,
      statut_france: f?.statut ?? autres[r.cd_nom] ?? null, annee_france: f ? annee(f) : null,
      ...(r && { statut_region: r.statut, region: r.region, annee_region: annee(r) }),
      listes: [f?.source, r?.source].filter(Boolean),
    };
  });
}

// Toutes les espèces vues dans la zone, avec leur nombre de données : Map(identifiant GBIF -> nombre)
async function especesVues(zone, annees, filtres = {}) {
  const vues = new Map();
  for (let decalage = 0; ; decalage += 1000) {
    const p = new URLSearchParams({ geometry: zone, year: annees, occurrenceStatus: 'PRESENT', limit: 0, facet: 'speciesKey', facetLimit: 1000, facetOffset: decalage, ...filtres });
    const liste = (await interroger(`${GBIF}/occurrence/search?${p}`)).facets[0]?.counts ?? [];
    liste.forEach((c) => vues.set(Number(c.name), c.count));
    if (liste.length < 1000) return vues;
  }
}

// Noms français déjà demandés à TAXREF, gardés dans un fichier : TAXREF refuse parfois les demandes venant de GitHub.
// Un nom introuvable pour l'instant n'arrête pas la collecte : la page affiche alors le nom latin.
const FICHIER_NOMS = 'data/ref/noms-francais.json';
async function nomFrancais(e, noms) {
  if (e.nom) return e.nom;
  if (e.cd_nom in noms) return noms[e.cd_nom];
  try {
    return (noms[e.cd_nom] = await demanderNom(e));
  } catch (erreur) {
    console.warn(`  Nom français non trouvé pour ${e.latin} (${erreur.message})`);
    return null;
  }
}
async function demanderNom(e) {
  const t = await interroger(`${TAXREF}/taxa/${e.cd_nom}`, { headers: { Accept: 'application/hal+json;version=1' } });
  // « Milan royal (Le), Milan » -> « Milan royal »
  return t.frenchVernacularName?.split(',')[0].replace(/\s*\((Le|La|L'|L’|Les)\)/i, '').trim() || null;
}

// Oiseaux vus en période de nidification pendant au moins ANNEES_OISEAU années : Map(identifiant GBIF -> nombre d'années)
async function oiseauxReguliers(zone) {
  const annees = Array.from({ length: ANNEE - ANNEE_PRESENCE + 1 }, (_, i) => ANNEE_PRESENCE + i);
  const parAnnee = await parLots(annees, (a) => especesVues(zone, String(a), { month: SAISON_NICHEURS, classKey: 212 }));
  const nombre = new Map();
  for (const vues of parAnnee) for (const cle of vues.keys()) nombre.set(cle, (nombre.get(cle) ?? 0) + 1);
  return new Map([...nombre].filter(([, n]) => n >= ANNEES_OISEAU));
}

async function blocEspeces(commune) {
  const zone = zoneElargie(commune.contour, 10);
  const enFrance = await tableStatuts('france'), enRegion = await tableStatuts('region');
  const statuts = [...enFrance.especes, ...enRegion.especes];
  const [presentes, recentes, toutes, saison, saisonAvant, ...plantnet] = await Promise.all([
    especesVues(zone, `${ANNEE_PRESENCE},${ANNEE}`),
    especesVues(zone, `${ANNEE_FANTOME + 1},${ANNEE}`),
    especesVues(zone, `1900,${ANNEE}`),
    oiseauxReguliers(zone),
    especesVues(zone, `1900,${ANNEE}`, { month: SAISON_NICHEURS }),
    ...PLANTNET.map((datasetKey) => especesVues(zone, `${ANNEE_PRESENCE},${ANNEE}`, { datasetKey })),
  ]);
  const mentions = await lireJson('config/mentions.json');
  // Espèces écartées à la main, partout (mentions.json) ou dans cette commune (communes.json), avec la raison
  const notes = { ...mentions.especes, ...config.notes };
  const exclues = { ...mentions.exclusions, ...config.exclusions };
  const uniques = fusionner(statuts, enFrance.autres).filter((e) => !exclues[e.latin])
    .map((e) => (MOULES.test(e.latin) ? { ...e, groupe: 'Moule d\'eau douce' } : e));
  const noms = (await lireJsonOuNull(FICHIER_NOMS)) ?? {};
  const fiche = async (e) => ({ cd_nom: e.cd_nom, nom: await nomFrancais(e, noms), latin: e.latin, groupe: e.groupe, statut: e.statut, statut_france: e.statut_france, annee_france: e.annee_france, statut_region: e.statut_region, region: e.region, annee_region: e.annee_region, listes_rouges: e.listes, ...(notes[e.latin] && { note: notes[e.latin] }) });

  // La liste rouge des oiseaux concerne les nicheurs : on ne garde que ceux vus de mai à juillet.
  // Les autres (oiseaux de passage ou d'hiver) sont rangés à part et ne sont pas comptés.
  const deSaison = (e, vues) => e.groupe !== 'Oiseau' || vues.has(e.gbif);
  // Plantes : il faut au moins une donnée qui ne vienne pas de Pl@ntNet.
  const confirmee = (e) => e.groupe !== 'Plante' || presentes.get(e.gbif) > plantnet.reduce((n, p) => n + (p.get(e.gbif) ?? 0), 0);
  // Groupe « Autre » (araignées, poissons…) : pas affiché pour l'instant.
  const vues = uniques.filter((e) => presentes.has(e.gbif) && e.groupe !== 'Autre' && confirmee(e));
  const horsSaison = await parLots(vues.filter((e) => !deSaison(e, saison)), fiche);
  const menacees = (await parLots(vues.filter((e) => deSaison(e, saison)), fiche))
    .sort((a, b) => MENACE.indexOf(a.statut) - MENACE.indexOf(b.statut) || a.groupe.localeCompare(b.groupe) || a.latin.localeCompare(b.latin));

  // Fantômes : au moins quasi menacée en France, ou menacée dans la région (sinon la liste serait très longue).
  const aSuivre = (e) => MENACE.includes(e.statut_france) || e.statut !== 'NT';
  const candidates = uniques.filter((e) => aSuivre(e) && deSaison(e, saisonAvant) && !recentes.has(e.gbif) && (toutes.get(e.gbif) ?? 0) >= MIN_DONNEES_FANTOME);
  const fantomes = (await parLots(candidates, async (e) => {
    const p = new URLSearchParams({ geometry: zone, taxonKey: e.gbif, year: `1900,${ANNEE}`, occurrenceStatus: 'PRESENT', limit: 0, facet: 'year', facetLimit: 200 });
    const annees = (await interroger(`${GBIF}/occurrence/search?${p}`)).facets[0].counts.map((c) => Number(c.name));
    return { ...(await fiche(e)), derniere_annee: Math.max(...annees) };
  })).filter((e) => e.derniere_annee >= FANTOME_DEPUIS).sort((a, b) => b.derniere_annee - a.derniere_annee || a.latin.localeCompare(b.latin));

  await ecrireJson(FICHIER_NOMS, noms);

  // Nombre de vertébrés de chaque groupe vus dans la zone, menacés ou non : sert à calculer une part.
  const CLASSES = { Mammifère: [359], Amphibien: [131], Reptile: [11592253, 11418114] };
  const connues = { Oiseau: saison.size };
  for (const [groupe, classes] of Object.entries(CLASSES)) {
    connues[groupe] = (await Promise.all(classes.map((classKey) => especesVues(zone, `${ANNEE_PRESENCE},${ANNEE}`, { classKey })))).reduce((n, m) => n + m.size, 0);
  }

  const comptes = {};
  for (const e of menacees) { comptes[e.groupe] ??= { CR: 0, EN: 0, VU: 0, NT: 0 }; comptes[e.groupe][e.statut]++; }
  return {
    date_donnee: AUJOURDHUI, depuis: ANNEE_PRESENCE, zone: 'contour de la commune + 10 km',
    comptes_par_groupe: comptes, vertebres_connus: connues, especes: menacees, fantomes, oiseaux_hors_saison: horsSaison,
    region: statuts.find((e) => e.region)?.region ?? null,
    source: 'Listes rouges nationales et régionales (UICN, MNHN et partenaires, via TAXREF) ; observations GBIF',
  };
}

async function blocInvasives(commune) {
  const zone = zoneElargie(commune.contour, 10);
  const liste = await lireJson('config/invasives.json');
  const vues = await parLots(liste, async (e) => {
    const cle = await cleGbif(e.latin, 'Animalia');
    if (!cle) throw new Error(`${e.latin} non reconnu par GBIF`);
    const p = new URLSearchParams({ geometry: zone, taxonKey: cle, year: `${ANNEE_PRESENCE},${ANNEE}`, occurrenceStatus: 'PRESENT', limit: 0 });
    return (await interroger(`${GBIF}/occurrence/search?${p}`)).count > 0;
  });
  return { date_donnee: AUJOURDHUI, especes: liste.filter((_, i) => vues[i]), source: 'GBIF' };
}

// ---------- Programme principal ----------

const suivies = await lireJson('config/communes.json');
const config = suivies[insee];
if (!config) { console.error(`Commune ${insee} absente de config/communes.json`); process.exit(1); }
const fichier = `data/${insee}.json`;
const ancien = await lireJsonOuNull(fichier);
console.log(`Collecte pour ${config.nom} (${insee}), ${AUJOURDHUI}`);

let commune;
try {
  commune = await interroger(`https://geo.api.gouv.fr/communes/${insee}?fields=code,nom,centre,contour,codesPostaux,population,surface`);
} catch (e) {
  if (!ancien) throw e;
  console.warn(`Commune : fiche précédente conservée (${e.message})`);
  commune = ancien.commune;
}

const blocs = {
  hauteur: () => blocHauteur(config.hauteur),
  debit: () => blocDebit(config.debit),
  qualite: () => blocQualite(config.qualite),
  nappe: () => blocNappe(config.nappe),
  secheresse: () => blocSecheresse(commune),
  crues: () => blocCrues(config.crues),
  meteo: () => blocMeteo(),
  ciel: () => blocCiel(),
  espaces_naturels: () => blocEspaces(commune),
  especes_menacees: () => blocEspeces(commune),
  invasives: () => blocInvasives(commune),
};

// Durée de validité de chaque bloc, en heures, pour --si-besoin (0 = à chaque passage).
// Un peu moins d'un jour ou d'une semaine : l'heure de passage ne se décale pas.
const VALIDITE = {
  hauteur: 0, debit: 0, secheresse: 0, crues: 0, meteo: 0, ciel: 0,
  qualite: 23, nappe: 23,
  espaces_naturels: 167, especes_menacees: 167, invasives: 167,
};

const resultat = { version: 1, genere_le: maintenant.toISOString(), commune };
let echecs = 0;
let blocLentCollecte = false;
await Promise.all(Object.entries(blocs).map(async ([nom, collecter]) => {
  // Un bloc en échec la dernière fois (statut "cache") est toujours retenté.
  const precedent = ancien?.[nom];
  // Aucune station assez proche : ce n'est pas une panne, la page le dit autrement.
  if (nom in config && !config[nom]) { resultat[nom] = { statut: 'sans_station' }; console.log(`  AUCUNE  ${nom} (pas de station proche)`); return; }
  if (SI_BESOIN && precedent?.statut === 'ok' && maintenant - new Date(precedent.collecte_le) < VALIDITE[nom] * 36e5) {
    resultat[nom] = precedent;
    console.log(`  À JOUR  ${nom}`);
    return;
  }
  try {
    resultat[nom] = { statut: 'ok', collecte_le: maintenant.toISOString(), ...(await collecter()) };
    if (VALIDITE[nom] > 0) blocLentCollecte = true;
    console.log(`  OK      ${nom}`);
  } catch (e) {
    echecs++;
    const secours = ancien?.[nom]?.statut && !['indisponible', 'sans_station'].includes(ancien[nom].statut) ? ancien[nom] : null;
    resultat[nom] = secours ? { ...secours, statut: 'cache', erreur: e.message } : { statut: 'indisponible', erreur: e.message };
    console.warn(`  ${secours ? 'CACHE ' : 'ABSENT'}  ${nom} : ${e.message}`);
  }
}));
// Remet les blocs dans un ordre fixe (ils se terminent dans le désordre)
const ordonne = { version: 1, genere_le: resultat.genere_le, commune };
for (const nom of Object.keys(blocs)) ordonne[nom] = resultat[nom];
await ecrireJson(fichier, ordonne);
console.log(`Écrit : ${fichier}${echecs ? ` (${echecs} source(s) en échec)` : ''}`);
// Liste des communes suivies, pour la recherche sur la page
await ecrireJson('data/communes.json', Object.entries(suivies).map(([code, c]) => ({ code, nom: c.nom, departement: c.departement })).sort((a, b) => a.nom.localeCompare(b.nom, 'fr')));
// Sur GitHub : demande d'enregistrer les données dans le dépôt (environ une fois par jour, pas toutes les heures).
if (blocLentCollecte && process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, 'enregistrer=oui\n');
