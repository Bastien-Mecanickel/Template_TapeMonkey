// ==UserScript==
// @name         Foxyz — MAJ délais commandes
// @namespace    mecanickel
// @version      0.1
// @updateURL    https://raw.githubusercontent.com/Bastien-Mecanickel/Template_TapeMonkey/main/foxyz-maj-delais.user.js
// @downloadURL  https://raw.githubusercontent.com/Bastien-Mecanickel/Template_TapeMonkey/main/foxyz-maj-delais.user.js
// @description  Récap des lignes de commande en cours d'un commercial, triées par délai négocié, sur un horizon réglable. v0.1 : LECTURE SEULE.
// @author       Bastien BARBIER
// @match        https://mecanickel.gpao-foxyz.fr/ERP/Interfaces/*
// @match        https://temp-mecanickel.gpao-foxyz.fr/ERP/Interfaces/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

/*
 * ============================================================================
 *  v0.1 = LECTURE SEULE — ce script n'écrit RIEN dans Foxyz.
 *  Uniquement deux GET (fonction lireGET, seule fonction réseau du script) :
 *    - ../Formulaires/masse_revue_exigence.php
 *        revue des exigences « en masse » native de Foxyz : toutes les lignes
 *        de commande « en cours » (livrées et annulées exclues par Foxyz),
 *        avec leur délai négocié ;
 *    - ../Tableaux/_tableau_general.php?id_tableau_foxyz=9 (non filtré)
 *        tableau Commande : commande -> commercial (+ détail si colonnes présentes).
 *  Le HTML reçu est lu avec DOMParser (aucun script exécuté, rien injecté).
 *  Aucun POST, aucun formulaire modifié, aucun bouton d'action cliqué,
 *  aucun filtre / tri / vue de tableau enregistré.
 *  L'écriture des délais arrivera en v0.3 (cf. CAHIER_DES_CHARGES.md).
 *
 *  Documentation : dossier « Outil MAJ délais commandes Foxyz » (CLAUDE.md,
 *  RAPPORT_PHASE1.md, CAHIER_DES_CHARGES.md). Tests : tests/logique.test.js.
 * ============================================================================
 *
 *  CHANGELOG
 *  0.1 - 2026-11-18 - Première version, lecture seule : panneau du Hub, récap des
 *        lignes en cours (revue de masse + T9), filtre commercial (liste issue des
 *        données, utilisateur connecté présélectionné), horizon (fin du mois, fin du
 *        mois suivant, +2 / +4 semaines, date, tout), retards inclus par défaut,
 *        recherche, tri par délai négocié, bandeau d'environnement TEMP / PROD.
 */

(function () {
  'use strict';

  // ===== DEBUT LOGIQUE MAJ DELAIS
  // Fonctions pures (aucun accès au DOM de la page ni au réseau) : testées sous
  // Node par tests/logique.test.js, qui extrait ce bloc entre les deux marqueurs.

  var NL = String.fromCharCode(10);

  /** Colonnes lues dans le tableau Commande (T9), repérées par id_foxyz_champ. */
  var CHAMPS_T9 = {
    commande:      { id: '187',  libelle: 'N° Commande' },
    commercial:    { id: '65',   libelle: 'Prénom salarié (commercial)', optionnel: true },
    idCommercial:  { id: '1736', libelle: 'commande.id_commercial_commande', optionnel: true },
    lc:            { id: '197',  libelle: 'N° Ligne commande', optionnel: true },
    of:            { id: '250',  libelle: 'N° OF', optionnel: true },
    totalHT:       { id: '743',  libelle: 'Tarif total HT ligne commande', optionnel: true },
    qteLivree:     { id: '289',  libelle: 'Qté. livrée', optionnel: true }
  };

  var SANS_COMMERCIAL = 'Commercial inconnu';

  /** Espaces multiples / insécables -> un espace, bords retirés. */
  function propre(s) {
    return String(s === undefined || s === null ? '' : s).replace(/[\s ]+/g, ' ').trim();
  }

  /**
   * Date Foxyz -> Date locale (minuit), ou null si vide / invalide.
   * Formats : "16/11/2026", "16/11/26", "2026-11-16". "30/11/-1" et
   * "0000-00-00" (dates vides de Foxyz) -> null.
   */
  function lireDate(texte) {
    var s = String(texte || '');
    var m = s.match(/(\d{2})\/(\d{2})\/(\d{4})/);
    if (m) { return new Date(+m[3], +m[2] - 1, +m[1]); }
    m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
    if (m && m[1] !== '0000') { return new Date(+m[1], +m[2] - 1, +m[3]); }
    m = s.match(/(\d{2})\/(\d{2})\/(\d{2})(?!\d)/);
    if (m) { return new Date(2000 + (+m[3]), +m[2] - 1, +m[1]); }
    return null;
  }

  function cleJour(d) {
    return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
  }

  function deuxChiffres(n) { return (n < 10 ? '0' : '') + n; }

  /** Date -> "jj/mm/aaaa" ('' si null). */
  function formatDate(d) {
    if (!d) { return ''; }
    return deuxChiffres(d.getDate()) + '/' + deuxChiffres(d.getMonth() + 1) + '/' + d.getFullYear();
  }

  /** Date -> "aaaa-mm-jj" (format des champs date de Foxyz). */
  function isoDate(d) {
    if (!d) { return ''; }
    return d.getFullYear() + '-' + deuxChiffres(d.getMonth() + 1) + '-' + deuxChiffres(d.getDate());
  }

  /**
   * Revue des exigences en masse (masse_revue_exigence.php).
   * Structure relevée sur TEMP et PROD le 18/11/2026 :
   *   div#titre_N (nom du client) + div#detail_N contenant un <table> par commande ;
   *   1er <th> du tableau = « RÉF. CDE CLIENT (Contact) » ;
   *   une ligne <tr id="lc_<LC>"> de 8 cellules par ligne de commande :
   *     0 désignation (<b>) + « LC. n : » + détail · 1 quantité · 2 créée le ·
   *     3 validée le (ou « Revue en cours de validation ») · 4 #dc_<LC> souhaitée le ·
   *     5 #dp_<LC> planifiée le (30/11/-1 = vide) · 6 input#delai_<LC> négociée le ·
   *     7 boutons, dont #print_<LC> onclick="imprimer_modif('<LC>','<id_commande>')".
   * Lève une erreur claire si la structure ne correspond plus.
   */
  function parserRevueMasse(doc) {
    var trs = doc.querySelectorAll('tr[id^="lc_"]');
    if (!trs.length) {
      if (doc.querySelector('#filtre') || /Revue des exigences/.test(doc.body ? doc.body.textContent : '')) {
        return []; // page valide mais aucune ligne en cours
      }
      throw new Error('Revue des exigences en masse illisible : Foxyz a peut-être changé cette page.');
    }
    var lignes = [], anomalies = [];
    Array.prototype.forEach.call(trs, function (tr) {
      var lc = tr.id.slice(3);
      var c = tr.cells;
      var champDelai = doc.getElementById('delai_' + lc);
      var bPrint = doc.getElementById('print_' + lc);
      var m = bPrint ? String(bPrint.getAttribute('onclick') || '').match(/imprimer_modif\(\s*'(\d+)'\s*,\s*'(\d+)'/) : null;
      if (!/^\d+$/.test(lc) || c.length < 8 || !champDelai || !m) {
        anomalies.push(lc);
        return;
      }
      // Client : titre du bloc (#titre_N) qui correspond au bloc #detail_N de la ligne.
      var bloc = tr.closest('[id^="detail_"]');
      var titre = bloc ? doc.getElementById('titre_' + bloc.id.slice(7)) : null;
      // Réf. commande client et contact : « REF (Contact) », contact = dernière parenthèse.
      var table = tr.closest('table');
      var entete = propre(table && table.querySelector('th') ? table.querySelector('th').textContent : '');
      var mc = entete.match(/^(.*?)\s*\(([^()]*)\)\s*$/);
      var b = c[0].querySelector('b');
      var designation = propre(b ? b.textContent : c[0].textContent);
      var detail = propre(c[0].textContent).replace(designation, '').replace(/^\s*LC\.\s*\d+\s*:\s*/, '');
      var validee = propre(c[3].textContent);
      var valeurDelai = champDelai.getAttribute('value') || champDelai.value || '';
      lignes.push({
        lc: lc,
        commande: m[2],
        client: propre(titre ? titre.textContent : ''),
        refClient: mc ? propre(mc[1]) : entete,
        contact: mc ? propre(mc[2]) : '',
        designation: designation,
        detail: propre(detail),
        quantite: propre(c[1].textContent),
        creee: lireDate(c[2].textContent),
        revueValidee: !!lireDate(validee),
        validee: lireDate(validee),
        souhaitee: lireDate(c[4].textContent),
        planifiee: lireDate(c[5].textContent),
        negociee: lireDate(valeurDelai),
        negocieeIso: valeurDelai
      });
    });
    if (anomalies.length) {
      throw new Error('Revue des exigences en masse : ' + anomalies.length + ' ligne(s) au format inattendu (LC ' +
        anomalies.slice(0, 5).join(', ') + '). Foxyz a peut-être changé cette page : outil arrêté par sécurité.');
    }
    return lignes;
  }

  /**
   * Tableau général Foxyz : colonnes repérées par id_foxyz_champ, jamais par
   * position. Un champ { optionnel: true } absent ne bloque pas (valeur '').
   * Renvoie { lignes, presentes } (presentes = noms des champs trouvés).
   */
  function parserTableau(doc, champs, nomTableau) {
    var table = doc.querySelector('.tableau_data table') || doc.querySelector('table');
    if (!table) { throw new Error('Impossible de trouver le tableau « ' + nomTableau + ' » dans la réponse de Foxyz.'); }
    var ths = table.querySelectorAll('thead tr:first-child th');
    if (!ths.length) { ths = table.querySelectorAll('thead th'); }
    var index = {}, manquantes = [], presentes = [];
    Object.keys(champs).forEach(function (nom) {
      var pos = -1;
      Array.prototype.forEach.call(ths, function (th, i) {
        if (pos !== -1) { return; }
        if (th.getAttribute('id_foxyz_champ') === champs[nom].id || th.querySelector('[id_foxyz_champ="' + champs[nom].id + '"]')) { pos = i; }
      });
      if (pos !== -1) { index[nom] = pos; presentes.push(nom); } else if (!champs[nom].optionnel) { manquantes.push(champs[nom].libelle); }
    });
    if (manquantes.length) {
      throw new Error('Il manque des colonnes dans votre vue du tableau « ' + nomTableau + ' » : ' + manquantes.join(', ') +
        '. Les afficher dans Foxyz (Personnaliser > colonnes). C\'est un réglage d\'affichage, pas une panne de l\'outil.');
    }
    // Ne jamais sauter la première ligne du tbody : les indicateurs sont dans le thead.
    var lignes = [];
    Array.prototype.forEach.call(table.querySelectorAll('tbody tr'), function (tr) {
      var c = tr.cells, l = {}, ok = true;
      Object.keys(champs).forEach(function (nom) {
        if (index[nom] === undefined) { l[nom] = ''; return; }
        if (!c[index[nom]]) { ok = false; return; }
        l[nom] = propre(c[index[nom]].textContent);
      });
      if (ok) { lignes.push(l); }
    });
    return { lignes: lignes, presentes: presentes };
  }

  /**
   * T9 -> { parCommande: { n°: commercial }, parLC: { LC: {of, totalHT, qteLivree} },
   *         avertissements: [] }.
   * Commercial = #65 (prénom). Repli : #1736 (id) affiché « Commercial n°X ».
   */
  function indexerT9(t9) {
    var avertissements = [];
    var aPrenom = t9.presentes.indexOf('commercial') !== -1;
    var aId = t9.presentes.indexOf('idCommercial') !== -1;
    if (!aPrenom && !aId) {
      throw new Error('Il manque la colonne « Prénom salarié » (commercial) dans votre vue du tableau Commande. ' +
        'L\'afficher dans Foxyz (Personnaliser > colonnes).');
    }
    if (!aPrenom) {
      avertissements.push('Colonne « Prénom salarié » absente de votre vue du tableau Commande : commerciaux affichés par numéro. Ajoutez-la pour voir les prénoms.');
    }
    if (t9.presentes.indexOf('lc') === -1) {
      avertissements.push('Ajoutez la colonne « N° Ligne commande » à votre vue du tableau Commande pour voir OF, total HT et quantité livrée.');
    }
    var parCommande = {}, parLC = {};
    t9.lignes.forEach(function (l) {
      if (!/^\d+$/.test(l.commande)) { return; }
      var com = aPrenom ? l.commercial : (/^\d+$/.test(l.idCommercial) && l.idCommercial !== '0' ? 'Commercial n°' + l.idCommercial : '');
      if (com && com !== '-' && !parCommande[l.commande]) { parCommande[l.commande] = com; }
      if (/^\d+$/.test(l.lc)) {
        parLC[l.lc] = {
          of: /^\d+$/.test(l.of) && l.of !== '0' ? l.of : '',
          totalHT: l.totalHT && l.totalHT !== '-' ? l.totalHT : '',
          qteLivree: l.qteLivree && l.qteLivree !== '-' ? l.qteLivree : ''
        };
      }
    });
    return { parCommande: parCommande, parLC: parLC, avertissements: avertissements };
  }

  /** Assemble les lignes du récap : revue de masse + commercial + enrichissement T9. */
  function construireLignes(revue, index) {
    return revue.map(function (r) {
      var e = index.parLC[r.lc] || {};
      var o = {};
      Object.keys(r).forEach(function (k) { o[k] = r[k]; });
      o.commercial = index.parCommande[r.commande] || SANS_COMMERCIAL;
      o.of = e.of || '';
      o.totalHT = e.totalHT || '';
      o.qteLivree = e.qteLivree || '';
      return o;
    });
  }

  /**
   * Date de fin d'horizon (incluse) ou null (= sans limite).
   * Codes : fin_mois, fin_mois_suivant, 2sem, 4sem, date (dateLibre), tout.
   */
  function finHorizon(code, aujourdhui, dateLibre) {
    var a = aujourdhui;
    switch (code) {
      case 'fin_mois': return new Date(a.getFullYear(), a.getMonth() + 1, 0);
      case 'fin_mois_suivant': return new Date(a.getFullYear(), a.getMonth() + 2, 0);
      case '2sem': return new Date(a.getFullYear(), a.getMonth(), a.getDate() + 14);
      case '4sem': return new Date(a.getFullYear(), a.getMonth(), a.getDate() + 28);
      case 'date': return dateLibre || null;
      default: return null;
    }
  }

  function estEnRetard(l, aujourdhui) {
    return !!l.negociee && cleJour(l.negociee) < cleJour(aujourdhui);
  }

  /** Normalise pour la recherche : minuscules, sans accents. */
  function sansAccent(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  }

  /**
   * Filtre et trie les lignes.
   * f = { commercial ('*' = tous), fin (Date|null), retards (bool), recherche, aujourdhui }.
   * Une ligne sans délai négocié est toujours gardée (à traiter en priorité).
   * Tri : délai négocié croissant (sans délai en tête), puis commande, puis LC.
   */
  function filtrerLignes(lignes, f) {
    var q = sansAccent(propre(f.recherche));
    var fin = f.fin ? cleJour(f.fin) : null;
    var res = lignes.filter(function (l) {
      if (f.commercial && f.commercial !== '*' && l.commercial !== f.commercial) { return false; }
      if (l.negociee) {
        if (fin !== null && cleJour(l.negociee) > fin) { return false; }
        if (!f.retards && estEnRetard(l, f.aujourdhui)) { return false; }
      }
      if (q) {
        var texte = sansAccent([l.commande, l.lc, l.client, l.refClient, l.contact, l.designation, l.detail, l.of].join(' '));
        if (texte.indexOf(q) === -1) { return false; }
      }
      return true;
    });
    res.sort(function (a, b) {
      var da = a.negociee ? cleJour(a.negociee) : 0, db = b.negociee ? cleJour(b.negociee) : 0;
      if (da !== db) { return da - db; }
      if (+a.commande !== +b.commande) { return +a.commande - +b.commande; }
      return +a.lc - +b.lc;
    });
    return res;
  }

  /** Liste triée des commerciaux présents (« Commercial inconnu » en dernier). */
  function listeCommerciaux(lignes) {
    var vus = {};
    lignes.forEach(function (l) { vus[l.commercial] = true; });
    return Object.keys(vus).sort(function (a, b) {
      if (a === SANS_COMMERCIAL) { return 1; }
      if (b === SANS_COMMERCIAL) { return -1; }
      return a.localeCompare(b);
    });
  }

  /**
   * Prénom de l'utilisateur connecté. Source 1 : champ caché #id_employe_detail
   * (« Prénom NOM »). Source 2 : titre de page « ERP : Prénom NOM ».
   */
  function prenomUtilisateur(nomComplet, titre) {
    var n = propre(nomComplet);
    if (n) { return n.split(' ')[0]; }
    var m = String(titre || '').match(/^ERP\s*:\s*(\S+)/);
    return m ? m[1] : '';
  }

  /** Environnement d'après le nom d'hôte. */
  function environnement(hote) {
    return /^temp-/.test(String(hote || '')) ? 'TEMP' : 'PROD';
  }

  /** Chemin de fiche autorisé pour les liens (ouverture dans un nouvel onglet). */
  function cheminFicheValide(chemin) {
    return /^\.\.\/Formulaires\/[a-z_]+\.php\?[a-z_]+=\d+$/.test(String(chemin || ''));
  }

  // ===== FIN LOGIQUE MAJ DELAIS

  // =========================================================================
  //  RÉSEAU — LECTURE SEULE (GET)
  // =========================================================================

  var URL_REVUE = '/Formulaires/masse_revue_exigence.php';
  var URL_T9 = '/Tableaux/_tableau_general.php?id_tableau_foxyz=9&input_s0=&etat_group_foxyz=&etat_somme_foxyz=&etat_champs_foxyz=';

  function base() {
    return location.origin + location.pathname.replace(/\/Interfaces\/.*$/, '');
  }

  /** Seule fonction réseau de la v0.1 : un GET, rien d'autre. */
  function lireGET(chemin) {
    return fetch(base() + chemin, { method: 'GET', credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest' } })
      .then(function (r) {
        if (!r.ok) { throw new Error('Foxyz a répondu ' + r.status + ' (' + chemin.split('?')[0] + ')'); }
        return r.text();
      })
      .then(function (html) {
        // Session expirée : Foxyz répond 200 avec une page très courte.
        if (html.length < 2000 && (/Il faut (&ecirc;|ê)tre connect/.test(html) || !/<table|lc_|titre_/.test(html))) {
          throw new Error('Session Foxyz expirée : reconnectez-vous puis cliquez sur Actualiser.');
        }
        return html;
      });
  }

  function lireDoc(html) {
    return new DOMParser().parseFromString(html, 'text/html');
  }

  /** Charge et assemble les données. */
  async function charger() {
    var t0 = Date.now();
    var reponses = await Promise.all([lireGET(URL_REVUE), lireGET(URL_T9)]);
    var revue = parserRevueMasse(lireDoc(reponses[0]));
    var index = indexerT9(parserTableau(lireDoc(reponses[1]), CHAMPS_T9, 'Commande'));
    var lignes = construireLignes(revue, index);
    var sans = lignes.filter(function (l) { return l.commercial === SANS_COMMERCIAL; }).length;
    var avert = index.avertissements.slice();
    if (sans) { avert.push(sans + ' ligne(s) dont la commande est introuvable dans le tableau Commande : regroupées sous « ' + SANS_COMMERCIAL + ' ».'); }
    return { lignes: lignes, avertissements: avert, duree: Date.now() - t0, octets: reponses[0].length + reponses[1].length };
  }

  // =========================================================================
  //  LIENS VERS LES FICHES (nouvel onglet, comme un clic de l'utilisateur)
  // =========================================================================

  // Hash propre à cet outil (différent de celui de foxyz-suivi-of, pour ne
  // jamais ouvrir deux fois la même fiche quand les deux scripts sont installés).
  var HASH_FICHE = '#foxyz_delais_fiche=';

  function urlInterfaces() {
    return location.origin + location.pathname.replace(/\/Interfaces\/.*$/, '/Interfaces/');
  }

  function urlFiche(chemin) {
    return urlInterfaces() + HASH_FICHE + encodeURIComponent(chemin);
  }

  function traiterHash() {
    var h = location.hash || '';
    if (h.indexOf(HASH_FICHE) !== 0) { return; }
    var chemin = '';
    try { chemin = decodeURIComponent(h.slice(HASH_FICHE.length)); } catch (e) { chemin = ''; }
    history.replaceState(null, '', location.pathname + location.search);
    if (cheminFicheValide(chemin)) {
      setTimeout(function () { window.ouvrir_popup_total(chemin); }, 400);
    } else {
      console.warn('[Foxyz-delais] fiche refusée :', chemin);
    }
  }

  // =========================================================================
  //  INTERFACE
  // =========================================================================

  var COULEUR = '#CB4315';
  var ENV = environnement(location.hostname);

  var etat = {
    donnees: null, commercial: null, horizon: 'fin_mois', dateLibre: null,
    retards: true, recherche: '', horodatage: null
  };
  var refs = null;

  var CSS = [
    '#foxyz_maj_delais td{padding:5px 8px;border-bottom:1px solid #ddd;vertical-align:top;}',
    '#foxyz_maj_delais th{position:sticky;top:0;z-index:1;background:#f4f4f4;text-align:left;padding:7px 8px;border-bottom:1px solid #bbb;white-space:nowrap;}',
    // width/min-width : Foxyz impose une largeur à tous les <button>.
    '#foxyz_maj_delais button{width:auto !important;min-width:0 !important;margin:0;}',
    '#foxyz_maj_delais .mjd-btn{font-size:12px;padding:4px 10px;border:1px solid #ccc;background:#fff;border-radius:4px;cursor:pointer;}',
    '#foxyz_maj_delais .mjd-btn:hover{border-color:' + COULEUR + ';}',
    '#foxyz_maj_delais a.mjd-lien{color:' + COULEUR + ';text-decoration:none;font-weight:bold;}',
    '#foxyz_maj_delais a.mjd-lien:hover{text-decoration:underline;}',
    '#foxyz_maj_delais tr.mjd-retard td.mjd-neg{color:#B71C1C;font-weight:bold;}',
    '#foxyz_maj_delais .mjd-gris{color:#888;font-size:11px;}',
    '#foxyz_maj_delais .mjd-badge{display:inline-block;font-size:11px;border-radius:8px;padding:1px 6px;margin-left:4px;}',
    '#foxyz_maj_delais input[type=date],#foxyz_maj_delais select,#foxyz_maj_delais input[type=search]{font-size:13px;padding:3px 5px;width:auto !important;}'
  ].join(NL);

  function style(el, css) { el.style.cssText = css; return el; }

  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function creerPanneau() {
    var fond = style(document.createElement('div'), 'position:fixed;inset:0;z-index:999990;background:rgba(0,0,0,.35);font-family:sans-serif;');
    fond.id = 'foxyz_maj_delais';
    var css = document.createElement('style');
    css.textContent = CSS;
    fond.appendChild(css);
    var boite = style(document.createElement('div'), 'position:absolute;inset:16px;background:#fff;border-radius:8px;box-shadow:0 4px 24px rgba(0,0,0,.4);display:flex;flex-direction:column;overflow:hidden;font-size:13px;color:#222;');
    fond.appendChild(boite);

    var couleurEnv = ENV === 'PROD' ? '#B71C1C' : '#2E7D32';
    var entete = style(document.createElement('div'), 'display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:10px 14px;border-bottom:2px solid ' + COULEUR + ';');
    entete.innerHTML =
      '<b style="color:' + COULEUR + ';font-size:16px;">MAJ délais commandes</b>' +
      '<span title="Environnement Foxyz de cet onglet" style="background:' + couleurEnv + ';color:#fff;font-weight:bold;border-radius:4px;padding:2px 10px;letter-spacing:1px;">' + ENV + '</span>' +
      '<span class="mjd-gris">v0.1 — lecture seule</span>' +
      '<label>Commercial <select data-r="commercial"></select></label>' +
      '<label>Horizon <select data-r="horizon">' +
        '<option value="fin_mois">Fin du mois</option>' +
        '<option value="fin_mois_suivant">Fin du mois suivant</option>' +
        '<option value="2sem">+2 semaines</option>' +
        '<option value="4sem">+4 semaines</option>' +
        '<option value="date">Jusqu\'au…</option>' +
        '<option value="tout">Tout</option>' +
      '</select></label>' +
      '<input type="date" data-r="datelibre" style="display:none;">' +
      '<label><input type="checkbox" data-r="retards" checked> Inclure les retards</label>' +
      '<input type="search" data-r="recherche" placeholder="Rechercher (client, cde, LC, article…)" style="width:240px;">' +
      '<span style="flex:1"></span>' +
      '<button data-r="actualiser" style="font-size:12px;padding:5px 12px;background:' + COULEUR + ';color:#fff;border:0;border-radius:4px;cursor:pointer;">Actualiser</button>' +
      '<span data-r="fermer" title="Fermer" style="cursor:pointer;font-weight:bold;font-size:20px;color:#888;padding:0 6px;">✕</span>' +
      '<div data-r="compteurs" style="flex-basis:100%;font-weight:bold;"></div>' +
      '<div data-r="horodatage" style="flex-basis:100%;color:#777;font-size:11px;"></div>';
    boite.appendChild(entete);

    var bandeau = style(document.createElement('div'), 'display:none;padding:8px 14px;background:#FDECEA;color:#B71C1C;border-bottom:1px solid #F5C6CB;white-space:pre-wrap;');
    boite.appendChild(bandeau);
    var info = style(document.createElement('div'), 'display:none;padding:6px 14px;background:#FFF8E1;color:#6D4C00;border-bottom:1px solid #FFE082;white-space:pre-wrap;font-size:12px;');
    boite.appendChild(info);
    var corps = style(document.createElement('div'), 'flex:1;overflow:auto;');
    boite.appendChild(corps);

    function q(nom) { return entete.querySelector('[data-r="' + nom + '"]'); }
    var r = {
      fond: fond, corps: corps, bandeau: bandeau, info: info,
      commercial: q('commercial'), horizon: q('horizon'), datelibre: q('datelibre'),
      retards: q('retards'), recherche: q('recherche'), compteurs: q('compteurs'), horodatage: q('horodatage')
    };
    r.commercial.onchange = function () { etat.commercial = r.commercial.value; rendre(); };
    r.horizon.onchange = function () {
      etat.horizon = r.horizon.value;
      r.datelibre.style.display = etat.horizon === 'date' ? '' : 'none';
      rendre();
    };
    r.datelibre.onchange = function () { etat.dateLibre = lireDate(r.datelibre.value); rendre(); };
    r.retards.onchange = function () { etat.retards = r.retards.checked; rendre(); };
    r.recherche.oninput = function () { etat.recherche = r.recherche.value; rendre(); };
    q('actualiser').onclick = function () { lancerChargement(); };
    q('fermer').onclick = fermerPanneau;
    // Liens vers les fiches : nouvel onglet (le panneau masque la page Foxyz).
    corps.addEventListener('click', function (ev) {
      var a = ev.target.closest('a[data-fiche]');
      if (!a) { return; }
      ev.preventDefault();
      window.open(urlFiche(a.getAttribute('data-fiche')), '_blank');
    });
    r.horizon.value = etat.horizon;
    r.retards.checked = etat.retards;
    document.body.appendChild(fond);
    return r;
  }

  function fermerPanneau() {
    if (!refs) { return; }
    refs.fond.remove();
    refs = null;
    etat.donnees = null;
  }

  function ouvrirPanneau() {
    if (refs) { refs.fond.style.display = 'block'; return; }
    refs = creerPanneau();
    lancerChargement();
  }

  async function lancerChargement() {
    if (!refs) { return; }
    refs.bandeau.style.display = 'none';
    refs.info.style.display = 'none';
    refs.compteurs.textContent = '';
    refs.corps.innerHTML = '<div style="padding:40px;text-align:center;color:#555;font-size:14px;">Chargement…</div>';
    try {
      var d = await charger();
      if (!refs) { return; }
      etat.donnees = d;
      etat.horodatage = new Date();
      var champMoi = document.querySelector('#id_employe_detail');
      var moi = prenomUtilisateur(champMoi ? champMoi.value : '', document.title);
      var commerciaux = listeCommerciaux(d.lignes);
      if (etat.commercial === null) { etat.commercial = commerciaux.indexOf(moi) !== -1 ? moi : '*'; }
      refs.commercial.innerHTML = commerciaux.map(function (c) {
        return '<option value="' + esc(c) + '">' + esc(c) + '</option>';
      }).join('') + '<option value="*">Tous</option>';
      refs.commercial.value = commerciaux.indexOf(etat.commercial) !== -1 ? etat.commercial : '*';
      etat.commercial = refs.commercial.value;
      if (d.avertissements.length) {
        refs.info.textContent = d.avertissements.join(NL);
        refs.info.style.display = 'block';
      }
      refs.horodatage.textContent = 'Chargé le ' + formatDate(etat.horodatage) + ' à ' + etat.horodatage.toTimeString().slice(0, 5) +
        ' — ' + d.lignes.length + ' lignes en cours dans Foxyz (' + (d.octets / 1048576).toFixed(1) + ' Mo, ' + (d.duree / 1000).toFixed(1) + ' s)';
      rendre();
    } catch (e) {
      if (!refs) { return; }
      etat.donnees = null;
      refs.corps.innerHTML = '';
      refs.bandeau.textContent = 'Échec du chargement : aucun récap affiché.' + NL + e.message;
      refs.bandeau.style.display = 'block';
      console.error('[Foxyz-delais]', e);
    }
  }

  function lienCde(l) {
    var chemin = '../Formulaires/revue_contrat.php?id_commande=' + l.commande;
    return '<a href="#" class="mjd-lien" data-fiche="' + esc(chemin) + '" title="Ouvrir la revue des exigences de la commande ' + esc(l.commande) + ' (nouvel onglet)">Cde ' + esc(l.commande) + '</a>';
  }

  function rendre() {
    if (!refs || !etat.donnees) { return; }
    var aujourdhui = new Date();
    aujourdhui = new Date(aujourdhui.getFullYear(), aujourdhui.getMonth(), aujourdhui.getDate());
    var fin = finHorizon(etat.horizon, aujourdhui, etat.dateLibre);
    var lignes = filtrerLignes(etat.donnees.lignes, {
      commercial: etat.commercial, fin: fin, retards: etat.retards, recherche: etat.recherche, aujourdhui: aujourdhui
    });
    var nbRetard = lignes.filter(function (l) { return estEnRetard(l, aujourdhui); }).length;
    var nbSansDelai = lignes.filter(function (l) { return !l.negociee; }).length;
    refs.compteurs.innerHTML = esc(lignes.length) + ' ligne(s)' +
      (nbRetard ? ' · <span style="color:#B71C1C;">' + nbRetard + ' en retard</span>' : '') +
      (nbSansDelai ? ' · <span style="color:#6D4C00;">' + nbSansDelai + ' sans délai négocié</span>' : '') +
      (fin ? ' <span class="mjd-gris">(délai négocié jusqu\'au ' + formatDate(fin) + ')</span>' : '');

    var avecOF = etat.donnees.lignes.some(function (l) { return l.of || l.totalHT; });
    var h = '<table style="border-collapse:collapse;width:100%;"><thead><tr>' +
      '<th>Cde</th><th>LC</th><th>Client</th><th>Réf. client</th><th>Article / désignation</th><th>Qté</th>' +
      (avecOF ? '<th>OF</th><th>Total HT</th>' : '') +
      '<th>Souhaitée</th><th>Planifiée</th><th>Négociée</th>' +
      (etat.commercial === '*' ? '<th>Commercial</th>' : '') +
      '</tr></thead><tbody>';
    if (!lignes.length) {
      h += '<tr><td colspan="14" style="padding:30px;text-align:center;color:#777;">Aucune ligne sur cet horizon.</td></tr>';
    }
    lignes.forEach(function (l) {
      var retard = estEnRetard(l, aujourdhui);
      var qte = esc(l.quantite);
      if (l.qteLivree && l.qteLivree !== '0' && l.qteLivree !== '0,00') {
        qte += '<span class="mjd-badge" style="background:#E3F2FD;color:#0D47A1;" title="Livraison partielle">livré ' + esc(l.qteLivree) + '</span>';
      }
      h += '<tr class="' + (retard ? 'mjd-retard' : '') + '">' +
        '<td style="white-space:nowrap;">' + lienCde(l) + '</td>' +
        '<td>' + esc(l.lc) + '</td>' +
        '<td>' + esc(l.client) + '</td>' +
        '<td>' + esc(l.refClient) + (l.contact ? '<div class="mjd-gris">' + esc(l.contact) + '</div>' : '') + '</td>' +
        '<td title="' + esc(l.detail) + '" style="max-width:380px;">' + esc(l.designation) +
          (l.revueValidee ? '' : '<span class="mjd-badge" style="background:#FFF3E0;color:#E65100;">revue non validée</span>') + '</td>' +
        '<td style="white-space:nowrap;">' + qte + '</td>' +
        (avecOF ? '<td>' + esc(l.of) + '</td><td style="white-space:nowrap;">' + esc(l.totalHT) + '</td>' : '') +
        '<td style="white-space:nowrap;">' + formatDate(l.souhaitee) + '</td>' +
        '<td style="white-space:nowrap;">' + formatDate(l.planifiee) + '</td>' +
        '<td class="mjd-neg" style="white-space:nowrap;">' + (l.negociee ? formatDate(l.negociee) : '<i>vide</i>') + (retard ? ' ▲' : '') + '</td>' +
        (etat.commercial === '*' ? '<td>' + esc(l.commercial) + '</td>' : '') +
        '</tr>';
    });
    h += '</tbody></table>';
    refs.corps.innerHTML = h;
  }

  // =========================================================================
  //  DÉMARRAGE
  // =========================================================================

  function waitForReady() {
    return new Promise(function (resolve) {
      var t = setInterval(function () {
        if (window.$ && typeof window.ouvrir_popup_total === 'function' && document.body) { clearInterval(t); resolve(); }
      }, 200);
    });
  }

  function connecterHub(outil) {
    var t0 = Date.now();
    var t = setInterval(function () {
      if (window.__foxyz_hub__) {
        clearInterval(t);
        window.__foxyz_hub__.enregistrer(outil);
      } else if (Date.now() - t0 > 10000) {
        clearInterval(t);
        console.warn('[Foxyz-delais] Hub introuvable, outil non enregistre.');
      }
    }, 200);
  }

  waitForReady().then(function () {
    connecterHub({ id: 'maj_delais', label: 'MAJ délais commandes', icone: 'DL', categorie: 'saisie', onOpen: ouvrirPanneau });
    traiterHash();
    console.log('[Foxyz-delais] pret v0.1 (' + ENV + ', lecture seule)');
  });
})();
