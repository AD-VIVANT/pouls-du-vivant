// Lit data/<code_insee>.json et remplit la page. Aucun chiffre de la commune n'est écrit ici.
import { bilan, titreDuJour, noteAnalyse, creuxOxygene, secheresse, menacees, debitEnHausse, crues, meteo, COULEURS, eteintDepuis, partMenacee, deMois, milieu, dispo, nb, liste, MOIS } from './regles.js';

const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const remplir = (id, html) => { document.querySelector(`#${id} > .w`).innerHTML = html; };
const jour = (iso, annee = true) => {
  const [a, m, j] = iso.slice(0, 10).split('-').map(Number);
  return `${j === 1 ? '1er' : j} ${MOIS[m - 1]}${annee ? ` ${a}` : ''}`;
};
const moisAn = (iso) => `${MOIS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const majuscule = (t) => t[0].toUpperCase() + t.slice(1);
const pluriel = (n, un, des) => `${n} ${n > 1 ? des : un}`;
// Ligne de source sous chaque bloc, avec la date de la donnée et un avertissement si elle vient du cache
const source = (b, texte = '') => `<p class="src">${texte ? `${texte} ` : ''}Source : ${esc(b.source)}, donnée du ${jour(b.date_donnee)}.${b.statut === 'cache' ? ' <strong>La source ne répond pas : dernière valeur connue.</strong>' : ''}</p>`;
const absent = (titre, b) => `<div class="panel"><h3 class="pt">${titre}</h3><p class="src">${b?.statut === 'sans_station' ? 'Aucune station de mesure publique assez proche de la commune.' : 'Donnée momentanément indisponible : la source ne répond pas.'}</p></div>`;
// Distance de la station, quand elle est hors de la commune
const aDistance = (km) => (km >= 3 ? ` (à ${nb(Math.round(km))} km)` : '');

/* ---------- Haut de page ---------- */
const NIVEAUX = ['#b23a2b', '#d9502f', '#e8a317', '#7cc48f', '#1f9a5a'];
function entete(d) {
  const c = d.commune;
  document.title = `Pouls du Vivant – ${c.nom}`;
  $('commune').textContent = `Nature à ma porte · ${c.nom} (${c.code.slice(0, 2)}) · ${nb(c.population)} hab.`;
  const titre = titreDuJour(d);
  $('headline').textContent = titre.t;
  $('subline').textContent = titre.d;
  $('maj').textContent = `Données relevées le ${new Date(d.genere_le).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Paris' })}.`;
  $('pied').textContent = `Pouls du Vivant · ${c.nom}`;
  $('vitals').innerHTML = bilan(d).map((v) => `<a class="hr" href="${v.h}" style="--c:${v.n ? NIVEAUX[v.n - 1] : 'var(--mute)'}"><b>${esc(v.k)}</b><em>${esc(v.w)}</em><span class="gauge" role="img" aria-label="${v.n ? `${v.n} sur 5` : 'non noté'}">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= v.n ? 'on' : ''}"></i>`).join('')}</span><small>${esc(v.s)}</small></a>`).join('');
}

/* ---------- Espèces ---------- */
const STATUTS = { CR: ['En danger critique', '#4a0d18'], EN: ['En danger', '#8f1d2c'], VU: ['Vulnérable', 'var(--vu)'], NT: ['Quasi menacée', 'var(--nt)'] };
const GROUPES = [['Oiseau', 'Oiseaux'], ['Mammifère', 'Mammifères'], ['Amphibien', 'Amphibiens'], ['Reptile', 'Reptiles'], ['Insecte', 'Insectes'], ["Moule d'eau douce", "Moules d'eau douce"], ['Plante', 'Plantes']];
// Part d'espèces menacées dans les listes rouges nationales (reprise de la maquette)
const FRANCE = [['Oiseaux nicheurs', 26], ['Mammifères', 14], ['Amphibiens', 19], ['Reptiles', 26]];
// Statut dans chaque liste rouge, avec son année : « France (2026) : vulnérable »
const DANS_LISTE = { CR: 'en danger critique', EN: 'en danger', VU: 'vulnérable', NT: 'quasi menacée', LC: 'préoccupation mineure', DD: 'données insuffisantes', NA: 'non évaluée', NE: 'non évaluée' };
const parListe = (e) => [
  `France${e.annee_france ? ` (${e.annee_france})` : ''} : ${DANS_LISTE[e.statut_france] ?? 'pas classée menacée'}`,
  ...(e.statut_region ? [`${esc(e.region)} (${e.annee_region}) : ${DANS_LISTE[e.statut_region]}`] : []),
];
const nomEspece = (e) => esc(majuscule(e.nom ?? e.latin));

const carteEspece = (e) => `<div class="s" style="--c:${STATUTS[e.statut][1]}"><b>${nomEspece(e)}</b><i>${esc(e.latin)}</i><span class="chip">${STATUTS[e.statut][0]}</span>${parListe(e).map((t) => `<small>${t}</small>`).join('')}${e.note ? `<small>${esc(e.note)}</small>` : ''}</div>`;
const carteFantome = (e) => `<div class="g"><strong>${e.derniere_annee}</strong><h3>${nomEspece(e)}</h3><p>${parListe(e).join('<br>')}</p><p>Aucune donnée publique dans le secteur depuis ${e.derniere_annee}.</p></div>`;

function especes(b) {
  if (!dispo(b)) return remplir('especes', `<h2>Espèces menacées</h2>${absent('Espèces menacées')}`);
  const nombre = (st) => b.especes.filter((e) => e.statut === st).length;
  const presents = Object.keys(STATUTS).filter((st) => st !== 'CR' || nombre('CR'));
  const intitule = { CR: 'en danger critique', EN: 'en danger', VU: nombre('VU') > 1 ? 'vulnérables' : 'vulnérable', NT: nombre('NT') > 1 ? 'quasi menacées' : 'quasi menacée' };
  const barres = GROUPES.map(([g, titre]) => {
    const c = b.comptes_par_groupe[g];
    const seg = c ? presents.filter((st) => c[st]).map((st) => `<div style="flex:${c[st]} 1 0;max-width:${c[st] * 28}px;min-width:24px;background:${STATUTS[st][1]}" title="${STATUTS[st][0]}">${c[st]}</div>`).join('') : '<span>aucune connue</span>';
    return `<div class="grow"><b>${titre}</b><div class="track">${seg}</div></div>`;
  }).join('');
  remplir('especes', `
  <h2>${b.especes.length} espèces menacées ou quasi menacées vivent autour de la commune</h2>
  <p class="lede">Espèces observées depuis ${b.depuis} dans la commune et à moins de 10 km autour, classées selon les listes rouges de France${b.region ? ` et de l'ancienne région ${esc(b.region)}` : ''}. Une espèce peut se porter bien dans le pays et être menacée ici : on retient le statut le plus grave. Les espèces non menacées ne sont pas comptées. Pour les oiseaux, seuls ceux vus de mai à juillet, la période des nids, pendant au moins deux années différentes sont retenus.</p>
  <div class="two">
    <div class="panel">
      <div class="big3" style="--n:${presents.length}">${presents.map((st) => `<div style="--c:${st === 'CR' ? 'var(--cr)' : STATUTS[st][1]}"><b>${nombre(st)}</b><span>${intitule[st]}</span></div>`).join('')}</div>
      ${barres}
      ${partMenacee(b) === null ? '' : `<p class="src">${nb(partMenacee(b), 0)} % des oiseaux, mammifères, amphibiens et reptiles vus dans le secteur sont menacés en France. C'est cette part qui donne la note du bilan.</p>`}
      <div class="legend">${presents.map((st) => `<span><i style="background:${STATUTS[st][1]}"></i>${STATUTS[st][0]}</span>`).join('')}</div>
    </div>
    <div class="panel">
      <h3 class="pt">Pour comparer, en France</h3>
      ${FRANCE.map(([l, p]) => `<div class="fr"><p><span>${l}</span><b>${p} %</b></p><div><div style="width:${Math.min(100, p * 3)}%"></div></div></div>`).join('')}
      <p class="src">Part des espèces menacées (en danger critique, en danger ou vulnérables) dans chaque liste rouge nationale.</p>
    </div>
  </div>
  <h3 class="sub">À surveiller : les espèces vulnérables ou en danger</h3>
  ${GROUPES.map(([g, titre]) => {
    const l = menacees(b).filter((e) => e.groupe === g);
    // Les longues listes sont repliées
    return l.length ? `<details class="grp"${l.length <= 8 ? ' open' : ''}><summary>${titre} (${l.length})</summary><div class="sp">${l.map(carteEspece).join('')}</div></details>` : '';
  }).join('')}
  ${b.fantomes.length ? `<h3 class="sub">Espèces fantômes</h3>
  <p class="lede">Des espèces menacées ou quasi menacées connues ici, mais plus signalées depuis au moins 7 ans. Ça ne veut pas dire qu'elles ont disparu : peut-être que personne ne les a cherchées. Une photo dans INPN Espèces suffit à les remettre sur la carte.</p>
  <div class="ghost">${b.fantomes.slice(-9).reverse().map(carteFantome).join('')}</div>
  ${b.fantomes.length > 9 ? `<details class="grp"><summary>Voir les ${b.fantomes.length - 9} autres, vues plus récemment</summary><div class="ghost">${b.fantomes.slice(0, -9).reverse().map(carteFantome).join('')}</div></details>` : ''}` : ''}
  ${source(b)}`);
}

function invasives(b) {
  remplir('invasives', `<h2>Alertes invasives</h2>
  <p class="lede">Les espèces venues d'ailleurs qui peuvent nuire aux espèces locales, aux ruches ou aux cultures, signalées dans le secteur. Si vous en voyez, signalez-les : beaucoup de présences ne sont jamais déclarées.</p>
  ${dispo(b) ? `<div class="inv">${b.especes.map((e) => `<div class="iv"><h3>${esc(e.nom)}</h3><p><i>${esc(e.latin)}</i></p><p>${esc(e.nuisance)}</p></div>`).join('') || '<p>Aucune espèce suivie n’a été signalée dans le secteur.</p>'}</div>${source(b)}` : absent('Espèces invasives')}`);
}

/* ---------- Eau et alertes ---------- */
const COULEUR_ALERTE = ['var(--mute)', 'var(--good)', '#e8a317', '#e06a12', '#c0271d'];
const heure = (iso) => new Date(iso).toLocaleString('fr-FR', { weekday: 'long', hour: 'numeric', timeZone: 'Europe/Paris' });
const encart = (titre, niveau, etat, detail) => `<div class="al" style="--c:${COULEUR_ALERTE[niveau]}"><b>${titre}</b><em>${etat}</em><small>${detail}</small></div>`;
function alerteCrues(b) {
  const lien = '<a href="https://www.vigicrues.gouv.fr/">vigicrues.gouv.fr</a>', c = crues(b);
  if (b?.statut === 'sans_station') return encart('Crues', 0, 'Non concerné', `Aucun cours d’eau surveillé par ${lien} à moins de 15 km.`);
  if (!c) return encart('Crues', 0, 'Indisponible', `Pas de donnée récente. Consultez ${lien}.`);
  return encart('Crues', c.niveau, `Vigilance ${COULEURS[c.niveau]}`, `${c.niveau > 1 ? 'Éloignez-vous des cours d’eau.' : 'Pas de crue annoncée.'} Rivières suivies : ${liste(b.troncons.map((t) => `${esc(t.libelle)}${aDistance(t.km)}`))}. Source : ${lien}, relevé ${heure(b.collecte_le)}.`);
}
function alerteMeteo(b) {
  const lien = '<a href="https://vigilance.meteofrance.fr/">vigilance.meteofrance.fr</a>', m = meteo(b);
  if (!m) return encart('Vigilance météo', 0, 'Indisponible', `Pas de bulletin récent. Consultez ${lien}.`);
  const quand = m.debut && new Date(m.debut) > Date.now() ? `à partir de ${heure(m.debut)}` : 'en ce moment';
  return encart('Vigilance météo', m.niveau, `Vigilance ${COULEURS[m.niveau]}`, `${m.niveau > 1 ? `${majuscule(liste(m.phenomenes))}, ${quand}, dans le département.` : 'Pas de danger particulier annoncé dans le département.'} Source : ${lien}, bulletin de ${heure(b.bulletin)}.`);
}

const CLASSES = ['', ['Mauvais', '#b23a2b'], ['Médiocre', '#d9502f'], ['Moyen', '#b87900'], ['Bon', '#5fae6f'], ['Très bon', '#1f9a5a']];
const PARAMS = [['nitrates', 'Nitrates (mg/L)', 1], ['oxygene', 'Oxygène (mg/L)', 1], ['phosphore_total', 'Phosphore total (mg/L)', 3], ['orthophosphates', 'Ortho&shy;phosphates (mg/L)', 2], ['temperature', 'Température (°C)', 1]];

function eau(d) {
  const { qualite: q, hauteur: h, nappe: n, debit: t, secheresse: s } = d;
  let titre = "L'eau de la commune", panneaux = '';
  const intro = [];

  if (dispo(q)) {
    const creux = creuxOxygene(q);
    const propres = q.stations.every((x) => Object.entries(x.parametres).every(([p, v]) => p === 'temperature' || noteAnalyse(p, v.valeur) >= 4));
    titre = `L'eau : nos cours d'eau ${propres ? 'sont propres' : 'sont à surveiller'}${creux.length ? `${propres ? ', mais' : ' et'} manquent d'oxygène l'été` : ''}`;
    intro.push(`La qualité de l'eau est mesurée sur ${liste(q.stations.map((x) => `${esc(milieu(x.cours_eau))}${aDistance(x.km)}`))}.`);
    const st = q.stations.find((x) => x.parametres.oxygene);
    if (st) {
      const o = st.parametres.oxygene, bas = o.serie.reduce((a, b) => (b[1] < a[1] ? b : a));
      panneaux += `<div class="panel chart"><h3 class="pt">${esc(majuscule(st.cours_eau))} : oxygène dans l'eau</h3>
        <div class="facts"><div><small>${majuscule(moisAn(o.date))}</small><b>${nb(o.valeur, 1)} mg/L</b></div><div><small>Plus bas (${moisAn(bas[0])})</small><b${bas[1] < 6 ? ' style="color:var(--bad)"' : ''}>${nb(bas[1], 1)} mg/L</b></div></div>
        <svg id="o2" height="200" role="img" aria-label="Oxygène dissous dans ${esc(milieu(st.cours_eau))} depuis ${o.serie[0][0].slice(0, 4)}, avec les seuils du bon état"></svg>
        <p class="src">Station « ${esc(st.libelle)} ». Au-dessus de 8 mg/L : très bon ; de 6 à 8 : bon ; de 4 à 6 : moyen. L'oxygène baisse quand l'eau est chaude et basse. Source : ${esc(q.source)}.</p></div>`;
    }
    const lignes = PARAMS.filter(([p]) => q.stations.some((x) => x.parametres[p])).map(([p, nom, dec]) => `<span>${nom}</span>${q.stations.map((x) => {
      const v = x.parametres[p];
      if (!v) return '<span>–</span>';
      const c = p === 'temperature' ? null : CLASSES[noteAnalyse(p, v.valeur)];
      return `<span>${nb(v.valeur, dec)}${c ? ` <em style="--c:${c[1]}">${c[0]}</em>` : ''}</span>`;
    }).join('')}`).join('');
    panneaux += `<div class="panel"><h3 class="pt">Dernières analyses (${jour(q.date_donnee)})</h3>
      <div class="q" style="--n:${q.stations.length}"><span class="h"></span>${q.stations.map((x) => `<span class="h">${esc(majuscule(x.cours_eau))}</span>`).join('')}<hr>${lignes}</div>
      ${source(q, 'Seuils de qualité des cours d’eau : nitrates très bon sous 10 mg/L, phosphore total très bon sous 0,05 mg/L.')}</div>`;
  } else panneaux += absent('Qualité des cours d’eau', q);

  if (dispo(h)) {
    panneaux += `<div class="panel chart"><h3 class="pt">${esc(h.libelle)}${aDistance(h.km)} : hauteur d'eau</h3>
      <div class="facts"><div><small>Pic des 60 derniers jours</small><b>${jour(h.pic[0], false)}</b></div><div><small>Dernière mesure</small><b>${jour(h.date_donnee, false)}</b></div></div>
      <svg id="hauteur" height="190" role="img" aria-label="Hauteur maximale par jour, du ${jour(h.serie_max_jour[0][0])} au ${jour(h.serie_max_jour.at(-1)[0])}"></svg>
      ${source(h, `Hauteur maximale par jour, en mm par rapport au repère de la station.${h.interrompue ? ` Les mesures sont interrompues depuis le ${jour(h.date_donnee, false)}.` : ''}`)}</div>`;
  } else panneaux += absent('Hauteur d’eau', h);

  if (dispo(n)) {
    intro.push(`La nappe d'eau souterraine est suivie à ${esc(n.libelle)}${aDistance(n.km)}.`);
    panneaux += `<div class="panel chart"><h3 class="pt">${n.km >= 3 ? `La nappe suivie la plus proche : ${esc(n.libelle)}${aDistance(n.km)}` : `La nappe sous la commune (${esc(n.libelle)})`}</h3>
      <div class="facts"><div><small>${majuscule(jour(n.date_donnee, false))}</small><b>${nb(n.profondeur, 2)} m</b></div>${n.mediane_meme_jour === null ? '' : `<div><small>Habituellement à cette date</small><b>${nb(n.mediane_meme_jour, 2)} m</b></div>`}</div>
      <svg id="nappe" height="190" role="img" aria-label="Profondeur de la nappe depuis ${moisAn(n.serie[0][0])}"></svg>
      ${source(n, `Profondeur de l'eau sous le sol : plus la courbe est haute, plus la nappe est pleine. Piézomètre ${esc(n.code_bss)}, suivi depuis ${n.suivi_depuis.slice(0, 4)}.`)}</div>`;
  } else panneaux += absent('Nappe souterraine', n);

  if (dispo(t)) {
    const m = MOIS[t.mois - 1], an = t.date_donnee.slice(0, 4), hist = t.historique_meme_mois, r = t.annees_plus_basses?.length;
    panneaux += `<div class="panel chart"><h3 class="pt">${esc(t.libelle)}${aDistance(t.km)} : ${m} année par année</h3>
      <div class="facts">${t.moyenne_mois_en_cours === null ? '' : `<div><small>${majuscule(m)} ${an} (${pluriel(t.nb_jours, 'jour', 'jours')})</small><b${t.pourcentage_normale < 50 ? ' style="color:var(--bad)"' : ''}>${nb(t.moyenne_mois_en_cours / 1000, 2)} m³/s</b></div>`}<div><small>${majuscule(m)} habituel</small><b>${nb(t.mediane_meme_mois / 1000, 2)} m³/s</b></div></div>
      <svg id="debit" height="180" role="img" aria-label="Débit moyen ${deMois(m)}, de ${hist[0][0]} à ${an}"></svg>
      ${source(t, `Débit moyen ${deMois(m)}, comparé à la médiane ${hist[0][0]}–${hist.at(-1)[0]}.${t.moyenne_mois_en_cours === null ? '' : ` ${r ? `Il a été plus bas ${r} fois sur ${hist.length} ans.` : `C'est le plus bas en ${hist.length} ans.`} Le mois n'est pas forcément fini${debitEnHausse(t) ? ', et la rivière remonte' : ''}.`}`)}</div>`;
  } else panneaux += absent('Débit de la rivière', t);

  const a = dispo(s) ? secheresse(s) : null;
  const seche = !dispo(s)
    ? '<div class="al" style="--c:var(--mute)"><b>Sécheresse</b><em>Indisponible</em><small>VigiEau ne répond pas pour le moment. Consultez vigieau.gouv.fr.</small></div>'
    : `<div class="al" style="--c:${a ? 'var(--bad)' : 'var(--good)'}"><b>Sécheresse</b><em>${a ? a.nom : 'Aucune restriction'}</em><small>${a ? 'Des usages de l’eau sont limités. Détail sur vigieau.gouv.fr.' : 'Pas de restriction d’eau en vigueur sur la commune.'} Source : VigiEau, le ${jour(s.date_donnee)}${s.statut === 'cache' ? ' (dernière valeur connue)' : ''}.</small></div>`;
  panneaux += `<div class="panel" id="alertes"><h3 class="pt">Alertes</h3>${seche}
    ${alerteCrues(d.crues)}
    ${alerteMeteo(d.meteo)}</div>`;

  remplir('eau', `<h2>${titre}</h2><p class="lede">${intro.join(' ')}</p><div class="two">${panneaux}</div>`);
  if (dispo(q) && $('o2')) dessiner('o2', (W) => dessinOxygene(W, q.stations.find((x) => x.parametres.oxygene).parametres.oxygene.serie));
  if (dispo(h)) dessiner('hauteur', (W) => dessinHauteur(W, h.serie_max_jour));
  if (dispo(n)) dessiner('nappe', (W) => dessinNappe(W, n.serie));
  if (dispo(t)) dessiner('debit', (W) => dessinDebit(W, t));
}

/* ---------- Graphiques ---------- */
// Redessine le graphique à chaque changement de largeur
function dessiner(id, fabrique) {
  const svg = $(id);
  new ResizeObserver(() => {
    const W = svg.clientWidth || 500;
    svg.setAttribute('viewBox', `0 0 ${W} ${svg.getAttribute('height') ?? svg.clientHeight}`);
    svg.innerHTML = fabrique(W);
  }).observe(svg);
}
const texte = (x, y, t, ancre = 'middle', opacite = 0.6, poids = 400) => `<text x="${x}" y="${y}" font-size="11" text-anchor="${ancre}" fill="currentColor" opacity="${opacite}" font-weight="${poids}">${t}</text>`;
const lignesAxe = (W, y, valeurs, pl, fmt = (v) => nb(v)) => valeurs.map((v) => `<line x1="${pl}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="currentColor" opacity=".12"/>${texte(pl - 5, y(v) + 4, fmt(v), 'end')}`).join('');
const courbe = (pts) => `<polyline points="${pts}" fill="none" stroke="#2f86ad" stroke-width="2.5" stroke-linejoin="round"/>`;
const temps = (serie, W, pl, pr) => {
  const t0 = Date.parse(serie[0][0]), t1 = Date.parse(serie.at(-1)[0]);
  return (d) => pl + ((Date.parse(d) - t0) / (t1 - t0 || 1)) * (W - pl - pr);
};
// Graduations rondes entre deux valeurs
function graduations(min, max) {
  const brut = (max - min) / 4, p = 10 ** Math.floor(Math.log10(brut || 1));
  const pas = [1, 2, 5, 10].map((k) => k * p).find((k) => k >= brut);
  const v = [];
  for (let x = Math.ceil(min / pas) * pas; x <= max; x += pas) v.push(Number(x.toFixed(6)));
  return v;
}

function dessinOxygene(W, serie) {
  const H = 200, pl = 26, pr = 6, pt = 8, pb = 20, max = Math.max(14, ...serie.map((p) => p[1]));
  const x = temps(serie, W, pl, pr), y = (v) => pt + (H - pt - pb) * (1 - v / max);
  const bande = (a, b, c, o) => `<rect x="${pl}" y="${y(b)}" width="${W - pl - pr}" height="${y(a) - y(b)}" fill="${c}" opacity="${o}"/>`;
  const annees = [...new Set(serie.map((p) => p[0].slice(0, 4)))].slice(1);
  return bande(8, max, '#1f9a5a', 0.1) + bande(6, 8, '#7cc48f', 0.12) + bande(4, 6, '#e8a317', 0.16) + bande(0, 4, '#d9502f', 0.14)
    + lignesAxe(W - pr, y, [0, 4, 6, 8, 12], pl) + annees.map((a) => texte(x(`${a}-01-01`), H - 5, a)).join('')
    + courbe(serie.map(([d, v]) => `${x(d).toFixed(1)},${y(v).toFixed(1)}`).join(' '))
    + serie.filter(([, v]) => v < 6).map(([d, v]) => `<circle cx="${x(d)}" cy="${y(v)}" r="4.5" fill="#d9502f"/>`).join('')
    + texte(pl + 4, y(5) + 4, 'moyen', 'start', 0.75) + texte(pl + 4, y(max) + 12, 'très bon', 'start', 0.75);
}
function dessinHauteur(W, serie) {
  const H = 190, pl = 40, pr = 6, pt = 10, pb = 20, vals = serie.map((p) => p[1]), lo = Math.min(...vals), hi = Math.max(...vals), marge = (hi - lo || 10) * 0.1;
  const min = lo - marge, max = hi + marge, x = temps(serie, W, pl, pr), y = (v) => pt + (H - pt - pb) * (1 - (v - min) / (max - min));
  const pts = serie.map(([d, v]) => `${x(d).toFixed(1)},${y(v).toFixed(1)}`).join(' '), pic = serie.reduce((a, b) => (b[1] > a[1] ? b : a)), milieu = serie[serie.length >> 1];
  return lignesAxe(W - pr, y, graduations(min, max), pl) + texte(pl, H - 5, jour(serie[0][0], false), 'start') + texte(x(milieu[0]), H - 5, jour(milieu[0], false)) + texte(W - pr, H - 5, jour(serie.at(-1)[0], false), 'end')
    + `<polygon points="${pl},${y(min)} ${pts} ${W - pr},${y(min)}" fill="#2f86ad" opacity=".22"/>${courbe(pts)}<circle cx="${x(pic[0])}" cy="${y(pic[1])}" r="4" fill="#2f86ad"/>`;
}
function dessinNappe(W, serie) {
  const H = 190, pl = 44, pr = 6, pt = 14, pb = 20, max = Math.max(...serie.map((p) => p[1])) * 1.1 || 1;
  const x = temps(serie, W, pl, pr), y = (v) => pt + (H - pt - pb) * (Math.max(0, v) / max);
  const pts = serie.map(([d, v]) => `${x(d).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const [fin, dernier] = serie.at(-1);
  const reperes = [...new Set(serie.map((p) => p[0].slice(0, 7)))].filter((m) => /-(01|07)$/.test(m)).map((m) => `${m}-01`);
  return lignesAxe(W - pr, y, graduations(0, max), pl, (v) => `${nb(v, max < 4 ? 1 : 0)} m`) + reperes.map((r) => texte(x(r), H - 5, `${r.slice(5, 7) === '01' ? 'janv.' : 'juil.'} ${r.slice(0, 4)}`)).join('') + texte(W - pr, pt - 4, 'sol ↑', 'end')
    + `<polygon points="${pl},${y(max)} ${pts} ${W - pr},${y(max)}" fill="#2f86ad" opacity=".25"/>${courbe(pts)}<circle cx="${x(fin)}" cy="${y(dernier)}" r="4" fill="#2f86ad"/>`;
}
function dessinDebit(W, t) {
  const annee = Number(t.date_donnee.slice(0, 4)), barres = [...t.historique_meme_mois];
  if (t.moyenne_mois_en_cours !== null) barres.push([annee, t.moyenne_mois_en_cours]);
  const H = 180, pl = 28, pb = 20, pt = 8, max = Math.max(...barres.map((b) => b[1])) / 1000 * 1.05, pas = (W - pl - 4) / barres.length, lb = pas * 0.78;
  const y = (v) => pt + (H - pt - pb) * (1 - v / max), med = t.mediane_meme_mois / 1000;
  return lignesAxe(W, y, graduations(0, max), pl, (v) => nb(v, max < 4 ? 1 : 0)) + barres.map(([a, v], k) => {
    const x = pl + k * pas, actuel = a === annee;
    // Pas d'étiquette juste à côté de l'année en cours : elles se chevaucheraient
    const etiquette = actuel ? texte(W - 2, H - 5, a, 'end', 1, 600) : a % 10 === 0 && W - x > 60 ? texte(x + lb / 2, H - 5, a) : '';
    return `<rect x="${x}" y="${y(v / 1000)}" width="${lb}" height="${H - pb - y(v / 1000)}" rx="1.5" fill="${actuel ? '#d9502f' : '#2f86ad'}" opacity="${actuel ? 1 : 0.75}"><title>${a} : ${nb(v / 1000, 2)} m³/s</title></rect>${etiquette}`;
  }).join('') + `<line x1="${pl}" x2="${W}" y1="${y(med)}" y2="${y(med)}" stroke="currentColor" stroke-dasharray="4 4" opacity=".7"/>${texte(pl + 4, pt + 8, `- - - médiane ${nb(med, 2)}`, 'start', 1)}`;
}

/* ---------- Ciel nocturne ---------- */
function ciel(b) {
  if (!dispo(b)) { $('ciel-commune').innerHTML = absent('Luminosité de la commune'); return; }
  const depuis = eteintDepuis(b), p = b.pourcentage_communes_plus_lumineuses;
  const baisse = b.moyenne_premiere_annee ? Math.round(100 * (b.moyenne_derniere_annee / b.moyenne_premiere_annee - 1)) : null;
  const [debut, fin] = [b.serie[0][0].slice(0, 4), b.serie.at(-1)[0].slice(0, 4)];
  const phrase = depuis ? `Le satellite détecte une probable extinction de l'éclairage public en cœur de nuit depuis ${moisAn(depuis)}.`
    : b.hors_detection ? 'La commune émet trop peu de lumière pour que le satellite repère un changement d’éclairage.'
    : b.renovations.length ? `Le satellite détecte une rénovation ou une extinction partielle de l'éclairage en ${moisAn(b.renovations.at(-1))}.`
    : 'Le satellite ne détecte pas d’extinction de l’éclairage public en cœur de nuit.';
  $('ciel-commune').innerHTML = `<p class="lede">${phrase}</p>
    <div class="panel chart"><h3 class="pt">Lumière de la commune vue par satellite, la nuit</h3>
    <div class="facts">${baisse === null || b.hors_detection ? '' : `<div><small>Entre ${debut} et ${fin}</small><b>${baisse > 0 ? '+' : baisse < 0 ? '−' : ''}${Math.abs(baisse)} %</b></div>`}${b.hors_detection ? '' : `<div><small>${p < 50 ? 'Plus éclairée que' : 'Plus sombre que'}</small><b>${p < 50 ? 100 - p : p} % des communes éclairées</b></div>`}</div>
    <svg id="lumiere" height="190" role="img" aria-label="Luminosité nocturne de la commune, mois par mois, de ${debut} à ${fin}"></svg>
    ${source(b, 'Une valeur par mois, mesurée en cœur de nuit. Plus la courbe est basse, plus la nuit est noire. Les lignes verticales marquent les extinctions détectées.')}</div>`;
  dessiner('lumiere', (W) => dessinLumiere(W, b));
}
function dessinLumiere(W, b) {
  const H = 190, pl = 30, pr = 6, pt = 18, pb = 20, max = Math.max(1, ...b.serie.map((q) => q[1])) * 1.05;
  const x = temps(b.serie, W, pl, pr), y = (v) => pt + (H - pt - pb) * (1 - v / max);
  const pts = b.serie.map(([d, v]) => `${x(d).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const annees = [...new Set(b.serie.map((q) => Number(q[0].slice(0, 4))))].filter((a) => a % (W < 450 ? 3 : 2) === 0);
  return lignesAxe(W - pr, y, graduations(0, max), pl, (v) => nb(v, max < 4 ? 1 : 0)) + annees.map((a) => texte(x(`${a}-01-01`), H - 5, a, a === Number(b.serie[0][0].slice(0, 4)) ? 'start' : 'middle')).join('')
    + `<polygon points="${pl},${y(0)} ${pts} ${W - pr},${y(0)}" fill="#e8a317" opacity=".25"/><polyline points="${pts}" fill="none" stroke="#e8a317" stroke-width="2.5" stroke-linejoin="round"/>`
    + b.extinctions.map((m) => `<line x1="${x(`${m}-01`)}" x2="${x(`${m}-01`)}" y1="${pt}" y2="${y(0)}" stroke="currentColor" stroke-dasharray="4 4" opacity=".7"/>${texte(x(`${m}-01`), pt - 6, `extinction ${m.slice(0, 4)}`, 'middle', 1)}`).join('');
}

/* ---------- Espaces naturels et gestes ---------- */
const ARBRE = '<svg viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="21" fill="#123d30"/><path d="M22 9l9 14h-5l7 11H11l7-11h-5z" fill="#d9f27a"/></svg>';
const VAGUE = '<svg viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="21" fill="#2f86ad"/><path d="M8 26c5-6 9 6 14 0s9 6 14 0" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round"/></svg>';
// Noms officiels tout en majuscules : on les rend plus lisibles (les accents manquent à la source)
const lisible = (nom) => (nom === nom.toUpperCase() ? majuscule(nom.toLowerCase()) : nom);
function espaces(b) {
  if (!dispo(b)) return remplir('espaces', `<h2>Espaces naturels</h2>${absent('Espaces naturels')}`);
  const carte = (e) => {
    const parc = e.type === 'Parc naturel régional', lien = /^https:\/\//.test(e.url ?? '') ? ` <a href="${esc(e.url)}">Voir la fiche INPN</a>.` : '';
    return `<div class="panel zone">${parc ? ARBRE : VAGUE}<div><h3>${parc ? 'Parc naturel régional ' : ''}${esc(e.nom_affiche ?? lisible(e.nom))}</h3><p>${parc ? 'La commune est dans le Parc.' : `${esc(e.type)}, en partie sur la commune.`}${lien}</p></div></div>`;
  };
  const natura = b.espaces.some((e) => e.type.startsWith('Natura'));
  remplir('espaces', `<h2>Espaces naturels</h2>${b.espaces.some((e) => e.type.startsWith('ZNIEFF')) ? '<p class="lede">Une ZNIEFF est un secteur repéré par les naturalistes pour sa richesse. Ce n’est pas une protection en soi.</p>' : ''}${b.espaces.map(carte).join('')}${natura ? '' : '<p class="src">Aucun site Natura 2000 sur la commune.</p>'}${source(b)}`);
}

// Gestes choisis selon les données : [condition, titre, texte]
function agir(d) {
  const e = dispo(d.especes_menacees) ? d.especes_menacees : { especes: [], fantomes: [] };
  const amphibiens = e.especes.filter((x) => x.groupe === 'Amphibien' && x.nom).map((x) => x.nom.toLowerCase());
  const lezard = e.fantomes.find((x) => x.latin === 'Zootoca vivipara');
  const frelon = dispo(d.invasives) && d.invasives.especes.some((x) => x.latin === 'Vespa velutina');
  const basses = dispo(d.secheresse) && d.secheresse.restriction || dispo(d.debit) && d.debit.pourcentage_normale !== null && d.debit.pourcentage_normale < 50;
  const gestes = [
    [lezard, 'Chercher le lézard vivipare', `Petit lézard brun des tourbières, prairies humides et lisières fraîches. Aucune donnée publique depuis ${lezard?.derniere_annee} : une photo dans INPN Espèces le remet sur la carte.`],
    [amphibiens.length, 'Garder les mares et les ornières', `${majuscule(liste(amphibiens.slice(0, 4)) || 'amphibiens')} en dépendent. Ne pas les combler, ne pas y mettre de poissons.`],
    [frelon, 'Signaler le frelon asiatique', 'Les nids se repèrent en hiver dans les arbres sans feuilles. Le signalement passe par la mairie ou la plateforme de votre département.'],
    [basses, 'Économiser l’eau', 'La rivière est basse pour la saison. Récupérer l’eau de pluie et pailler les massifs évite de puiser dans les ruisseaux et la nappe.'],
    [true, 'Éteindre la nuit', `${dispo(d.ciel) && eteintDepuis(d.ciel) ? 'L’éclairage public semble déjà s’éteindre en cœur de nuit : faites pareil chez vous. ' : ''}Couper l’éclairage extérieur aide les papillons de nuit, les chauves-souris et les amphibiens qui se déplacent dans le noir.`],
  ];
  remplir('agir', `<h2>Agir à mon échelle</h2><p class="lede">Des gestes choisis à partir de ce que montrent les données de la commune.</p><div class="acts">${gestes.filter((g) => g[0]).map(([, t, x]) => `<div class="act"><h3>${t}</h3><p>${esc(x)}</p></div>`).join('')}</div>`);
}

function etoiles(W) {
  let r = '', graine = 7;
  const H = $('stars').clientHeight || 260, alea = () => (graine = (graine * 16807) % 2147483647) / 2147483647;
  $('stars').setAttribute('viewBox', `0 0 ${W} ${H}`);
  for (let k = 0; k < 90; k++) r += `<circle cx="${(alea() * W).toFixed(0)}" cy="${(alea() * H).toFixed(0)}" r="${(alea() * 1.3 + 0.3).toFixed(1)}" fill="#fff" opacity="${(alea() * 0.7 + 0.2).toFixed(2)}"/>`;
  return r;
}

/* ---------- Recherche de commune et version pour les mairies ---------- */
const simple = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
async function preparerRecherche() {
  let communes;
  try { communes = await (await fetch('data/communes.json', { cache: 'no-cache' })).json(); } catch { return; } // sans la liste, pas de recherche
  $('communes').innerHTML = communes.map((c) => `<option value="${esc(c.nom)}">${esc(c.departement)}</option>`).join('');
  $('chercher').hidden = false;
  const aller = (signaler) => {
    const mot = simple($('nom-commune').value);
    if (!mot) return;
    const exactes = communes.filter((c) => simple(c.nom) === mot || c.code === mot), debut = communes.filter((c) => simple(c.nom).startsWith(mot));
    const trouvee = exactes[0] ?? (signaler && debut.length === 1 ? debut[0] : null);
    if (trouvee) location.href = `?commune=${trouvee.code}`;
    else if (signaler) $('reponse').textContent = debut.length ? 'Précisez le nom.' : `Pas encore suivie. Communes disponibles : ${liste(communes.map((c) => c.nom))}. Pour en demander une autre : page « Pour les communes », en bas.`;
  };
  $('chercher').addEventListener('submit', (e) => { e.preventDefault(); aller(true); });
  $('nom-commune').addEventListener('input', (e) => { $('reponse').textContent = ''; if (!e.inputType || e.inputType === 'insertReplacementText') aller(false); }); // choix dans la liste
}
// ?embed=1 : seulement le titre et le bilan, pour le site d'une mairie. Les liens ouvrent la page complète.
function modeMairie() {
  document.body.classList.add('embed');
  const base = document.createElement('base');
  base.href = `${location.origin}${location.pathname}?commune=${insee}`;
  base.target = '_blank';
  document.head.append(base);
  $('complete').hidden = false;
  $('complete').href = base.href;
}
function codeMairie(d) {
  const adresse = `${location.origin}${location.pathname}?commune=${d.commune.code}&embed=1`;
  $('code-mairie').value = `<iframe src="${esc(adresse)}" title="Pouls du Vivant – ${esc(d.commune.nom)}" style="width:100%;height:1080px;border:0" loading="lazy"></iframe>`;
}

/* ---------- Démarrage ---------- */
const demande = new URLSearchParams(location.search).get('commune') ?? '24100';
const insee = /^\d[\dAB]\d{3}$/.test(demande) ? demande : '24100';
preparerRecherche();
if (new URLSearchParams(location.search).get('embed') === '1') modeMairie();
try {
  const r = await fetch(`data/${insee}.json`, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const d = await r.json();
  entete(d);
  especes(d.especes_menacees);
  invasives(d.invasives);
  eau(d);
  ciel(d.ciel);
  espaces(d.espaces_naturels);
  agir(d);
  dessiner('stars', etoiles);
  codeMairie(d);
  // Les rubriques n'existaient pas au chargement : on rejoint celle demandée dans l'adresse.
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
} catch (e) {
  console.error(e);
  $('headline').textContent = 'Les données de cette commune ne sont pas disponibles';
  $('subline').textContent = 'Réessayez dans quelques minutes.';
}
