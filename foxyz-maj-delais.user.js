// ==UserScript==
// @name         Foxyz — MAJ délais commandes
// @namespace    mecanickel
// @version      1.3
// @updateURL    https://raw.githubusercontent.com/Bastien-Mecanickel/Template_TapeMonkey/main/foxyz-maj-delais.user.js
// @downloadURL  https://raw.githubusercontent.com/Bastien-Mecanickel/Template_TapeMonkey/main/foxyz-maj-delais.user.js
// @description  Récap des lignes de commande en cours d'un commercial, triées par délai négocié, sur un horizon réglable ; saisie des nouveaux délais. Écriture réelle du délai négocié (TEMP et PROD), avec contrôle de concurrence et relecture.
// @author       Bastien BARBIER
// @match        https://mecanickel.gpao-foxyz.fr/ERP/Interfaces/*
// @match        https://temp-mecanickel.gpao-foxyz.fr/ERP/Interfaces/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

/*
 * ============================================================================
 *  v1.0 = ÉCRITURE RÉELLE SUR TEMP ET PROD (passage PROD validé par Bastien
 *  le 03/12/2026). En PROD, confirmation en tapant le nombre de lignes.
 *  Pour revenir en simulation sur PROD : ECRITURE_PROD_AUTORISEE = false.
 *
 *  Lectures (fonction lireGET) :
 *    - ../Formulaires/masse_revue_exigence.php
 *        revue des exigences « en masse » native de Foxyz : toutes les lignes
 *        de commande « en cours » (livrées et annulées exclues par Foxyz),
 *        avec leur délai négocié ; relue aussi juste avant d'écrire
 *        (concurrence) et juste après (vérification) ;
 *    - ../Tableaux/_tableau_general.php?id_tableau_foxyz=9 (non filtré)
 *        tableau Commande : commande -> commercial (+ détail si colonnes présentes).
 *  Le HTML reçu est lu avec DOMParser (aucun script exécuté, rien injecté).
 *
 *  Note du motif (v1.2+, TEMP seulement tant que NOTE_PROD_AUTORISEE = false) :
 *    posterFormulaire(), appelée uniquement par enregistrerDiscussion() et posterMessage() :
 *    POST ../Lien_bdd/enregistrer_discussion.php (création de la discussion
 *         « Suivi des délais » de la commande si absente, ou ajout de participants) ;
 *    POST ../Lien_bdd/enregistrer_discussion_message.php (un message par commande).
 *    basculerCloture() : GET ../Lien_bdd/enregistrer_discussion.php?id_discussion=N&fin_relle=oui|non
 *         (boutons natifs Clôturer / Rouvrir ; la clôture ne supprime aucun message).
 *    Mêmes requêtes que les boutons natifs d'une discussion. Aucun message n'est
 *    jamais supprimé ni modifié par l'outil (historique conservé).
 *
 *  Écriture du délai (fonction ecrireDelai) :
 *    POST ../Lien_bdd/modifier_ligne_commande.php?id_ligne=<LC>
 *         date_saisi_info=<AAAA-M-J H:M:S>&delai_<LC>=<AAAA-MM-JJ>
 *    = le bouton natif « Enregistrer » d'une ligne de la revue de masse.
 *    Ne valide pas la revue, n'imprime pas d'ARC, n'envoie pas de mail.
 *    Une ligne à la fois ; arrêt après 3 échecs consécutifs ; Foxyz répond
 *    « success » même quand il n'écrit rien, d'où la relecture obligatoire.
 *  Jamais : enregistrer_revue_contrat, bouton .bouton_enregistrer, Imprimer /
 *  Envoyer, filtre / tri / vue de tableau, écriture en parallèle.
 *  Le journal CSV est fabriqué dans le navigateur et téléchargé sur clic.
 *
 *  Documentation : dossier « Outil MAJ délais commandes Foxyz » (CLAUDE.md,
 *  RAPPORT_PHASE1.md, CAHIER_DES_CHARGES.md). Tests : tests/logique.test.js.
 * ============================================================================
 *
 *  CHANGELOG
 *  1.3 - 2026-12-03 - Participants et clôture de la discussion « Suivi des délais » (TEMP uniquement) :
 *        - bouton « Participants… » : liste réglable des salariés que l'outil peut proposer de
 *          prévenir (vide par défaut, enregistrée dans ce navigateur) ;
 *        - aperçu : « Prévenir aussi » (cases décochées par défaut). Une personne cochée est
 *          ajoutée comme participant de la discussion (notifiée, peut répondre) ; la discussion
 *          est rouverte si besoin et laissée ouverte ;
 *        - quand l'utilisateur est le seul participant, la discussion est clôturée après le
 *          message : elle reste visible dans la revue d'exigence, avec tous ses messages, mais
 *          sort de la liste « En cours » du fil de discussion ;
 *        - aucun message n'est jamais supprimé (historique conservé).
 *  1.2 - 2026-12-03 - Note du motif dans Foxyz (TEMP uniquement, NOTE_PROD_AUTORISEE = false) :
 *        - après écriture et relecture, un message par commande dans sa discussion
 *          « Suivi des délais » (créée si absente ; participant : l'utilisateur seul,
 *          affectation : la commande seule) : « - LC n désignation : ancien → nouveau (motif) » ;
 *        - message vérifié par relecture de la revue d'exigence ; un échec de note ne
 *          change pas le statut des délais ;
 *        - case « Noter dans Foxyz » dans l'aperçu (cochée par défaut), résumé des notes
 *          dans le rapport, colonne note_foxyz dans le journal CSV.
 *  1.1 - 2026-12-03 - Confort de saisie :
 *        - liste des motifs modifiable dans l'outil (bouton « Motifs… » : un motif
 *          par ligne), enregistrée dans le navigateur ; « Autre… » toujours proposé ;
 *        - navigation au clavier visible : contour orange sur le champ actif
 *          (Foxyz masque le contour de focus) ; Entrée dans un champ de la barre
 *          bleue = « Appliquer ».
 *  1.0 - 2026-12-03 - Passage PROD validé par Bastien (tests TEMP verts, cf.
 *        tests/TESTS_TEMP_v0.3.md) : ECRITURE_PROD_AUTORISEE = true. Aucun
 *        autre changement de comportement ; en PROD l'écriture reste confirmée
 *        en tapant le nombre de lignes. Premier usage PROD : une seule ligne,
 *        relue à la main dans la revue d'exigence.
 *  0.3 - 2026-12-03 - Écriture réelle, TEMP uniquement (PROD reste simulé) :
 *        - ecrireDelai() : POST natif modifier_ligne_commande.php, seul POST du script ;
 *        - contrôle de concurrence avant écriture : ligne plus en cours ou délai
 *          modifié par quelqu'un d'autre depuis le chargement => IGNORÉE ;
 *        - relecture après écriture : délai relu différent => ÉCHEC « non enregistrée » ;
 *        - rapport (modifiées / échec / ignorées / non traitées), journal CSV,
 *          récap rechargé en revenant ;
 *        - pannes de test TEMP (window.__mjd_test.panne) pour les tests 5 et 6.
 *  0.2.1 - 2026-12-03 - Sélection plus rapide (toujours SIMULÉE) :
 *        - Maj+clic sur une case : coche (ou décoche) toute la plage depuis la
 *          case cliquée juste avant, dans l'ordre affiché ;
 *        - toute la cellule de la case est cliquable (plus besoin de viser la case) ;
 *        - bouton « Terminé : tout désélectionner » dans la barre bleue, juste
 *          après les actions, et raccourci clavier Échap ;
 *        - ligne d'aide visible tant que rien n'est coché, pour rendre les
 *          actions groupées (fixer, décaler, motif) repérables.
 *  0.2 - 2026-12-03 - Saisie et validation, écriture SIMULÉE :
 *        - colonne « Nouveau délai » (champ date) et colonne « Motif » (liste
 *          courte + « Autre… » en texte libre), ligne modifiée surlignée ;
 *        - cases de sélection + barre d'actions groupées : fixer au [date],
 *          décaler de N jours ouvrés (lun-ven hors fériés FR), motif, effacer ;
 *        - contrôles : date invalide ou hors 2020-2035 refusée, date passée
 *          signalée en orange ;
 *        - les saisies sont gardées quand on change de filtre (compteur
 *          « dont N hors filtre ») ;
 *        - aperçu inline (cde, LC, article, ancien -> nouveau, motif), en PROD
 *          confirmation en tapant le nombre de lignes ;
 *        - exécution ligne par ligne avec statut, arrêt après 3 échecs de suite
 *          (moteur prêt pour la v0.3, branché ici sur une écriture simulée) ;
 *        - rapport final + journal CSV (UTF-8 avec BOM, séparateur « ; »).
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

  /**
   * Motifs proposés par défaut. La liste se modifie dans l'outil (bouton « Motifs… ») :
   * elle est alors enregistrée dans le navigateur et remplace celle-ci.
   * « Autre… » (texte libre) est toujours ajouté en dernier.
   */
  var MOTIFS_DEFAUT = ['Retard fournisseur', 'Charge atelier', 'Demande client', 'Attente info client'];
  var MOTIF_AUTRE = 'Autre…';
  var MOTIFS_MAX = 40;          // nombre maximum de motifs
  var MOTIF_LONGUEUR_MAX = 60;  // caractères par motif

  /**
   * Texte saisi dans l'éditeur (un motif par ligne) -> liste propre :
   * espaces retirés, lignes vides et doublons (sans tenir compte des majuscules)
   * supprimés, « Autre » retiré (toujours ajouté automatiquement), longueur bornée.
   */
  function nettoyerMotifs(texte) {
    var vus = {}, res = [];
    String(texte || '').split(/\r?\n/).forEach(function (ligne) {
      var m = propre(ligne).slice(0, MOTIF_LONGUEUR_MAX);
      var cle = m.toLowerCase();
      if (!m || /^autre\s*(…|\.\.\.)?$/i.test(m) || vus[cle] || res.length >= MOTIFS_MAX) { return; }
      vus[cle] = true;
      res.push(m);
    });
    return res;
  }

  /** Liste affichée : motifs personnalisés (sinon par défaut) + « Autre… ». */
  function listeMotifs(perso) {
    var base = perso && perso.length ? perso : MOTIFS_DEFAUT;
    return base.concat([MOTIF_AUTRE]);
  }

  /** Arrêt de l'écriture après ce nombre d'échecs consécutifs (erreur systémique). */
  var ECHECS_MAX = 3;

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

  // ---------------------------------------------------------------- jours ouvrés

  /** Dimanche de Pâques (algorithme de Meeus/Jones/Butcher). */
  function paques(annee) {
    var a = annee % 19, b = Math.floor(annee / 100), c = annee % 100;
    var d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
    var g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    var i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
    var m = Math.floor((a + 11 * h + 22 * l) / 451);
    var mois = Math.floor((h + l - 7 * m + 114) / 31), jour = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(annee, mois - 1, jour);
  }

  /** Jour férié français (fixes + lundi de Pâques, Ascension, lundi de Pentecôte). */
  function estFerie(d) {
    var a = d.getFullYear(), md = (d.getMonth() + 1) * 100 + d.getDate();
    if ([101, 501, 508, 714, 815, 1101, 1111, 1225].indexOf(md) !== -1) { return true; }
    var p = paques(a);
    var mobiles = [1, 39, 50].map(function (n) { return cleJour(new Date(a, p.getMonth(), p.getDate() + n)); });
    return mobiles.indexOf(cleJour(d)) !== -1;
  }

  function estOuvre(d) {
    var j = d.getDay();
    return j !== 0 && j !== 6 && !estFerie(d);
  }

  /** Avance (n > 0) ou recule (n < 0) de n jours ouvrés. n = 0 -> même date. */
  function ajouterJoursOuvres(date, n) {
    var d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    var sens = n < 0 ? -1 : 1, reste = Math.abs(n);
    while (reste > 0) {
      d.setDate(d.getDate() + sens);
      if (estOuvre(d)) { reste--; }
    }
    return d;
  }

  // ---------------------------------------------------------------- lecture Foxyz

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

  // ---------------------------------------------------------------- filtres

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

  /** Ordre d'affichage : délai négocié croissant (sans délai en tête), puis commande, puis LC. */
  function comparerLignes(a, b) {
    var da = a.negociee ? cleJour(a.negociee) : 0, db = b.negociee ? cleJour(b.negociee) : 0;
    if (da !== db) { return da - db; }
    if (+a.commande !== +b.commande) { return +a.commande - +b.commande; }
    return +a.lc - +b.lc;
  }

  /**
   * Filtre et trie les lignes.
   * f = { commercial ('*' = tous), fin (Date|null), retards (bool), recherche, aujourdhui }.
   * Une ligne sans délai négocié est toujours gardée (à traiter en priorité).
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
    res.sort(comparerLignes);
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

  // ---------------------------------------------------------------- saisies

  /**
   * Contrôle d'une date saisie ("aaaa-mm-jj", format des champs date).
   * Renvoie { date, erreur, avertissement } :
   *   - vide -> { date: null } (pas de saisie) ;
   *   - mal formée, inexistante (31/02) ou année hors 2020-2035 -> erreur ;
   *   - antérieure à aujourd'hui -> avertissement (acceptée).
   */
  function validerSaisie(valeur, aujourdhui) {
    var v = String(valeur || '').trim();
    if (!v) { return { date: null, erreur: '', avertissement: '' }; }
    var m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) { return { date: null, erreur: 'date invalide', avertissement: '' }; }
    // Année d'abord : new Date(26, …) donnerait 1926.
    if (+m[1] < 2020 || +m[1] > 2035) { return { date: null, erreur: 'année hors 2020-2035', avertissement: '' }; }
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    if (d.getFullYear() !== +m[1] || d.getMonth() !== +m[2] - 1 || d.getDate() !== +m[3]) {
      return { date: null, erreur: 'date inexistante', avertissement: '' };
    }
    var avert = cleJour(d) < cleJour(aujourdhui) ? 'date dans le passé' : '';
    return { date: d, erreur: '', avertissement: avert };
  }

  /** Texte du motif d'une ligne (« Autre… » remplacé par le texte libre). */
  function texteMotif(m) {
    if (!m || !m.choix) { return ''; }
    if (m.choix === MOTIF_AUTRE) { return propre(m.texte) ? 'Autre : ' + propre(m.texte) : 'Autre'; }
    return m.choix;
  }

  /**
   * Modifications en attente : lignes dont la saisie est valide et différente
   * du délai négocié actuel. saisies = { LC: "aaaa-mm-jj" }, motifs = { LC: {choix, texte} }.
   * Renvoie { modifications: [{ ligne, ancien, nouveau, motif, avertissement }], erreurs: [{ ligne, erreur }] }
   * dans l'ordre d'affichage.
   */
  function listeModifications(lignes, saisies, motifs, aujourdhui) {
    var mods = [], erreurs = [];
    lignes.slice().sort(comparerLignes).forEach(function (l) {
      if (!saisies[l.lc]) { return; }
      var v = validerSaisie(saisies[l.lc], aujourdhui);
      if (v.erreur) { erreurs.push({ ligne: l, erreur: v.erreur }); return; }
      if (!v.date || (l.negociee && cleJour(v.date) === cleJour(l.negociee))) { return; }
      mods.push({ ligne: l, ancien: l.negociee, nouveau: v.date, motif: texteMotif(motifs[l.lc]), avertissement: v.avertissement });
    });
    return { modifications: mods, erreurs: erreurs };
  }

  /**
   * Exécute les modifications une par une (jamais en parallèle).
   * ecrire(mod) -> Promise<{ ok: bool, detail: string }> (simulée sur PROD, réelle sur TEMP).
   * onStatut(index, statut, detail) est appelé à chaque changement (EN COURS, OK, ECHEC, NON TRAITEE).
   * Après ECHECS_MAX échecs consécutifs, les lignes restantes sont « NON TRAITEE ».
   * Renvoie [{ mod, statut, detail }].
   */
  async function executerLot(mods, ecrire, onStatut) {
    var res = [], echecsSuite = 0, arret = false;
    var notifier = onStatut || function () {};
    for (var i = 0; i < mods.length; i++) {
      if (arret) {
        res.push({ mod: mods[i], statut: 'NON TRAITEE', detail: 'arrêt après ' + ECHECS_MAX + ' échecs consécutifs' });
        notifier(i, 'NON TRAITEE', res[i].detail);
        continue;
      }
      notifier(i, 'EN COURS', '');
      var r;
      try { r = await ecrire(mods[i]); } catch (e) { r = { ok: false, detail: e && e.message ? e.message : String(e) }; }
      if (r && r.ok) {
        echecsSuite = 0;
        res.push({ mod: mods[i], statut: 'OK', detail: r.detail || '' });
      } else {
        echecsSuite++;
        res.push({ mod: mods[i], statut: 'ECHEC', detail: (r && r.detail) || 'échec sans détail' });
        if (echecsSuite >= ECHECS_MAX) { arret = true; }
      }
      notifier(i, res[i].statut, res[i].detail);
    }
    return res;
  }

  // ---------------------------------------------------------------- écriture : préparation et contrôles

  /**
   * Horodatage au format natif Foxyz (fonction date_saisi_info() de la page) :
   * « AAAA-M-J H:M:S », sans zéro devant.
   */
  function dateSaisiInfo(d) {
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate() + ' ' +
      d.getHours() + ':' + d.getMinutes() + ':' + d.getSeconds();
  }

  /**
   * Corps de la requête native modifier_ligne_commande.php (même champs que le
   * bouton « Enregistrer » d'une ligne de la revue de masse) :
   * date_saisi_info=<AAAA-M-J H:M:S>&delai_<LC>=<AAAA-MM-JJ>.
   */
  function corpsEcriture(lc, date, maintenant) {
    if (!/^\d+$/.test(String(lc))) { throw new Error('numéro de ligne invalide : ' + lc); }
    return 'date_saisi_info=' + encodeURIComponent(dateSaisiInfo(maintenant)) +
      '&delai_' + lc + '=' + encodeURIComponent(isoDate(date));
  }

  /** Deux délais identiques (au jour près ; deux délais vides sont identiques). */
  function memeJour(a, b) {
    if (!a || !b) { return !a && !b; }
    return cleJour(a) === cleJour(b);
  }

  /**
   * Contrôle de concurrence, juste avant d'écrire, sur une relecture fraîche de la
   * revue de masse. Renvoie, pour chaque modification (même ordre) :
   * null si on peut écrire, sinon le motif d'ignorance.
   */
  function controlerConcurrence(mods, revueFraiche) {
    var parLC = {};
    revueFraiche.forEach(function (r) { parLC[r.lc] = r; });
    return mods.map(function (m) {
      var r = parLC[m.ligne.lc];
      if (!r) { return 'n\'est plus en cours (livrée ou annulée entre-temps)'; }
      if (!memeJour(r.negociee, m.ancien)) {
        return 'modifié par quelqu\'un d\'autre (actuel : ' + (r.negociee ? formatDate(r.negociee) : 'vide') + ')';
      }
      return null;
    });
  }

  /**
   * Relecture après écriture (le serveur répond « success » même s'il n'a rien écrit).
   * Chaque résultat OK est confronté à la revue fraîche : délai relu = nouveau délai,
   * sinon le statut passe en ECHEC. Renvoie un nouveau tableau de résultats.
   */
  function verifierRelecture(resultats, revueFraiche) {
    var parLC = {};
    revueFraiche.forEach(function (r) { parLC[r.lc] = r; });
    return resultats.map(function (res) {
      if (res.statut !== 'OK') { return res; }
      var r = parLC[res.mod.ligne.lc];
      if (!r) { return { mod: res.mod, statut: 'ECHEC', detail: 'ligne absente de la revue à la relecture : vérifier à la main' }; }
      if (!memeJour(r.negociee, res.mod.nouveau)) {
        return { mod: res.mod, statut: 'ECHEC', detail: 'non enregistrée (relue : ' + (r.negociee ? formatDate(r.negociee) : 'vide') + ')' };
      }
      return { mod: res.mod, statut: 'OK', detail: 'relu : ' + formatDate(r.negociee) };
    });
  }

  // ---------------------------------------------------------------- note dans Foxyz (discussion par commande)

  /** Titre de la discussion réutilisée sur chaque commande. */
  var TITRE_DISCUSSION = 'Suivi des délais';
  var SANS_MOTIF = 'motif non renseigné';

  /**
   * Texte du message posté dans la discussion de la commande, pour ses lignes
   * écrites avec succès (une ligne de texte par ligne de commande).
   */
  function texteNote(resultats) {
    var lignes = ['Délais modifiés (outil MAJ délais) :'];
    resultats.forEach(function (r) {
      var l = r.mod.ligne;
      var desig = propre(l.designation).slice(0, 70);
      lignes.push('- LC ' + l.lc + (desig ? ' ' + desig : '') + ' : ' +
        (r.mod.ancien ? formatDate(r.mod.ancien) : 'vide') + ' → ' + formatDate(r.mod.nouveau) +
        ' (' + (r.mod.motif || SANS_MOTIF) + ')');
    });
    return lignes.join(NL);
  }

  /** Regroupe les résultats OK par commande (ordre de première apparition). */
  function regrouperParCommande(resultats) {
    var ordre = [], groupes = {};
    resultats.forEach(function (r) {
      if (r.statut !== 'OK') { return; }
      var c = String(r.mod.ligne.commande);
      if (!groupes[c]) { groupes[c] = []; ordre.push(c); }
      groupes[c].push(r);
    });
    return ordre.map(function (c) { return { commande: c, resultats: groupes[c] }; });
  }

  /**
   * Revue d'exigence d'une commande : id de la discussion dont le titre est
   * TITRE_DISCUSSION (la plus ancienne s'il y en a plusieurs), sinon null.
   * Dès qu'elle a des messages, Foxyz affiche « <titre> (Prénom NOM) » : suffixe accepté.
   */
  function trouverDiscussion(docRevue, titre) {
    var ids = [];
    docRevue.querySelectorAll('[id^="discussion_"]').forEach(function (b) {
      var m = b.id.match(/^discussion_(\d+)$/);
      var t = b.querySelector('.titre_communication');
      var texte = t ? propre(t.textContent) : '';
      if (m && (texte === titre || texte.indexOf(titre + ' (') === 0)) { ids.push(parseInt(m[1], 10)); }
    });
    ids.sort(function (a, b) { return a - b; });
    return ids.length ? String(ids[0]) : null;
  }

  /**
   * Formulaire natif discussion.php?affectation_0=CDE. <id> : son script remplit le
   * participant (utilisateur connecté, « 3 : Bastien BARBIER ») et l'affectation
   * commande (« CDE. 29 : 4400245993 (GUERLAIN ) »). On relit ces deux valeurs.
   */
  function valeursFormulaireDiscussion(html, idCommande) {
    var p = String(html).match(/\$\('#affectation_0'\)\.val\('([^']+)'\)/);
    var a = String(html).match(/\$\('#affectation_aff__0'\)\.val\('([^']+)'\)/);
    if (!p || !/^\d+ : /.test(p[1])) { throw new Error('participant introuvable dans le formulaire de discussion'); }
    if (!a || a[1].indexOf('CDE. ' + idCommande + ' ') !== 0) { throw new Error('commande ' + idCommande + ' introuvable dans le formulaire de discussion'); }
    return { participant: p[1], affectation: a[1] };
  }

  function corpsFormulaire(paires) {
    return paires.map(function (kv) { return kv[0] + '=' + encodeURIComponent(kv[1]); }).join('&');
  }

  /**
   * Corps de enregistrer_discussion.php pour une création (mêmes champs que file_post du
   * formulaire natif). invites (v1.3, facultatif) : participants ajoutés après l'utilisateur,
   * au format natif « 4 : Anthony BAILLY (interne) ».
   */
  function corpsCreationDiscussion(maintenant, titre, valeurs, invites) {
    var paires = [['date_saisi_info', dateSaisiInfo(maintenant)], ['id_discussion', '0'], ['titre_discussion', titre],
      ['client_entreprise', 'Non'], ['affectation_0', valeurs.participant]];
    (invites || []).forEach(function (v, i) { paires.push(['affectation_' + (i + 1), v]); });
    paires.push(['affectation_aff__0', valeurs.affectation]);
    return corpsFormulaire(paires);
  }

  // ---------------------------------------------------------------- participants et clôture (v1.3)

  /**
   * Id salarié d'une valeur de participant : « EMP. 3 : Bastien BARBIER » (discussion
   * enregistrée), « 3 : Bastien BARBIER » (formulaire de création), « 4 : Anthony BAILLY
   * (interne) » (liste des intervenants) => « 3 », « 4 ». Contact externe ou autre => null.
   */
  function idEmploye(valeur) {
    var v = propre(valeur);
    if (/\(externe\)$/.test(v)) { return null; }
    var m = v.match(/^(?:EMP\.\s*)?(\d+)\s*:\s*\S/);
    return m ? m[1] : null;
  }

  /** Nom affiché d'un participant : « 4 : Anthony BAILLY (interne) » => « Anthony BAILLY ». */
  function nomParticipant(valeur) {
    var m = propre(valeur).match(/^(?:EMP\.\s*)?\d+\s*:\s*(.+?)(?:\s*\(interne\))?$/);
    return m ? m[1] : propre(valeur);
  }

  /** Liste native ../Listes/liste_intervenant.php : salariés internes seulement, [{ id, nom, valeur }]. */
  function parserIntervenants(docListe) {
    var vus = {}, liste = [];
    docListe.querySelectorAll('.reponse_a_prendre').forEach(function (e) {
      var v = propre(e.textContent);
      var m = v.match(/^(\d+) : (.+) \(interne\)$/);
      if (!m || vus[m[1]]) { return; }
      vus[m[1]] = true;
      liste.push({ id: m[1], nom: m[2], valeur: v });
    });
    return liste;
  }

  /** Participants enregistrés : valeurs « N : Nom (interne) » seulement, sans doublon d'id. */
  function nettoyerParticipants(liste) {
    var vus = {}, res = [];
    (Array.isArray(liste) ? liste : []).forEach(function (v) {
      v = propre(v);
      var m = v.match(/^(\d+) : .+ \(interne\)$/);
      if (!m || vus[m[1]]) { return; }
      vus[m[1]] = true;
      res.push(v);
    });
    return res;
  }

  /**
   * Formulaire discussion.php?id_discussion=N d'une discussion existante : participants
   * (#affectation_N), affectations (#affectation_aff__N), clôture (#date_cloture_discussion,
   * présent seulement quand la discussion est clôturée).
   */
  function lireFormulaireDiscussion(docForm) {
    function val(id) { var e = docForm.getElementById(id); return e ? propre(e.value) : ''; }
    var participants = [], affectations = [];
    docForm.querySelectorAll('input[id^="affectation_"]').forEach(function (i) {
      var v = propre(i.value);
      if (!v || v === 'a supprimer') { return; }
      if (/^affectation_aff__\d+$/.test(i.id)) { affectations.push(v); } else if (/^affectation_\d+$/.test(i.id)) { participants.push(v); }
    });
    return {
      id: val('id_discussion'), titre: val('titre_discussion'), clientEntreprise: val('client_entreprise') || 'Non',
      participants: participants, affectations: affectations, cloturee: val('date_cloture_discussion') !== ''
    };
  }

  /** Invités (valeurs) qui ne sont pas encore participants de la discussion. */
  function participantsManquants(form, invites) {
    var ids = form.participants.map(idEmploye);
    return (invites || []).filter(function (v) { return ids.indexOf(idEmploye(v)) === -1; });
  }

  /** Vrai si l'utilisateur est le seul participant (personne d'autre ne peut répondre). */
  function seulParticipant(form, moi) {
    return form.participants.every(function (v) { return idEmploye(v) === String(moi); });
  }

  /**
   * Corps de enregistrer_discussion.php pour réenregistrer une discussion existante avec des
   * participants en plus (mêmes champs que le bouton Enregistrer natif ; testé sur TEMP :
   * réenregistrer sans changement garde titre, participants et affectations).
   */
  function corpsMiseAJourDiscussion(maintenant, form, ajouts) {
    var paires = [['date_saisi_info', dateSaisiInfo(maintenant)], ['id_discussion', form.id], ['titre_discussion', form.titre],
      ['client_entreprise', form.clientEntreprise]];
    form.participants.concat(ajouts || []).forEach(function (v, i) { paires.push(['affectation_' + i, v]); });
    form.affectations.forEach(function (v, i) { paires.push(['affectation_aff__' + i, v]); });
    return corpsFormulaire(paires);
  }

  /** Réponse de enregistrer_discussion.php : « success<id> » (lu ainsi par Foxyz). */
  function idDiscussionCreee(reponse) {
    var m = String(reponse || '').match(/success\s*(\d+)/);
    return m ? m[1] : null;
  }

  /** Vérifie dans la revue relue que le bloc de la discussion contient bien le message. */
  function notePresente(docRevue, idDiscussion, texte) {
    var b = docRevue.getElementById('discussion_' + idDiscussion);
    if (!b) { return false; }
    var bloc = propre(b.textContent);
    // Chaque ligne « - LC … » du message doit se retrouver (espaces normalisés).
    return texte.split(NL).slice(1).every(function (ligne) { return bloc.indexOf(propre(ligne)) >= 0; });
  }

  /** Comptes par statut : { OK, ECHEC, IGNOREE, 'NON TRAITEE' }. */
  function compterStatuts(resultats) {
    var c = { 'OK': 0, 'ECHEC': 0, 'IGNOREE': 0, 'NON TRAITEE': 0 };
    resultats.forEach(function (r) { c[r.statut] = (c[r.statut] || 0) + 1; });
    return c;
  }

  // ---------------------------------------------------------------- journal CSV

  function celluleCSV(v) {
    var s = String(v === undefined || v === null ? '' : v);
    return /[";\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function horodatageTexte(d) {
    return isoDate(d) + ' ' + deuxChiffres(d.getHours()) + ':' + deuxChiffres(d.getMinutes());
  }

  /**
   * Journal CSV (séparateur « ; », fin de ligne CRLF, sans BOM : ajouté au téléchargement).
   * meta = { env, utilisateur, commercial, horodatage (Date), simulation (bool) }.
   */
  function genererCSV(resultats, meta) {
    var CRLF = String.fromCharCode(13, 10);
    var entetes = ['horodatage', 'environnement', 'utilisateur', 'commercial', 'commande', 'lc', 'client', 'designation',
      'ancien_delai', 'nouveau_delai', 'motif', 'statut', 'detail', 'note_foxyz'];
    var lignes = [entetes.join(';')];
    resultats.forEach(function (r) {
      var l = r.mod.ligne;
      lignes.push([
        horodatageTexte(meta.horodatage), meta.env + (meta.simulation ? ' (SIMULATION)' : ''), meta.utilisateur,
        l.commercial, l.commande, l.lc, l.client, l.designation,
        formatDate(r.mod.ancien), formatDate(r.mod.nouveau), r.mod.motif, r.statut, r.detail, r.note || ''
      ].map(celluleCSV).join(';'));
    });
    return lignes.join(CRLF) + CRLF;
  }

  /** Nom du fichier journal : maj_delais_PROD_20261203_1542.csv. */
  function nomFichierCSV(env, d) {
    return 'maj_delais_' + env + '_' + d.getFullYear() + deuxChiffres(d.getMonth() + 1) + deuxChiffres(d.getDate()) +
      '_' + deuxChiffres(d.getHours()) + deuxChiffres(d.getMinutes()) + '.csv';
  }

  // ---------------------------------------------------------------- divers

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

  /**
   * Maj+clic sur une case : LC de la plage entre la case précédente (ancre) et
   * la case cliquée (cible), bornes incluses, dans l'ordre affiché.
   * Si l'ancre n'est plus affichée (filtre changé), on ne renvoie que la cible.
   */
  function plageSelection(lcsAffiches, ancre, cible) {
    var i = lcsAffiches.indexOf(String(ancre)), j = lcsAffiches.indexOf(String(cible));
    if (j < 0) { return []; }
    if (i < 0) { return [String(cible)]; }
    return lcsAffiches.slice(Math.min(i, j), Math.max(i, j) + 1);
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

  /** Lecture : un GET, rien d'autre. */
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
  //  ÉCRITURE — RÉELLE SUR TEMP ET PROD (v1.0)
  // =========================================================================

  // Passage PROD validé par Bastien le 03/12/2026 (v1.0). Mettre false pour
  // repasser PROD en SIMULATION (aucune écriture, TEMP reste en écriture réelle).
  var ECRITURE_PROD_AUTORISEE = true;
  var SIMULATION = environnement(location.hostname) === 'PROD' && !ECRITURE_PROD_AUTORISEE;

  /** Écriture simulée : aucune requête, « OK » après une courte pause. */
  function ecrireSimule() {
    return new Promise(function (resolve) {
      setTimeout(function () { resolve({ ok: true, detail: 'simulation : rien écrit dans Foxyz' }); }, 120);
    });
  }

  var URL_ECRITURE = '/Lien_bdd/modifier_ligne_commande.php';

  /**
   * SEULE fonction du script qui envoie un POST : le même que le bouton natif
   * « Enregistrer » d'une ligne de la revue des exigences en masse.
   * Ne touche qu'au délai négocié de la ligne ; ne valide pas la revue,
   * n'imprime rien, n'envoie aucun mail (effets mesurés sur TEMP, cf. CDC §5).
   * Refuse d'écrire si l'outil est en simulation (PROD verrouillé).
   */
  function ecrireDelai(lc, date) {
    if (SIMULATION) { return Promise.reject(new Error('écriture bloquée : outil en simulation sur ' + environnement(location.hostname))); }
    var corps = corpsEcriture(lc, date, new Date());
    var url = base() + URL_ECRITURE + '?id_ligne=' + encodeURIComponent(lc);
    if (url.indexOf(base() + '/Lien_bdd/modifier_ligne_commande.php?id_ligne=') !== 0) {
      return Promise.reject(new Error('URL d\'écriture refusée'));
    }
    return fetch(url, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' },
      body: corps
    }).then(function (r) {
      if (!r.ok) { throw new Error('Foxyz a répondu ' + r.status); }
      return r.text();
    }).then(function (txt) {
      var t = propre(txt);
      if (t === 'success') { return { ok: true, detail: 'réponse success' }; }
      return { ok: false, detail: 'réponse inattendue : ' + (t.slice(0, 80) || '(vide)') };
    });
  }

  // Pannes volontaires pour les tests TEMP 5 et 6 du cahier des charges
  // (window.__mjd_test.panne = 'mauvais_lc' ou 'echec'). N'existe que sur TEMP.
  var TEST = { panne: null };
  if (environnement(location.hostname) === 'TEMP') { window.__mjd_test = TEST; }

  // ---------------------------------------------------------------- note dans Foxyz (v1.2)

  // Note du motif dans la discussion « Suivi des délais » de chaque commande.
  // v1.2 : en test sur TEMP uniquement ; PROD activé seulement après validation de Bastien.
  var NOTE_PROD_AUTORISEE = false;
  var NOTE_ACTIVE = !SIMULATION && (environnement(location.hostname) === 'TEMP' || NOTE_PROD_AUTORISEE);

  var URL_DISCUSSION = '/Lien_bdd/enregistrer_discussion.php';
  var URL_MESSAGE = '/Lien_bdd/enregistrer_discussion_message.php';

  function posterFormulaire(chemin, corps) {
    return fetch(base() + chemin, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' },
      body: corps
    }).then(function (r) {
      if (!r.ok) { throw new Error('Foxyz a répondu ' + r.status); }
      return r.text();
    });
  }

  /** Seul POST vers enregistrer_discussion.php (création ou ajout de participants). Renvoie l'id lu dans « success<id> ». */
  async function enregistrerDiscussion(corps) {
    if (!NOTE_ACTIVE) { throw new Error('note Foxyz désactivée sur ' + environnement(location.hostname)); }
    var rep = await posterFormulaire(URL_DISCUSSION, corps);
    var id = idDiscussionCreee(rep);
    if (!id) { throw new Error('enregistrement de la discussion : réponse inattendue (' + propre(rep).slice(0, 60) + ')'); }
    return id;
  }

  /**
   * Clôture (clore = true) ou rouvre une discussion : même requête que les boutons natifs
   * « Clôturer » / « Rouvrir » (GET enregistrer_discussion.php?id_discussion=N&fin_relle=oui|non).
   * Une discussion clôturée reste visible dans la revue d'exigence et accepte encore les
   * messages ; elle sort seulement de la liste « En cours » du fil de discussion.
   */
  function basculerCloture(idDiscussion, clore) {
    if (!NOTE_ACTIVE) { return Promise.reject(new Error('note Foxyz désactivée')); }
    if (!/^\d+$/.test(String(idDiscussion))) { return Promise.reject(new Error('discussion invalide : ' + idDiscussion)); }
    // Foxyz répond une page vide : pas de lireGET (qui y verrait une session expirée) ;
    // le résultat est contrôlé ensuite en relisant le formulaire de la discussion.
    return fetch(base() + URL_DISCUSSION + '?id_discussion=' + idDiscussion + '&fin_relle=' + (clore ? 'oui' : 'non'),
      { method: 'GET', credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest' } })
      .then(function (r) {
        if (!r.ok) { throw new Error('Foxyz a répondu ' + r.status + ' (' + (clore ? 'clôture' : 'réouverture') + ' de la discussion)'); }
        return r.text();
      });
  }

  /** Relit le formulaire d'une discussion existante (GET). */
  async function lireDiscussion(idDiscussion) {
    var form = lireFormulaireDiscussion(lireDoc(await lireGET('/Formulaires/discussion.php?id_discussion=' + encodeURIComponent(idDiscussion))));
    if (form.id !== String(idDiscussion)) { throw new Error('discussion n° ' + idDiscussion + ' illisible'); }
    return form;
  }

  /**
   * Poste un message dans une discussion (même requête que le bouton Envoyer natif).
   * Retours à la ligne envoyés en <br/>, comme file_post() de Foxyz pour ses zones de texte
   * (sinon la revue d'exigence colle toutes les lignes bout à bout).
   */
  function posterMessage(idDiscussion, texte) {
    if (!NOTE_ACTIVE) { return Promise.reject(new Error('note Foxyz désactivée')); }
    var html = texte.split(NL).join('<br/>');
    return posterFormulaire(URL_MESSAGE, 'id_discussion=' + encodeURIComponent(idDiscussion) + '&id_message=0&message=' + encodeURIComponent(html));
  }

  /**
   * Note d'une commande :
   *   1. retrouve sa discussion « Suivi des délais » (ou la crée) ;
   *   2. invites (v1.3) : personnes à prévenir, ajoutées comme participants (discussion
   *      rouverte si elle était clôturée) ; vérifié par relecture ;
   *   3. poste le message ;
   *   4. si l'utilisateur est le seul participant, clôture la discussion (personne ne peut
   *      répondre : inutile de la laisser « En cours ») ; sinon la laisse ouverte ;
   *   5. relit la revue d'exigence pour vérifier que le message y figure.
   * Renvoie { statut, detail }.
   */
  async function noterCommande(groupe, invites) {
    var cde = String(groupe.commande);
    if (!/^\d+$/.test(cde)) { throw new Error('commande invalide : ' + cde); }
    var chemin = '/Formulaires/revue_contrat.php?id_commande=' + cde;
    var id = trouverDiscussion(lireDoc(await lireGET(chemin)), TITRE_DISCUSSION), faits = [];
    // Formulaire de création (lecture seule) : donne l'utilisateur connecté et l'affectation commande.
    var valeurs = valeursFormulaireDiscussion(await lireGET('/Formulaires/discussion.php?affectation_0=' + encodeURIComponent('CDE. ' + cde)), cde);
    var moi = idEmploye(valeurs.participant);
    var aInviter = nettoyerParticipants(invites).filter(function (v) { return idEmploye(v) !== moi; });

    if (!id) {
      id = await enregistrerDiscussion(corpsCreationDiscussion(new Date(), TITRE_DISCUSSION, valeurs, aInviter));
      faits.push('créée');
    } else if (aInviter.length) {
      var form = await lireDiscussion(id);
      if (form.cloturee) {
        await basculerCloture(id, false);
        form = await lireDiscussion(id);
        if (form.cloturee) { throw new Error('réouverture de la discussion n° ' + id + ' non confirmée'); }
        faits.push('rouverte');
      }
      var manquants = participantsManquants(form, aInviter);
      if (manquants.length) {
        var idRep = await enregistrerDiscussion(corpsMiseAJourDiscussion(new Date(), form, manquants));
        if (idRep !== String(id)) { throw new Error('ajout des participants : Foxyz a répondu la discussion n° ' + idRep + ' au lieu de ' + id); }
      }
    }
    if (aInviter.length) {
      var oublies = participantsManquants(await lireDiscussion(id), aInviter);
      if (oublies.length) { throw new Error('participant(s) non ajouté(s) à la discussion n° ' + id + ' : ' + oublies.map(nomParticipant).join(', ')); }
      faits.push('prévenu(s) : ' + aInviter.map(nomParticipant).join(', '));
    }

    var texte = texteNote(groupe.resultats);
    await posterMessage(id, texte);

    var etatDisc = await lireDiscussion(id);
    if (!etatDisc.cloturee && seulParticipant(etatDisc, moi)) {
      await basculerCloture(id, true);
      faits.push((await lireDiscussion(id)).cloturee ? 'clôturée' : 'clôture non confirmée');
    }

    if (!notePresente(lireDoc(await lireGET(chemin)), id, texte)) {
      return { statut: 'ECHEC', detail: 'message introuvable à la relecture (discussion n° ' + id + ')' };
    }
    return { statut: 'OK', detail: 'message ajouté dans la discussion n° ' + id + (faits.length ? ' (' + faits.join(' ; ') + ')' : '') };
  }

  /** Écriture d'une modification du lot (réelle, ou simulée sur PROD). */
  function ecrireModification(mod) {
    if (SIMULATION) { return ecrireSimule(); }
    if (TEST.panne === 'echec') { return Promise.resolve({ ok: false, detail: 'panne de test (aucune requête envoyée)' }); }
    // Panne « mauvais LC » : écrit sur une ligne inexistante ; Foxyz répond quand même
    // « success », c'est la relecture qui doit détecter l'échec.
    var lc = TEST.panne === 'mauvais_lc' ? '9' + mod.ligne.lc + '99' : mod.ligne.lc;
    return ecrireDelai(lc, mod.nouveau);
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
    retards: true, recherche: '', horodatage: null,
    saisies: {},      // { LC: "aaaa-mm-jj" } : nouveaux délais saisis (gardés quand on filtre)
    motifs: {},       // { LC: { choix, texte } }
    selection: {},    // { LC: true }
    ancreSel: null,   // LC de la dernière case cliquée (point de départ du Maj+clic)
    visibles: [],     // lignes affichées (après filtre)
    mode: 'saisie',   // 'saisie' | 'apercu' | 'execution' | 'rapport'
    lot: null         // { modifications, resultats, horodatage }
  };
  var refs = null;

  var CSS = [
    '#foxyz_maj_delais td{padding:5px 8px;border-bottom:1px solid #ddd;vertical-align:top;}',
    '#foxyz_maj_delais th{position:sticky;top:0;z-index:1;background:#f4f4f4;text-align:left;padding:7px 8px;border-bottom:1px solid #bbb;white-space:nowrap;}',
    // width/min-width : Foxyz impose une largeur à tous les <button>.
    '#foxyz_maj_delais button{width:auto !important;min-width:0 !important;margin:0;}',
    '#foxyz_maj_delais .mjd-btn{font-size:12px;padding:4px 10px;border:1px solid #ccc;background:#fff;border-radius:4px;cursor:pointer;}',
    '#foxyz_maj_delais .mjd-btn:hover{border-color:' + COULEUR + ';}',
    '#foxyz_maj_delais .mjd-btn:disabled{opacity:.45;cursor:default;}',
    '#foxyz_maj_delais .mjd-princ{font-size:13px;padding:6px 14px;background:' + COULEUR + ';color:#fff;border:0;border-radius:4px;cursor:pointer;font-weight:bold;}',
    '#foxyz_maj_delais .mjd-princ:disabled{opacity:.45;cursor:default;}',
    '#foxyz_maj_delais a.mjd-lien{color:' + COULEUR + ';text-decoration:none;font-weight:bold;}',
    '#foxyz_maj_delais a.mjd-lien:hover{text-decoration:underline;}',
    '#foxyz_maj_delais tr.mjd-retard td.mjd-neg{color:#B71C1C;font-weight:bold;}',
    '#foxyz_maj_delais tr.mjd-modif td{background:#FFF3E0;}',
    '#foxyz_maj_delais tr.mjd-erreur td{background:#FDECEA;}',
    '#foxyz_maj_delais tr.mjd-sel td:first-child{box-shadow:inset 3px 0 0 ' + COULEUR + ';}',
    // Case de sélection : toute la cellule est cliquable (pas besoin de viser la case).
    '#foxyz_maj_delais .mjd-case{padding:5px 16px;cursor:pointer;user-select:none;text-align:center;vertical-align:middle;}',
    '#foxyz_maj_delais .mjd-case:hover{background:#E3F2FD;}',
    '#foxyz_maj_delais .mjd-case input{width:16px !important;height:16px;cursor:pointer;margin:0;}',
    '#foxyz_maj_delais .mjd-gris{color:#888;font-size:11px;}',
    '#foxyz_maj_delais .mjd-msg{font-size:11px;margin-top:2px;}',
    '#foxyz_maj_delais .mjd-badge{display:inline-block;font-size:11px;border-radius:8px;padding:1px 6px;margin-left:4px;}',
    '#foxyz_maj_delais input[type=date],#foxyz_maj_delais select,#foxyz_maj_delais input[type=search],#foxyz_maj_delais input[type=number],#foxyz_maj_delais input.mjd-texte{font-size:13px;padding:3px 5px;width:auto !important;}',
    '#foxyz_maj_delais .mjd-barre{display:flex;flex-wrap:wrap;align-items:center;gap:8px;}',
    // Foxyz efface le contour de focus (:focus-visible { outline: none }) : sans lui,
    // on ne voit pas où l'on est quand on navigue avec Tab.
    '#foxyz_maj_delais :focus-visible{outline:2px solid ' + COULEUR + ' !important;outline-offset:1px;}'
  ].join(NL);

  function style(el, css) { el.style.cssText = css; return el; }

  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function aujourdhuiMinuit() {
    var a = new Date();
    return new Date(a.getFullYear(), a.getMonth(), a.getDate());
  }

  // ---------------------------------------------------------------- motifs personnalisés

  var CLE_MOTIFS = 'foxyz_maj_delais_motifs';

  /** Motifs enregistrés dans ce navigateur (null si aucun ou stockage indisponible). */
  function lireMotifsPerso() {
    try {
      var v = JSON.parse(localStorage.getItem(CLE_MOTIFS) || 'null');
      return Array.isArray(v) ? nettoyerMotifs(v.join(NL)) : null;
    } catch (e) { return null; }
  }

  /** Enregistre la liste (null = revenir aux motifs par défaut). Renvoie false si impossible. */
  function enregistrerMotifsPerso(liste) {
    try {
      if (liste && liste.length) { localStorage.setItem(CLE_MOTIFS, JSON.stringify(liste)); } else { localStorage.removeItem(CLE_MOTIFS); }
      return true;
    } catch (e) { return false; }
  }

  var motifsActifs = listeMotifs(lireMotifsPerso());

  // ---------------------------------------------------------------- personnes à prévenir (v1.3)

  var CLE_PARTICIPANTS = 'foxyz_maj_delais_participants';

  /** Personnes proposées dans l'aperçu (« 4 : Anthony BAILLY (interne) »), vide par défaut. */
  function lireParticipantsProposes() {
    try { return nettoyerParticipants(JSON.parse(localStorage.getItem(CLE_PARTICIPANTS) || '[]')); } catch (e) { return []; }
  }

  function enregistrerParticipantsProposes(liste) {
    try {
      if (liste.length) { localStorage.setItem(CLE_PARTICIPANTS, JSON.stringify(liste)); } else { localStorage.removeItem(CLE_PARTICIPANTS); }
      return true;
    } catch (e) { return false; }
  }

  var participantsProposes = lireParticipantsProposes();

  function optionsMotif(choisi) {
    var liste = motifsActifs.slice();
    // Motif déjà choisi sur une ligne mais retiré de la liste depuis : on le garde affiché.
    if (choisi && liste.indexOf(choisi) === -1) { liste.splice(liste.length - 1, 0, choisi); }
    return '<option value="">—</option>' + liste.map(function (m) {
      return '<option' + (m === choisi ? ' selected' : '') + '>' + esc(m) + '</option>';
    }).join('');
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
      '<span data-r="env" title="Environnement Foxyz de cet onglet" style="background:' + couleurEnv + ';color:#fff;font-weight:bold;border-radius:4px;padding:2px 10px;letter-spacing:1px;">' + ENV + '</span>' +
      (SIMULATION ? '<span title="Écriture bloquée sur PROD (ECRITURE_PROD_AUTORISEE = false)" style="background:#455A64;color:#fff;border-radius:4px;padding:2px 8px;font-size:11px;">v1.3 — SIMULATION (PROD verrouillé)</span>' : '<span title="Les délais validés sont réellement écrits dans Foxyz ' + ENV + '" style="background:' + couleurEnv + ';color:#fff;border-radius:4px;padding:2px 8px;font-size:11px;">v1.3 — ÉCRITURE RÉELLE</span>') +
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
      '<button data-r="btnmotifs" class="mjd-btn" title="Modifier la liste des motifs de décalage">Motifs…</button>' +
      (NOTE_ACTIVE ? '<button data-r="btnparticipants" class="mjd-btn" title="Personnes que l\'outil peut proposer de prévenir dans la discussion « ' + esc(TITRE_DISCUSSION) + ' »">Participants…</button>' : '') +
      '<button data-r="actualiser" class="mjd-btn">Actualiser</button>' +
      '<span data-r="fermer" title="Fermer" style="cursor:pointer;font-weight:bold;font-size:20px;color:#888;padding:0 6px;">✕</span>' +
      '<div data-r="compteurs" style="flex-basis:100%;font-weight:bold;"></div>' +
      '<div data-r="horodatage" style="flex-basis:100%;color:#777;font-size:11px;"></div>';
    boite.appendChild(entete);

    var bandeau = style(document.createElement('div'), 'display:none;padding:8px 14px;background:#FDECEA;color:#B71C1C;border-bottom:1px solid #F5C6CB;white-space:pre-wrap;');
    boite.appendChild(bandeau);
    var info = style(document.createElement('div'), 'display:none;padding:6px 14px;background:#FFF8E1;color:#6D4C00;border-bottom:1px solid #FFE082;white-space:pre-wrap;font-size:12px;');
    boite.appendChild(info);
    // Éditeur de la liste des motifs (ouvert par le bouton « Motifs… »).
    var editeurMotifs = style(document.createElement('div'), 'display:none;padding:8px 14px;background:#FFF3E0;border-bottom:1px solid #FFCC80;font-size:12px;');
    editeurMotifs.innerHTML =
      '<div style="font-weight:bold;margin-bottom:4px;">Motifs de décalage : un motif par ligne</div>' +
      '<div class="mjd-barre" style="align-items:flex-start;">' +
        '<textarea data-r="motifs_texte" rows="8" style="width:320px !important;font-size:13px;padding:4px;"></textarea>' +
        '<div style="display:flex;flex-direction:column;gap:6px;">' +
          '<button class="mjd-princ" data-m="enregistrer">Enregistrer</button>' +
          '<button class="mjd-btn" data-m="annuler">Annuler</button>' +
          '<button class="mjd-btn" data-m="defaut">Remettre les motifs par défaut</button>' +
        '</div>' +
        '<div class="mjd-gris" style="max-width:380px;font-size:12px;">« Autre… » (texte libre) reste toujours proposé en dernier.<br>' +
          'L\'ordre des lignes est l\'ordre de la liste. Doublons et lignes vides sont ignorés.<br>' +
          'La liste est enregistrée dans ce navigateur : chaque poste (Bastien, Anthony) a la sienne.<br>' +
          'Les motifs déjà choisis sur des lignes restent valables.</div>' +
      '</div>' +
      '<div data-r="motifs_msg" style="color:#B71C1C;margin-top:4px;"></div>';
    boite.appendChild(editeurMotifs);
    // Éditeur des personnes à prévenir (ouvert par le bouton « Participants… »).
    var editeurPart = style(document.createElement('div'), 'display:none;padding:8px 14px;background:#E8F5E9;border-bottom:1px solid #A5D6A7;font-size:12px;');
    editeurPart.innerHTML =
      '<div style="font-weight:bold;margin-bottom:4px;">Personnes que l\'outil peut proposer de prévenir</div>' +
      '<div class="mjd-barre" style="align-items:flex-start;">' +
        '<div data-r="part_liste" style="min-width:240px;"></div>' +
        '<div style="display:flex;flex-direction:column;gap:6px;">' +
          '<button class="mjd-princ" data-pp="enregistrer">Enregistrer</button>' +
          '<button class="mjd-btn" data-pp="annuler">Annuler</button>' +
        '</div>' +
        '<div class="mjd-gris" style="max-width:420px;font-size:12px;">Les personnes cochées ici apparaissent dans l\'aperçu (« Prévenir aussi »), ' +
          'décochées par défaut : vous choisissez à chaque validation.<br>' +
          'Personne prévenue = ajoutée comme participant de la discussion « ' + esc(TITRE_DISCUSSION) + ' » : notifiée, peut répondre, ' +
          'et sera notifiée des messages suivants de cette commande.<br>' +
          'Liste enregistrée dans ce navigateur (chaque poste a la sienne).</div>' +
      '</div>' +
      '<div data-r="part_msg" style="color:#B71C1C;margin-top:4px;"></div>';
    boite.appendChild(editeurPart);
    // Aide (visible tant qu'aucune ligne n'est sélectionnée) : rend les actions groupées repérables.
    var aideSel = style(document.createElement('div'), 'display:none;padding:5px 14px;background:#F5F9FF;color:#5C6B7A;border-bottom:1px solid #E3F2FD;font-size:12px;');
    aideSel.textContent = 'Modifier plusieurs lignes d\'un coup : cochez-les (colonne de gauche ; Maj+clic coche toute une plage, ' +
      'la case de l\'en-tête coche toutes les lignes affichées), puis fixez une date, décalez de N jours ouvrés ou mettez un motif en groupe. ' +
      'Échap : tout désélectionner.';
    boite.appendChild(aideSel);
    // Barre d'actions groupées (visible quand au moins une ligne est sélectionnée).
    var barreSel = style(document.createElement('div'), 'display:none;padding:6px 14px;background:#E3F2FD;border-bottom:1px solid #BBDEFB;');
    barreSel.className = 'mjd-barre';
    barreSel.innerHTML =
      '<b data-r="nbsel"></b>' +
      '<span>Fixer au <input type="date" data-r="g_date"> <button class="mjd-btn" data-g="fixer">Appliquer</button></span>' +
      '<span>· Décaler de <input type="number" data-r="g_jours" value="5" step="1" style="width:60px !important;"> jours ouvrés <button class="mjd-btn" data-g="decaler">Appliquer</button></span>' +
      '<span>· Motif <select data-r="g_motif">' + optionsMotif('') + '</select> <input type="search" class="mjd-texte" data-r="g_motif_texte" placeholder="précisez" style="display:none;width:150px !important;"> <button class="mjd-btn" data-g="motif">Appliquer</button></span>' +
      '<span>· <button class="mjd-btn" data-g="effacer">Effacer les saisies</button></span>' +
      '<span>· <button class="mjd-princ" data-g="aucun" title="Raccourci : touche Échap">Terminé : tout désélectionner (Échap)</button></span>' +
      '<span style="flex:1"></span>' +
      '<button class="mjd-btn" data-g="tout">Tout sélectionner (filtre)</button>' +
      '<span data-r="g_msg" style="flex-basis:100%;font-size:11px;color:#0D47A1;"></span>';
    boite.appendChild(barreSel);
    var corps = style(document.createElement('div'), 'flex:1;overflow:auto;');
    boite.appendChild(corps);
    // Pied : modifications en attente + validation, puis aperçu / exécution / rapport.
    var pied = style(document.createElement('div'), 'border-top:2px solid ' + COULEUR + ';padding:8px 14px;background:#fafafa;max-height:55%;overflow:auto;');
    boite.appendChild(pied);

    function q(nom) { return boite.querySelector('[data-r="' + nom + '"]'); }
    var r = {
      fond: fond, corps: corps, bandeau: bandeau, info: info, aideSel: aideSel, barreSel: barreSel, pied: pied,
      commercial: q('commercial'), horizon: q('horizon'), datelibre: q('datelibre'),
      retards: q('retards'), recherche: q('recherche'), compteurs: q('compteurs'), horodatage: q('horodatage'),
      nbsel: q('nbsel'), gDate: q('g_date'), gJours: q('g_jours'), gMotif: q('g_motif'), gMotifTexte: q('g_motif_texte'), gMsg: q('g_msg'),
      actualiser: q('actualiser')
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
    r.actualiser.onclick = function () {
      if (nbSaisies() && !window.__mjd_confirme_actualiser) {
        // Pas de window.confirm() : on prévient dans le pied, un 2e clic confirme.
        window.__mjd_confirme_actualiser = true;
        r.gMsg.textContent = '';
        afficherMessagePied('Actualiser relit Foxyz. Vos ' + nbSaisies() + ' saisie(s) sont gardées pour les lignes encore en cours. Recliquez sur Actualiser pour confirmer.');
        setTimeout(function () { window.__mjd_confirme_actualiser = false; }, 5000);
        return;
      }
      window.__mjd_confirme_actualiser = false;
      lancerChargement();
    };
    q('fermer').onclick = fermerPanneau;

    // Éditeur des motifs.
    var motifsTexte = q('motifs_texte'), motifsMsg = q('motifs_msg');
    q('btnmotifs').onclick = function () {
      var ouvert = editeurMotifs.style.display !== 'none';
      if (ouvert) { editeurMotifs.style.display = 'none'; return; }
      motifsTexte.value = motifsActifs.filter(function (m) { return m !== MOTIF_AUTRE; }).join(NL);
      motifsMsg.textContent = '';
      editeurMotifs.style.display = '';
      motifsTexte.focus();
    };
    editeurMotifs.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-m]');
      if (!b) { return; }
      var action = b.getAttribute('data-m');
      if (action === 'annuler') { editeurMotifs.style.display = 'none'; return; }
      if (action === 'defaut') { motifsTexte.value = MOTIFS_DEFAUT.join(NL); return; }
      var liste = nettoyerMotifs(motifsTexte.value);
      if (!liste.length) { motifsMsg.textContent = 'Liste vide : saisissez au moins un motif, ou cliquez « Remettre les motifs par défaut ».'; return; }
      // Liste identique aux motifs par défaut : on n'enregistre rien (suivra les futurs défauts).
      var estDefaut = liste.join(NL) === MOTIFS_DEFAUT.join(NL);
      if (!enregistrerMotifsPerso(estDefaut ? null : liste)) {
        motifsMsg.textContent = 'Enregistrement impossible dans ce navigateur (stockage bloqué) : la liste ne vaut que jusqu\'à la fermeture de l\'onglet.';
      } else {
        editeurMotifs.style.display = 'none';
      }
      motifsActifs = listeMotifs(liste);
      r.gMotif.innerHTML = optionsMotif(r.gMotif.value);
      if (etat.mode === 'saisie' && etat.donnees) { rendre(); }
    });

    // Éditeur des personnes à prévenir : liste des salariés internes lue dans Foxyz (GET).
    var partListe = q('part_liste'), partMsg = q('part_msg');
    if (q('btnparticipants')) {
      q('btnparticipants').onclick = async function () {
        if (editeurPart.style.display !== 'none') { editeurPart.style.display = 'none'; return; }
        partMsg.textContent = '';
        partListe.textContent = 'Lecture de la liste des salariés…';
        editeurPart.style.display = '';
        var internes;
        try {
          internes = parserIntervenants(lireDoc(await lireGET('/Listes/liste_intervenant.php?id_objet=affectation_0')));
        } catch (e) { partListe.textContent = ''; partMsg.textContent = 'Liste des salariés illisible : ' + e.message; return; }
        var moi = propre((document.querySelector('#id_employe_detail') || {}).value || '');
        var ids = participantsProposes.map(idEmploye);
        partListe.innerHTML = internes.filter(function (p) { return p.nom !== moi; }).map(function (p) {
          return '<label style="display:block;padding:2px 0;"><input type="checkbox" data-part="' + esc(p.valeur) + '"' +
            (ids.indexOf(p.id) >= 0 ? ' checked' : '') + '> ' + esc(p.nom) + '</label>';
        }).join('') || '<span class="mjd-gris">Aucun autre salarié interne.</span>';
      };
    }
    editeurPart.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-pp]');
      if (!b) { return; }
      if (b.getAttribute('data-pp') === 'annuler') { editeurPart.style.display = 'none'; return; }
      var liste = nettoyerParticipants([].map.call(partListe.querySelectorAll('input[data-part]:checked'), function (c) { return c.getAttribute('data-part'); }));
      participantsProposes = liste;
      if (!enregistrerParticipantsProposes(liste)) {
        partMsg.textContent = 'Enregistrement impossible dans ce navigateur (stockage bloqué) : la liste ne vaut que jusqu\'à la fermeture de l\'onglet.';
      } else {
        editeurPart.style.display = 'none';
      }
      if (etat.mode === 'apercu') { rendrePied(); }
    });

    // Barre d'actions groupées.
    r.gMotif.onchange = function () { r.gMotifTexte.style.display = r.gMotif.value === MOTIF_AUTRE ? '' : 'none'; };
    barreSel.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-g]');
      if (b) { actionGroupee(b.getAttribute('data-g')); }
    });
    // Entrée dans un champ de la barre = clic sur son bouton « Appliquer ».
    barreSel.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter') { return; }
      var nom = ev.target.getAttribute('data-r');
      var action = { g_date: 'fixer', g_jours: 'decaler', g_motif: 'motif', g_motif_texte: 'motif' }[nom];
      if (action) { ev.preventDefault(); actionGroupee(action); }
    });

    // Tableau : liens, cases, saisies, motifs (délégation d'événements).
    // Maj enfoncée au clic sur une case de ligne : retenu pour l'événement « change » qui suit.
    var majDernierClic = false;
    // Maj+clic : empêche le navigateur de surligner le texte entre les deux clics.
    corps.addEventListener('mousedown', function (ev) {
      if (ev.shiftKey && ev.target.closest('.mjd-case')) { ev.preventDefault(); }
    });
    corps.addEventListener('click', function (ev) {
      // Clic dans la cellule à côté de la case : on bascule la case comme si on l'avait cliquée.
      var cellule = ev.target.closest('.mjd-case');
      if (cellule && ev.target.tagName !== 'INPUT') {
        var cb = cellule.querySelector('input[type=checkbox]');
        if (cb) {
          cb.checked = !cb.checked;
          if (cb.getAttribute('data-k') === 'sel') { majDernierClic = ev.shiftKey; }
          cb.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return;
      }
      if (ev.target.getAttribute('data-k') === 'sel') { majDernierClic = ev.shiftKey; }
      var a = ev.target.closest('a[data-fiche]');
      if (!a) { return; }
      ev.preventDefault();
      window.open(urlFiche(a.getAttribute('data-fiche')), '_blank');
    });
    corps.addEventListener('change', function (ev) {
      var el = ev.target, lc = el.getAttribute('data-lc');
      if (el.getAttribute('data-r') === 'toutcocher') {
        etat.visibles.forEach(function (l) { if (el.checked) { etat.selection[l.lc] = true; } else { delete etat.selection[l.lc]; } });
        rendre();
        return;
      }
      if (!lc) { return; }
      var k = el.getAttribute('data-k');
      if (k === 'sel') {
        // Maj+clic : toute la plage depuis la case précédente prend l'état de la case cliquée.
        var plage = majDernierClic && etat.ancreSel
          ? plageSelection(etat.visibles.map(function (l) { return String(l.lc); }), etat.ancreSel, lc)
          : [lc];
        majDernierClic = false;
        etat.ancreSel = lc;
        plage.forEach(function (x) {
          if (el.checked) { etat.selection[x] = true; } else { delete etat.selection[x]; }
          var c = corps.querySelector('input[data-k="sel"][data-lc="' + x + '"]');
          if (c) { c.checked = el.checked; }
          majLigne(x);   // surlignage de la ligne sélectionnée
        });
        majCompteursSaisie();
        return;
      } else if (k === 'delai') {
        if (el.value) { etat.saisies[lc] = el.value; } else { delete etat.saisies[lc]; }
      } else if (k === 'motif') {
        etat.motifs[lc] = { choix: el.value, texte: (etat.motifs[lc] || {}).texte || '' };
      } else if (k === 'motiftexte') {
        etat.motifs[lc] = { choix: MOTIF_AUTRE, texte: el.value };
      }
      // Choix « Autre… » : on redessine la cellule motif pour faire apparaître le champ texte.
      majLigne(lc, k === 'motif');
      majCompteursSaisie();
    });
    // Saisie clavier dans une date : contrôle dès que la valeur change.
    corps.addEventListener('input', function (ev) {
      var el = ev.target;
      if (el.getAttribute('data-k') === 'delai') {
        var lc = el.getAttribute('data-lc');
        if (el.value) { etat.saisies[lc] = el.value; } else { delete etat.saisies[lc]; }
        majLigne(lc);
        majCompteursSaisie();
      }
    });
    // Touche Échap : tout désélectionner (en saisie seulement). Retiré à la fermeture du panneau.
    document.addEventListener('keydown', toucheEchap);
    pied.addEventListener('click', function (ev) {
      var a = ev.target.closest('a[data-fiche]');
      if (a) {
        ev.preventDefault();
        window.open(urlFiche(a.getAttribute('data-fiche')), '_blank');
        return;
      }
      var b = ev.target.closest('[data-p]');
      if (b) { actionPied(b.getAttribute('data-p')); }
    });
    pied.addEventListener('input', function (ev) {
      if (ev.target.getAttribute('data-r') === 'confnb') { majBoutonConfirmer(); }
      if (ev.target.getAttribute('data-r') === 'noter' && etat.lot) { etat.lot.noter = ev.target.checked; rendrePied(); }
      if (ev.target.hasAttribute('data-invite') && etat.lot) {
        var v = ev.target.getAttribute('data-invite');
        etat.lot.invites = etat.lot.invites.filter(function (x) { return x !== v; });
        if (ev.target.checked) { etat.lot.invites.push(v); }
        rendrePied();
      }
    });

    r.horizon.value = etat.horizon;
    r.retards.checked = etat.retards;
    document.body.appendChild(fond);
    return r;
  }

  /** Échap : tout désélectionner, si le panneau est ouvert, en saisie, avec une sélection. */
  function toucheEchap(ev) {
    if (ev.key !== 'Escape' || !refs || etat.mode !== 'saisie') { return; }
    if (ev.target && ev.target.tagName === 'TEXTAREA') { return; } // Échap dans l'éditeur de motifs
    if (!Object.keys(etat.selection).length) { return; }
    ev.preventDefault();
    actionGroupee('aucun');
  }

  function fermerPanneau() {
    if (!refs) { return; }
    if (etat.mode === 'execution') { return; } // ne jamais fermer pendant une écriture
    refs.fond.remove();
    refs = null;
    document.removeEventListener('keydown', toucheEchap);
    etat.donnees = null;
    etat.saisies = {}; etat.motifs = {}; etat.selection = {}; etat.ancreSel = null;
    etat.mode = 'saisie'; etat.lot = null;
  }

  function ouvrirPanneau() {
    if (refs) { refs.fond.style.display = 'block'; return; }
    refs = creerPanneau();
    lancerChargement();
  }

  async function lancerChargement() {
    if (!refs) { return; }
    etat.mode = 'saisie'; etat.lot = null;
    refs.bandeau.style.display = 'none';
    refs.info.style.display = 'none';
    refs.compteurs.textContent = '';
    refs.corps.innerHTML = '<div style="padding:40px;text-align:center;color:#555;font-size:14px;">Chargement…</div>';
    refs.pied.innerHTML = '';
    try {
      var d = await charger();
      if (!refs) { return; }
      etat.donnees = d;
      etat.horodatage = new Date();
      // Saisies gardées seulement pour les lignes encore en cours.
      var existe = {};
      d.lignes.forEach(function (l) { existe[l.lc] = true; });
      ['saisies', 'motifs', 'selection'].forEach(function (cle) {
        Object.keys(etat[cle]).forEach(function (lc) { if (!existe[lc]) { delete etat[cle][lc]; } });
      });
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

  // ---------------------------------------------------------------- rendu du tableau

  function lienCde(l) {
    var chemin = '../Formulaires/revue_contrat.php?id_commande=' + l.commande;
    return '<a href="#" class="mjd-lien" data-fiche="' + esc(chemin) + '" title="Ouvrir la revue des exigences de la commande ' + esc(l.commande) + ' (nouvel onglet)">Cde ' + esc(l.commande) + '</a>';
  }

  function nbSaisies() {
    if (!etat.donnees) { return 0; }
    return listeModifications(etat.donnees.lignes, etat.saisies, etat.motifs, aujourdhuiMinuit()).modifications.length;
  }

  /** État d'une ligne : { modifiee, erreur, avertissement }. */
  function etatLigne(l, aujourdhui) {
    var v = validerSaisie(etat.saisies[l.lc], aujourdhui);
    var modifiee = !!v.date && !(l.negociee && cleJour(v.date) === cleJour(l.negociee));
    return { modifiee: modifiee, erreur: v.erreur, avertissement: modifiee ? v.avertissement : '', identique: !!v.date && !modifiee };
  }

  function celluleMotif(l, modifiee) {
    if (!modifiee) { return ''; }
    var m = etat.motifs[l.lc] || {};
    return '<select data-lc="' + esc(l.lc) + '" data-k="motif">' + optionsMotif(m.choix || '') + '</select>' +
      (m.choix === MOTIF_AUTRE ? '<br><input type="search" class="mjd-texte" data-lc="' + esc(l.lc) + '" data-k="motiftexte" value="' + esc(m.texte || '') + '" placeholder="précisez" style="width:140px !important;margin-top:3px;">' : '');
  }

  function htmlLigne(l, aujourdhui, avecOF, tous) {
    var retard = estEnRetard(l, aujourdhui);
    var e = etatLigne(l, aujourdhui);
    var classes = [retard ? 'mjd-retard' : '', e.modifiee ? 'mjd-modif' : '', e.erreur ? 'mjd-erreur' : '', etat.selection[l.lc] ? 'mjd-sel' : ''].join(' ');
    var qte = esc(l.quantite);
    if (l.qteLivree && !/^0(,0+)?$/.test(l.qteLivree)) {
      qte += '<span class="mjd-badge" style="background:#E3F2FD;color:#0D47A1;" title="Livraison partielle">livré ' + esc(l.qteLivree) + '</span>';
    }
    var msg = e.erreur ? '<div class="mjd-msg" style="color:#B71C1C;">' + esc(e.erreur) + '</div>' :
      e.avertissement ? '<div class="mjd-msg" style="color:#E65100;">⚠ ' + esc(e.avertissement) + '</div>' :
      e.identique ? '<div class="mjd-msg mjd-gris">identique : rien à faire</div>' : '';
    return '<tr data-lc="' + esc(l.lc) + '" class="' + classes + '">' +
      '<td class="mjd-case" title="Cliquer pour sélectionner (Maj+clic : toute une plage)"><input type="checkbox" data-lc="' + esc(l.lc) + '" data-k="sel"' + (etat.selection[l.lc] ? ' checked' : '') + '></td>' +
      '<td style="white-space:nowrap;">' + lienCde(l) + '</td>' +
      '<td>' + esc(l.lc) + '</td>' +
      '<td>' + esc(l.client) + '</td>' +
      '<td>' + esc(l.refClient) + (l.contact ? '<div class="mjd-gris">' + esc(l.contact) + '</div>' : '') + '</td>' +
      '<td title="' + esc(l.detail) + '" style="max-width:340px;">' + esc(l.designation) +
        (l.revueValidee ? '' : '<span class="mjd-badge" style="background:#FFF3E0;color:#E65100;">revue non validée</span>') + '</td>' +
      '<td style="white-space:nowrap;">' + qte + '</td>' +
      (avecOF ? '<td>' + esc(l.of) + '</td><td style="white-space:nowrap;">' + esc(l.totalHT) + '</td>' : '') +
      '<td style="white-space:nowrap;">' + formatDate(l.souhaitee) + '</td>' +
      '<td style="white-space:nowrap;">' + formatDate(l.planifiee) + '</td>' +
      '<td class="mjd-neg" style="white-space:nowrap;">' + (l.negociee ? formatDate(l.negociee) : '<i>vide</i>') + (retard ? ' ▲' : '') + '</td>' +
      '<td style="white-space:nowrap;"><input type="date" data-lc="' + esc(l.lc) + '" data-k="delai" value="' + esc(etat.saisies[l.lc] || '') + '" min="2020-01-01" max="2035-12-31">' + msg + '</td>' +
      '<td data-cell="motif">' + celluleMotif(l, e.modifiee) + '</td>' +
      (tous ? '<td>' + esc(l.commercial) + '</td>' : '') +
      '</tr>';
  }

  /** Met à jour une seule ligne (sans redessiner le tableau : le focus est gardé). */
  function majLigne(lc, forcerMotif) {
    if (!refs || !etat.donnees) { return; }
    var tr = refs.corps.querySelector('tr[data-lc="' + lc + '"]');
    var l = etat.donnees.lignes.filter(function (x) { return x.lc === lc; })[0];
    if (!tr || !l) { return; }
    var a = aujourdhuiMinuit(), e = etatLigne(l, a);
    tr.classList.toggle('mjd-modif', e.modifiee);
    tr.classList.toggle('mjd-erreur', !!e.erreur);
    tr.classList.toggle('mjd-sel', !!etat.selection[lc]);
    var champ = tr.querySelector('input[data-k="delai"]');
    var ancienMsg = champ.parentNode.querySelector('.mjd-msg');
    if (ancienMsg) { ancienMsg.remove(); }
    var texte = e.erreur || (e.avertissement ? '⚠ ' + e.avertissement : '') || (e.identique ? 'identique : rien à faire' : '');
    if (texte) {
      var div = document.createElement('div');
      div.className = 'mjd-msg' + (e.identique && !e.erreur ? ' mjd-gris' : '');
      div.style.color = e.erreur ? '#B71C1C' : (e.avertissement ? '#E65100' : '');
      div.textContent = texte;
      champ.parentNode.appendChild(div);
    }
    var cm = tr.querySelector('[data-cell="motif"]');
    // Ne pas redessiner la cellule pendant qu'on tape le texte libre (perte du focus).
    var focusMotif = cm.contains(document.activeElement);
    if (forcerMotif || !focusMotif) {
      cm.innerHTML = celluleMotif(l, e.modifiee);
      var texte2 = cm.querySelector('input[data-k="motiftexte"]');
      if (forcerMotif && texte2) { texte2.focus(); }
    }
  }

  function rendre() {
    if (!refs || !etat.donnees) { return; }
    if (etat.mode !== 'saisie') { rendrePied(); return; }
    var aujourdhui = aujourdhuiMinuit();
    var fin = finHorizon(etat.horizon, aujourdhui, etat.dateLibre);
    var lignes = filtrerLignes(etat.donnees.lignes, {
      commercial: etat.commercial, fin: fin, retards: etat.retards, recherche: etat.recherche, aujourdhui: aujourdhui
    });
    etat.visibles = lignes;
    var nbRetard = lignes.filter(function (l) { return estEnRetard(l, aujourdhui); }).length;
    var nbSansDelai = lignes.filter(function (l) { return !l.negociee; }).length;
    refs.compteurs.innerHTML = esc(lignes.length) + ' ligne(s)' +
      (nbRetard ? ' · <span style="color:#B71C1C;">' + nbRetard + ' en retard</span>' : '') +
      (nbSansDelai ? ' · <span style="color:#6D4C00;">' + nbSansDelai + ' sans délai négocié</span>' : '') +
      (fin ? ' <span class="mjd-gris">(délai négocié jusqu\'au ' + formatDate(fin) + ')</span>' : '');

    var avecOF = etat.donnees.lignes.some(function (l) { return l.of || l.totalHT; });
    var tous = etat.commercial === '*';
    var toutCoche = lignes.length && lignes.every(function (l) { return etat.selection[l.lc]; });
    var h = '<table style="border-collapse:collapse;width:100%;"><thead><tr>' +
      '<th class="mjd-case"><input type="checkbox" data-r="toutcocher" title="Sélectionner les lignes affichées"' + (toutCoche ? ' checked' : '') + '></th>' +
      '<th>Cde</th><th>LC</th><th>Client</th><th>Réf. client</th><th>Article / désignation</th><th>Qté</th>' +
      (avecOF ? '<th>OF</th><th>Total HT</th>' : '') +
      '<th>Souhaitée</th><th>Planifiée</th><th>Négociée</th><th style="color:' + COULEUR + ';">Nouveau délai</th><th>Motif</th>' +
      (tous ? '<th>Commercial</th>' : '') +
      '</tr></thead><tbody>';
    if (!lignes.length) {
      h += '<tr><td colspan="17" style="padding:30px;text-align:center;color:#777;">Aucune ligne sur cet horizon.</td></tr>';
    }
    lignes.forEach(function (l) { h += htmlLigne(l, aujourdhui, avecOF, tous); });
    h += '</tbody></table>';
    refs.corps.innerHTML = h;
    majCompteursSaisie();
  }

  /** Barre de sélection + pied (modifications en attente). */
  function majCompteursSaisie() {
    if (!refs || !etat.donnees) { return; }
    var nbSel = Object.keys(etat.selection).length;
    refs.barreSel.style.display = nbSel && etat.mode === 'saisie' ? 'flex' : 'none';
    refs.aideSel.style.display = !nbSel && etat.mode === 'saisie' ? '' : 'none';
    refs.nbsel.textContent = nbSel + ' ligne(s) sélectionnée(s)';
    var cb = refs.corps.querySelector('[data-r="toutcocher"]');
    if (cb) { cb.checked = etat.visibles.length > 0 && etat.visibles.every(function (l) { return etat.selection[l.lc]; }); }
    if (etat.mode === 'saisie') { rendrePied(); }
  }

  function afficherMessagePied(texte) {
    if (!refs) { return; }
    var m = refs.pied.querySelector('[data-r="piedmsg"]');
    if (m) { m.textContent = texte; }
  }

  // ---------------------------------------------------------------- actions groupées

  function lignesSelectionnees() {
    return etat.donnees.lignes.filter(function (l) { return etat.selection[l.lc]; });
  }

  function actionGroupee(action) {
    var sel = lignesSelectionnees(), msg = '';
    if (action === 'tout') {
      etat.visibles.forEach(function (l) { etat.selection[l.lc] = true; });
    } else if (action === 'aucun') {
      etat.selection = {};
    } else if (action === 'effacer') {
      sel.forEach(function (l) { delete etat.saisies[l.lc]; delete etat.motifs[l.lc]; });
      msg = 'Saisies effacées sur ' + sel.length + ' ligne(s).';
    } else if (action === 'fixer') {
      var v = validerSaisie(refs.gDate.value, aujourdhuiMinuit());
      if (!v.date) { refs.gMsg.textContent = 'Date à appliquer : ' + (v.erreur || 'à renseigner') + '.'; return; }
      sel.forEach(function (l) { etat.saisies[l.lc] = isoDate(v.date); });
      msg = formatDate(v.date) + ' appliqué à ' + sel.length + ' ligne(s).' + (v.avertissement ? ' ⚠ ' + v.avertissement + '.' : '');
    } else if (action === 'decaler') {
      var n = parseInt(refs.gJours.value, 10);
      if (!n || isNaN(n) || Math.abs(n) > 250) { refs.gMsg.textContent = 'Nombre de jours ouvrés invalide (entre -250 et 250, différent de 0).'; return; }
      // Base : le nouveau délai déjà saisi s'il est valide, sinon le délai négocié actuel.
      var faits = 0, sautes = 0;
      sel.forEach(function (l) {
        var s = validerSaisie(etat.saisies[l.lc], aujourdhuiMinuit());
        var baseDate = s.date || l.negociee;
        if (!baseDate) { sautes++; return; }
        etat.saisies[l.lc] = isoDate(ajouterJoursOuvres(baseDate, n));
        faits++;
      });
      msg = 'Décalé de ' + n + ' jour(s) ouvré(s) : ' + faits + ' ligne(s)' + (sautes ? ', ' + sautes + ' sans délai ignorée(s)' : '') + '.';
    } else if (action === 'motif') {
      var choix = refs.gMotif.value;
      sel.forEach(function (l) {
        if (choix) { etat.motifs[l.lc] = { choix: choix, texte: choix === MOTIF_AUTRE ? refs.gMotifTexte.value : '' }; } else { delete etat.motifs[l.lc]; }
      });
      msg = 'Motif appliqué à ' + sel.length + ' ligne(s) (visible sur les lignes modifiées).';
    }
    rendre();
    refs.gMsg.textContent = msg;
  }

  // ---------------------------------------------------------------- pied : aperçu, exécution, rapport

  function rendrePied() {
    if (!refs || !etat.donnees) { return; }
    var a = aujourdhuiMinuit();
    if (etat.mode === 'saisie') {
      var lm = listeModifications(etat.donnees.lignes, etat.saisies, etat.motifs, a);
      var nb = lm.modifications.length;
      var visibles = {};
      etat.visibles.forEach(function (l) { visibles[l.lc] = true; });
      var horsFiltre = lm.modifications.filter(function (m) { return !visibles[m.ligne.lc]; }).length;
      refs.pied.innerHTML = '<div class="mjd-barre">' +
        '<b>' + nb + ' modification(s) en attente</b>' +
        (horsFiltre ? '<span class="mjd-gris">dont ' + horsFiltre + ' hors filtre</span>' : '') +
        (lm.erreurs.length ? '<span style="color:#B71C1C;">' + lm.erreurs.length + ' saisie(s) invalide(s) à corriger</span>' : '') +
        '<span style="flex:1"></span>' +
        '<button class="mjd-btn" data-p="annuler"' + (nb || lm.erreurs.length ? '' : ' disabled') + '>Annuler toutes les saisies</button>' +
        '<button class="mjd-princ" data-p="valider"' + (nb && !lm.erreurs.length ? '' : ' disabled') + '>Valider →</button>' +
        '<span data-r="piedmsg" style="flex-basis:100%;font-size:11px;color:#6D4C00;"></span>' +
        '</div>';
      return;
    }
    var lot = etat.lot, mods = lot.modifications;
    var h = '';
    if (etat.mode === 'apercu') {
      h += '<div style="font-weight:bold;font-size:14px;margin-bottom:6px;">' + mods.length + ' ligne(s) vont être modifiées sur ' +
        '<span style="color:' + (ENV === 'PROD' ? '#B71C1C' : '#2E7D32') + ';">' + ENV + '</span>' +
        (SIMULATION ? ' <span style="background:#455A64;color:#fff;border-radius:4px;padding:1px 6px;font-size:11px;">SIMULATION : rien ne sera écrit dans Foxyz</span>' : '') + '</div>';
    } else if (etat.mode === 'execution') {
      h += '<div style="font-weight:bold;font-size:14px;margin-bottom:6px;">' + esc(lot.phase || 'Écriture en cours… ne fermez pas cet onglet.') + '</div>';
    } else {
      var c = compterStatuts(lot.resultats);
      h += '<div style="font-weight:bold;font-size:14px;margin-bottom:6px;">Terminé' + (SIMULATION ? ' (SIMULATION : données Foxyz inchangées)' : '') + ' — ' +
        '<span style="color:#2E7D32;">' + c.OK + ' modifiée(s)</span> · ' +
        '<span style="color:#B71C1C;">' + c.ECHEC + ' en échec</span> · ' +
        c.IGNOREE + ' ignorée(s) · ' + c['NON TRAITEE'] + ' non traitée(s)</div>';
    }
    h += '<table style="border-collapse:collapse;width:100%;font-size:12px;"><thead><tr><th>Cde</th><th>LC</th><th>Article</th><th>Ancien</th><th></th><th>Nouveau</th><th>Motif</th><th>Statut</th></tr></thead><tbody>';
    mods.forEach(function (m, i) {
      var r = lot.resultats ? lot.resultats[i] : null;
      var st = lot.statuts ? lot.statuts[i] : null;
      var statut = r ? r.statut : (st ? st.statut : '');
      var detail = r ? r.detail : (st ? st.detail : '');
      var icone = { 'EN COURS': '⏳', 'OK': '✅', 'ECHEC': '❌', 'NON TRAITEE': '⏸', 'IGNOREE': '⏭' }[statut] || '';
      h += '<tr><td>' + lienCde(m.ligne) + '</td><td>' + esc(m.ligne.lc) + '</td><td>' + esc(m.ligne.designation) + '</td>' +
        '<td>' + (m.ancien ? formatDate(m.ancien) : '<i>vide</i>') + '</td><td>→</td>' +
        '<td><b>' + formatDate(m.nouveau) + '</b>' + (m.avertissement ? ' <span style="color:#E65100;">⚠ ' + esc(m.avertissement) + '</span>' : '') + '</td>' +
        '<td>' + esc(m.motif) + '</td>' +
        '<td>' + icone + ' ' + esc(statut === 'OK' && SIMULATION ? 'OK (simulé)' : statut) + (detail && (statut !== 'OK' || !SIMULATION) ? ' <span class="mjd-gris">' + esc(detail) + '</span>' : '') + '</td></tr>';
    });
    h += '</tbody></table>';
    if (etat.mode === 'apercu') {
      // Note dans Foxyz : case cochée par défaut (TEMP en v1.2+), simple mention sinon.
      h += '<div style="margin-top:8px;font-size:12px;">' + (NOTE_ACTIVE
        ? '<label><input type="checkbox" data-r="noter"' + (lot.noter ? ' checked' : '') + '> <b>Noter dans Foxyz</b> : un message par commande dans sa discussion « ' + esc(TITRE_DISCUSSION) + ' » (créée si besoin, visible dans la revue d\'exigence ; motif, ancien → nouveau délai)</label>'
        : '<span class="mjd-gris">Note dans Foxyz : ' + (SIMULATION ? 'inactive en simulation' : 'en test sur TEMP, pas encore active sur ' + ENV) + '.</span>') + '</div>';
      // v1.3 : personnes à prévenir (décochées par défaut) et effet sur la clôture.
      if (NOTE_ACTIVE && lot.noter) {
        h += '<div style="margin:4px 0 0 22px;font-size:12px;">' +
          (participantsProposes.length
            ? 'Prévenir aussi : ' + participantsProposes.map(function (v) {
                return '<label style="margin-right:12px;"><input type="checkbox" data-invite="' + esc(v) + '"' + (lot.invites.indexOf(v) >= 0 ? ' checked' : '') + '> ' + esc(nomParticipant(v)) + '</label>';
              }).join('') + '<br>'
            : '') +
          '<span class="mjd-gris">' + (lot.invites.length
            ? 'Personne(s) cochée(s) ajoutée(s) comme participant(s) : notifiée(s), peuvent répondre ; discussion laissée ouverte.'
            : 'Vous seul : la discussion est clôturée après le message (visible dans la revue d\'exigence avec tout son historique, hors liste « En cours »). ' +
              'Une discussion qui a déjà d\'autres participants reste ouverte.') +
          (participantsProposes.length ? '' : ' Pour pouvoir prévenir quelqu\'un : bouton « Participants… ».') + '</span></div>';
      }
      h += '<div class="mjd-barre" style="margin-top:8px;">' +
        (ENV === 'PROD' ? '<label style="color:#B71C1C;font-weight:bold;">Tapez ' + mods.length + ' pour confirmer : <input type="number" data-r="confnb" style="width:70px !important;"></label>' : '') +
        '<button class="mjd-princ" data-p="confirmer"' + (ENV === 'PROD' ? ' disabled' : '') + '>' + (SIMULATION ? 'Confirmer (simulation)' : 'Confirmer l\'écriture') + '</button>' +
        '<button class="mjd-btn" data-p="retour">← Retour à la saisie</button>' +
        '</div>';
    } else if (etat.mode === 'rapport') {
      var cdes = [];
      mods.forEach(function (m) { if (cdes.indexOf(m.ligne.commande) === -1) { cdes.push(m.ligne.commande); } });
      if (lot.notes && lot.notes.length) {
        var nbOk = lot.notes.filter(function (n) { return n.statut === 'OK'; }).length;
        h += '<div style="margin-top:8px;font-size:12px;"><b>Notes dans Foxyz : ' + nbOk + '/' + lot.notes.length + ' commande(s)</b><br>' +
          lot.notes.map(function (n) {
            return (n.statut === 'OK' ? '✅ ' : '❌ ') + lienCde({ commande: n.commande }) + ' : ' + esc(n.detail);
          }).join('<br>') + '</div>';
      }
      h += '<div class="mjd-barre" style="margin-top:8px;">' +
        '<button class="mjd-princ" data-p="csv">Télécharger le journal CSV</button>' +
        '<button class="mjd-btn" data-p="fin">Retour au récap</button>' +
        '<span class="mjd-gris" style="flex-basis:100%;">Commandes touchées (revue des exigences, pour imprimer / envoyer l\'ARC si besoin) : ' +
          cdes.map(function (n) { return lienCde({ commande: n }); }).join(' · ') + '</span>' +
        '</div>';
    }
    refs.pied.innerHTML = h;
  }

  function majBoutonConfirmer() {
    var champ = refs.pied.querySelector('[data-r="confnb"]');
    var b = refs.pied.querySelector('[data-p="confirmer"]');
    if (champ && b) { b.disabled = String(champ.value).trim() !== String(etat.lot.modifications.length); }
  }

  /** Bascule l'interface entre saisie et aperçu / exécution / rapport. */
  function changerMode(mode) {
    etat.mode = mode;
    var enSaisie = mode === 'saisie';
    refs.corps.style.display = enSaisie ? '' : 'none';
    refs.pied.style.maxHeight = enSaisie ? '55%' : 'none';
    refs.pied.style.flex = enSaisie ? '' : '1';
    [refs.commercial, refs.horizon, refs.datelibre, refs.retards, refs.recherche, refs.actualiser].forEach(function (el) { el.disabled = !enSaisie; });
    majCompteursSaisie();
    if (enSaisie) { rendre(); } else { rendrePied(); }
  }

  async function actionPied(action) {
    if (action === 'annuler') {
      etat.saisies = {}; etat.motifs = {};
      rendre();
    } else if (action === 'valider') {
      var lm = listeModifications(etat.donnees.lignes, etat.saisies, etat.motifs, aujourdhuiMinuit());
      if (!lm.modifications.length || lm.erreurs.length) { return; }
      etat.lot = { modifications: lm.modifications, statuts: [], resultats: null, horodatage: null, noter: true, invites: [], notes: [] };
      changerMode('apercu');
    } else if (action === 'retour') {
      etat.lot = null;
      changerMode('saisie');
    } else if (action === 'confirmer') {
      var b = refs.pied.querySelector('[data-p="confirmer"]');
      if (!b || b.disabled) { return; }
      await executer();
    } else if (action === 'csv') {
      telechargerCSV();
    } else if (action === 'fin') {
      // Les lignes traitées avec succès perdent leur saisie ; les autres la gardent.
      etat.lot.resultats.forEach(function (r) {
        if (r.statut === 'OK') { delete etat.saisies[r.mod.ligne.lc]; delete etat.motifs[r.mod.ligne.lc]; delete etat.selection[r.mod.ligne.lc]; }
      });
      etat.lot = null;
      if (SIMULATION) { changerMode('saisie'); } else { etat.mode = 'saisie'; lancerChargement(); }
    }
  }

  /** Relit la revue de masse (GET) : base du contrôle de concurrence et de la relecture. */
  async function relireRevue() {
    return parserRevueMasse(lireDoc(await lireGET(URL_REVUE)));
  }

  /**
   * Validation confirmée :
   *   1. contrôle de concurrence (relecture de la revue) : lignes plus en cours ou
   *      modifiées par quelqu'un d'autre => IGNOREE ;
   *   2. écriture ligne par ligne (arrêt après 3 échecs consécutifs) ;
   *   3. relecture : chaque ligne « success » doit relire le nouveau délai.
   */
  async function executer() {
    var lot = etat.lot, mods = lot.modifications;
    lot.horodatage = new Date();
    lot.phase = 'Contrôle : relecture de Foxyz avant écriture…';
    changerMode('execution');
    function maj() { if (refs) { rendrePied(); } }

    // 1. Concurrence
    var ignorances;
    try {
      ignorances = controlerConcurrence(mods, await relireRevue());
    } catch (e) {
      lot.resultats = mods.map(function (m) { return { mod: m, statut: 'NON TRAITEE', detail: 'relecture avant écriture impossible : ' + e.message }; });
      if (refs) { changerMode('rapport'); }
      return;
    }
    var aEcrire = [], positions = [];
    mods.forEach(function (m, i) {
      if (ignorances[i]) { lot.statuts[i] = { statut: 'IGNOREE', detail: ignorances[i] }; } else { aEcrire.push(m); positions.push(i); }
    });

    // 2. Écriture
    lot.phase = SIMULATION ? 'Écriture simulée…' : 'Écriture en cours… ne fermez pas cet onglet.';
    maj();
    var ecrits = await executerLot(aEcrire, ecrireModification, function (k, statut, detail) {
      lot.statuts[positions[k]] = { statut: statut, detail: detail };
      maj();
    });

    // 3. Relecture (inutile en simulation : rien n'a été écrit)
    if (!SIMULATION && ecrits.some(function (r) { return r.statut === 'OK'; })) {
      lot.phase = 'Relecture de Foxyz après écriture…';
      maj();
      try {
        ecrits = verifierRelecture(ecrits, await relireRevue());
      } catch (e) {
        ecrits = ecrits.map(function (r) {
          return r.statut === 'OK' ? { mod: r.mod, statut: 'ECHEC', detail: 'réponse success mais relecture impossible (' + e.message + ') : vérifier à la main' } : r;
        });
      }
    }

    // Résultats dans l'ordre de l'aperçu.
    lot.resultats = mods.map(function (m, i) {
      var k = positions.indexOf(i);
      return k >= 0 ? ecrits[k] : { mod: m, statut: 'IGNOREE', detail: ignorances[i] };
    });

    // 4. Note dans Foxyz : un message par commande, pour les lignes écrites et relues OK.
    //    Un échec de note ne change pas le statut des délais (déjà écrits et relus).
    lot.notes = [];
    if (NOTE_ACTIVE && lot.noter) {
      var groupes = regrouperParCommande(lot.resultats);
      for (var g = 0; g < groupes.length; g++) {
        lot.phase = 'Note dans Foxyz : commande ' + groupes[g].commande + ' (' + (g + 1) + '/' + groupes.length + ')…';
        maj();
        var note;
        try { note = await noterCommande(groupes[g], lot.invites); } catch (e) { note = { statut: 'ECHEC', detail: e.message }; }
        note.commande = groupes[g].commande;
        lot.notes.push(note);
        groupes[g].resultats.forEach(function (r) { r.note = note.statut === 'OK' ? 'OK' : 'ECHEC : ' + note.detail; });
      }
    }
    if (!refs) { return; }
    changerMode('rapport');
  }

  function telechargerCSV() {
    var lot = etat.lot;
    var champMoi = document.querySelector('#id_employe_detail');
    var csv = genererCSV(lot.resultats, {
      env: ENV, simulation: SIMULATION, horodatage: lot.horodatage,
      utilisateur: prenomUtilisateur(champMoi ? champMoi.value : '', document.title),
      commercial: etat.commercial
    });
    // BOM UTF-8 pour qu'Excel lise correctement les accents.
    var blob = new Blob([String.fromCharCode(0xFEFF) + csv], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = nomFichierCSV(ENV, lot.horodatage);
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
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
    console.log('[Foxyz-delais] pret v1.3 (' + ENV + ', ' + (SIMULATION ? 'ecriture SIMULEE' : 'ECRITURE REELLE') + ')');
  });
})();
