// Règles du bilan de santé et du titre du jour.
// Règles validées le 21 décembre 2026. Tous les seuils sont ici.
// Niveaux : 1 très mauvais, 2 mauvais, 3 moyen, 4 bon, 5 très bon, 0 inconnu.

export const nb = (v, dec = 0) => v.toLocaleString('fr-FR', { minimumFractionDigits: dec, maximumFractionDigits: dec });
export const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
export const dispo = (bloc) => bloc && !['indisponible', 'sans_station'].includes(bloc.statut);
const sansStation = (bloc) => bloc?.statut === 'sans_station';
export const deMois = (m) => (/^[ao]/.test(m) ? `d’${m}` : `de ${m}`);
// « Le Trieux » au milieu d'une phrase devient « le Trieux »
export const milieu = (nom) => nom.replace(/^(Le|La|Les|L['’])(?=\s|\S)/, (a) => a.toLowerCase());
export const liste = (mots) => (mots.length < 2 ? mots.join('') : `${mots.slice(0, -1).join(', ')} et ${mots.at(-1)}`);
// Premier palier atteint : palier(44, [[90, 5], [75, 4], [50, 3], [25, 2]], 1) -> 2
const palier = (v, paliers, sinon) => paliers.find(([min]) => v >= min)?.[1] ?? sinon;

const SEUILS = { oxygene: [8, 6, 4, 3], phosphore_total: [0.05, 0.2, 0.5, 1], orthophosphates: [0.1, 0.5, 1, 2], nitrates: [10, 50] };
// Note d'une analyse : très bon = 5, bon = 4, moyen = 3, médiocre = 2, mauvais = 1
export function noteAnalyse(parametre, v) {
  const s = SEUILS[parametre];
  const rang = s.findIndex((x) => (parametre === 'oxygene' ? v >= x : v <= x));
  return rang < 0 ? 5 - s.length : 5 - rang;
}
const unAnAvant = (date) => `${Number(date.slice(0, 4)) - 1}${date.slice(4)}`;

// Ruisseaux : moyenne des notes sur les 12 derniers mois d'analyses, pour chaque paramètre.
// Le paramètre le plus faible donne la note.
export function noteRuisseaux(qualite) {
  let pire = 5;
  for (const s of qualite.stations) for (const [p, d] of Object.entries(s.parametres)) {
    if (!SEUILS[p]) continue;
    const notes = d.serie.filter(([j]) => j > unAnAvant(d.date)).map(([, v]) => noteAnalyse(p, v));
    pire = Math.min(pire, notes.reduce((a, b) => a + b, 0) / notes.length);
  }
  return Math.round(pire);
}
// L'oxygène est-il passé sous le bon état (6 mg/L) ces 3 dernières années ?
export function creuxOxygene(qualite) {
  return qualite.stations.flatMap((s) => {
    const o = s.parametres.oxygene;
    if (!o) return [];
    const debut = Number(o.date.slice(0, 4)) - 3;
    return o.serie.filter(([j, v]) => v < 6 && Number(j.slice(0, 4)) >= debut).map(([date, valeur]) => ({ cours_eau: s.cours_eau, date, valeur }));
  });
}
export const debitEnHausse = (d) => d.serie_jour.at(-1)[1] > 1.5 * d.moyenne_mois_en_cours;
export const menacees = (e) => e.especes.filter((x) => x.statut !== 'NT');
const GRAVITE = { vigilance: [3, 'Vigilance', 0.7], alerte: [2, 'Alerte', 0.8], alerte_renforcee: [2, 'Alerte renforcée', 0.9], crise: [1, 'Crise', 1] };
// Niveau sécheresse le plus grave parmi les zones ; null si aucune restriction
export function secheresse(s) {
  if (!s.restriction) return null;
  const rangs = Object.keys(GRAVITE);
  const pire = s.zones.map((z) => z.niveauGravite).sort((a, b) => rangs.indexOf(b) - rangs.indexOf(a))[0];
  const [note, nom, score] = GRAVITE[pire] ?? [3, 'Restriction', 0.7];
  return { note, nom, score };
}

// Vigilance crues et météo : 1 vert, 2 jaune, 3 orange, 4 rouge.
// Une alerte trop vieille est pire que pas d'alerte : au-delà de 12 h sans mise à jour, on la dit indisponible.
export const COULEURS = ['', 'verte', 'jaune', 'orange', 'rouge'];
const NOTE_COULEUR = [0, 5, 3, 2, 1];
const SCORE_COULEUR = [0, 0, 0.6, 0.9, 1];
const fraiche = (b) => dispo(b) && Date.now() - new Date(b.collecte_le) < 12 * 36e5;
// Tronçon le plus touché ; null si indisponible
export const crues = (b) => (fraiche(b) ? b.troncons.reduce((a, t) => (t.niveau > a.niveau ? t : a)) : null);
// Alertes météo en cours ou à venir ; null si indisponible
export function meteo(b) {
  if (!fraiche(b) || Date.now() > new Date(b.valable_jusqu_a)) return null;
  const actives = b.alertes.filter((a) => new Date(a.fin) > Date.now());
  const niveau = Math.max(1, ...actives.map((a) => a.niveau));
  const pires = actives.filter((a) => a.niveau === niveau);
  return { niveau, phenomenes: [...new Set(pires.map((a) => a.phenomene))], debut: pires.map((a) => a.debut).sort()[0] };
}
// Réunit sécheresse, crues et météo : la plus grave donne la note.
function noteAlertes(d) {
  const s = dispo(d.secheresse) ? secheresse(d.secheresse) : null, c = crues(d.crues), m = meteo(d.meteo);
  const actives = [
    ...(s ? [{ n: s.note, t: `sécheresse (${s.nom.toLowerCase()})` }] : []),
    ...(c?.niveau > 1 ? [{ n: NOTE_COULEUR[c.niveau], t: `crues (${COULEURS[c.niveau].replace('verte', 'vert')})` }] : []),
    ...(m?.niveau > 1 ? [{ n: NOTE_COULEUR[m.niveau], t: `${liste(m.phenomenes)} (${COULEURS[m.niveau]})` }] : []),
  ];
  const absentes = [[dispo(d.secheresse), 'sécheresse'], [c || sansStation(d.crues), 'crues'], [m, 'météo']].filter(([ok]) => !ok).map(([, t]) => t);
  const manque = absentes.length ? `Indisponible : ${absentes.join(', ')}` : '';
  const n = Math.min(5, ...actives.map((a) => a.n));
  const base = { k: 'Alertes', h: '#alertes' };
  if (actives.length) {
    const t = actives.map((a) => a.t).join(', ');
    return { ...base, n, w: ['', 'Danger', 'Alerte', 'Vigilance'][n], s: [t[0].toUpperCase() + t.slice(1), manque].filter(Boolean).join('. ') };
  }
  if (absentes.length) return { ...base, n: 0, w: 'Incomplet', s: manque };
  return { ...base, n: 5, w: 'Rien en cours', s: 'Ni sécheresse, ni crue, ni vigilance météo' };
}

const ligne = (k, h, bloc, calcul) => ({ k, h, ...(dispo(bloc) ? calcul(bloc) : sansStation(bloc) ? { n: 0, w: 'Non mesuré', s: 'Pas de station de mesure assez proche' } : { n: 0, w: 'Indisponible', s: 'La source ne répond pas pour le moment' }) });

// Mois de la dernière extinction détectée, si elle n'a pas été abandonnée depuis ; sinon null
export function eteintDepuis(b) {
  const derniere = b.extinctions.at(-1);
  return derniere && !b.abandons.some((a) => a > derniere) ? derniere : null;
}

// Part (en %) des vertébrés vus dans le secteur qui sont menacés en France.
// Une part et non un nombre : sinon une commune très observée aurait une moins bonne note qu'une commune
// où personne ne regarde. Statuts nationaux seulement : les listes régionales ne couvrent pas les mêmes groupes partout.
const MINIMUM_VERTEBRES = 50;
export function partMenacee(b) {
  const total = Object.values(b.vertebres_connus ?? {}).reduce((a, n) => a + n, 0);
  if (total < MINIMUM_VERTEBRES) return null;
  return (100 * b.especes.filter((e) => e.groupe in b.vertebres_connus && ['CR', 'EN', 'VU'].includes(e.statut_france)).length) / total;
}

export function bilan(d) {
  return [
    ligne('Qualité des cours d’eau', '#eau', d.qualite, (q) => {
      const n = noteRuisseaux(q);
      const nitrates = q.stations.every((s) => !s.parametres.nitrates || noteAnalyse('nitrates', s.parametres.nitrates.valeur) === 5);
      return { n, w: ['', 'Mauvaise', 'Médiocre', 'Moyenne', 'Bonne', 'Très bonne'][n], s: `${nitrates ? 'Nitrates très bas' : 'Nitrates à surveiller'}${creuxOxygene(q).length ? ', oxygène qui baisse l’été' : ''}` };
    }),
    ligne('Débit', '#eau', d.debit, (b) => {
      if (b.pourcentage_normale === null) return { n: 0, w: 'Début de mois', s: 'Pas encore assez de mesures ce mois-ci' };
      const n = palier(b.pourcentage_normale, [[90, 5], [75, 4], [50, 3], [25, 2]], 1);
      return { n, w: ['', 'Très bas', 'Bas', 'Un peu bas', 'Presque normal', b.pourcentage_normale > 200 ? 'Très fort' : 'Normal'][n], s: `${MOIS[b.mois - 1][0].toUpperCase()}${MOIS[b.mois - 1].slice(1)} à ${b.pourcentage_normale} % de la normale${debitEnHausse(b) ? ', en hausse' : ''}` };
    }),
    ligne('Nappe', '#eau', d.nappe, (b) => {
      const total = b.meme_jour_annees_precedentes.length;
      if (total < 5) return { n: 0, w: 'Trop récent', s: 'Pas assez d’années pour comparer' };
      const plusBasses = 100 * (1 - b.annees_nappe_plus_haute / total); // % d'années où la nappe était plus basse
      const n = palier(plusBasses, [[80, 5], [40, 4], [25, 3], [10, 2]], 1);
      return { n, w: ['', 'Très basse', 'Basse', 'Un peu basse', 'Normale', 'Haute'][n], s: `${nb(b.profondeur, 2)} m sous le sol, habituellement ${nb(b.mediane_meme_jour, 2)} m à cette date` };
    }),
    noteAlertes(d),
    ligne('Espèces menacées', '#especes', d.especes_menacees, (b) => {
      const m = menacees(b).length, part = partMenacee(b);
      if (part === null) return { n: 0, w: 'Peu observé', s: 'Trop peu d’observations pour donner une note' };
      const n = palier(-part, [[0, 5], [-4, 4], [-8, 3], [-16, 2]], 1);
      return { n, w: ['', 'Très préoccupant', 'Préoccupant', 'À surveiller', 'Plutôt bon', 'Bon'][n], s: `${m} menacées et ${b.especes.length - m} quasi menacées autour` };
    }),
    ligne('Espèces invasives', '#invasives', d.invasives, (b) => {
      const n = palier(-b.especes.length, [[0, 5], [-1, 4], [-4, 3], [-7, 2]], 1);
      return { n, w: ['', 'Très présentes', 'Nombreuses', 'À surveiller', 'Peu présentes', 'Aucune connue'][n], s: b.especes.slice(0, 2).map((e) => e.nom).join(', ') || 'Aucune signalée dans le secteur' };
    }),
    // Ciel : comparé aux communes de France dont la lumière est mesurable par satellite
    ligne('Ciel nocturne', '#ciel', d.ciel, (b) => {
      const p = b.pourcentage_communes_plus_lumineuses;
      if (b.hors_detection) return { n: 5, w: 'Très sombre', s: 'Trop peu de lumière pour être mesurée par satellite' };
      const n = palier(p, [[80, 5], [60, 4], [40, 3], [20, 2]], 1);
      const depuis = eteintDepuis(b);
      return { n, w: ['', 'Très éclairé', 'Éclairé', 'Moyen', 'Sombre', 'Très sombre'][n], s: depuis ? `Extinction probable en cœur de nuit depuis ${depuis.slice(0, 4)}` : p < 50 ? `Plus éclairé que ${100 - p} % des communes éclairées` : `Plus sombre que ${p} % des communes éclairées` };
    }),
  ];
}

// Titre du jour : le signal au score le plus haut l'emporte.
// Sous SCORE_MINIMUM, on affiche l'espèce du mois.
const SCORE_MINIMUM = 0.5;
export function titreDuJour(d) {
  const signaux = [];
  if (dispo(d.secheresse) && d.secheresse.restriction) {
    const a = secheresse(d.secheresse);
    signaux.push({ score: a.score, t: `Sécheresse : ${a.nom.toLowerCase()} sur la commune`, d: 'Des usages de l’eau sont limités par arrêté préfectoral. Le détail est sur VigiEau.' });
  }
  const c = crues(d.crues), m = meteo(d.meteo);
  if (c?.niveau > 1) signaux.push({ score: SCORE_COULEUR[c.niveau], t: `Vigilance crues ${COULEURS[c.niveau]} sur ${c.libelle}`, d: 'Éloignez-vous des cours d’eau. Le détail est sur vigicrues.gouv.fr.' });
  if (m?.niveau > 1) signaux.push({ score: SCORE_COULEUR[m.niveau], t: `Vigilance météo ${COULEURS[m.niveau]} : ${liste(m.phenomenes)}`, d: 'Pour tout le département. Le détail et les conseils sont sur vigilance.meteofrance.fr.' });
  if (dispo(d.debit) && d.debit.pourcentage_normale !== null) {
    const b = d.debit, p = b.pourcentage_normale, m = MOIS[b.mois - 1], nom = b.libelle.split(' à ')[0];
    const detail = `Depuis le début du mois, le débit moyen est à ${p} % de la normale ${deMois(m)}.`;
    if (p < 25) signaux.push({ score: 0.75, t: `${nom} est presque à sec pour un mois ${deMois(m)}`, d: detail });
    else if (p < 50) signaux.push({ score: 0.45, t: `${nom} ${debitEnHausse(b) ? 'remonte, mais coule encore peu' : 'coule peu'} pour un mois ${deMois(m)}`, d: detail });
    else if (p > 200) signaux.push({ score: 0.6, t: `${nom} coule bien plus fort que d’habitude`, d: detail });
  }
  if (dispo(d.nappe) && d.nappe.meme_jour_annees_precedentes.length >= 10) {
    const total = d.nappe.meme_jour_annees_precedentes.length;
    if (d.nappe.annees_nappe_plus_haute === total) signaux.push({ score: 0.7, t: `La nappe n’a jamais été aussi basse à cette date depuis ${d.nappe.suivi_depuis.slice(0, 4)}`, d: `${nb(d.nappe.profondeur, 2)} m sous le sol, contre ${nb(d.nappe.mediane_meme_jour, 2)} m d’habitude.` });
  }
  if (dispo(d.especes_menacees)) {
    const e = d.especes_menacees, sures = menacees(e).filter((x) => x.nom && !x.note);
    const premiers = ['Oiseau', 'Mammifère', 'Amphibien', 'Reptile', 'Insecte', 'Moule d\'eau douce', 'Plante'].map((g) => sures.find((x) => x.groupe === g)).filter(Boolean);
    const exemples = [...premiers, ...sures.filter((x) => x.groupe === 'Oiseau')];
    const noms = [...new Set(exemples.map((x) => x.nom))].slice(0, 6).map((n) => n[0].toLowerCase() + n.slice(1));
    signaux.push({ score: 0.55, t: `${e.especes.length} espèces menacées ou quasi menacées autour de la commune`, d: `Parmi elles : ${liste(noms)}. Les listes rouges de France ou de la région les classent en danger ou vulnérables.` });
  }
  if (dispo(d.qualite)) {
    const creux = creuxOxygene(d.qualite);
    if (creux.length) {
      const c = creux.reduce((a, b) => (b.valeur < a.valeur ? b : a));
      signaux.push({ score: 0.5, t: 'Nos cours d’eau manquent d’oxygène l’été', d: `Le plus bas : ${nb(c.valeur, 1)} mg/L dans ${milieu(c.cours_eau)} en ${MOIS[Number(c.date.slice(5, 7)) - 1]} ${c.date.slice(0, 4)}.` });
    }
  }
  const meilleur = signaux.sort((a, b) => b.score - a.score)[0];
  if (meilleur?.score >= SCORE_MINIMUM) return meilleur;
  const candidates = dispo(d.especes_menacees) ? menacees(d.especes_menacees).filter((x) => x.nom && !x.note) : [];
  if (!candidates.length) return { t: 'L’état de la nature dans la commune', d: '' };
  const mois = Number(d.genere_le.slice(0, 4)) * 12 + Number(d.genere_le.slice(5, 7));
  const e = candidates[mois % candidates.length];
  return { t: `Espèce du mois : ${e.nom}`, d: 'Une espèce menacée en France ou dans la région, et présente autour de la commune.' };
}
