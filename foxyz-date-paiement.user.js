// ==UserScript==
// @name         Foxyz - Date de paiement client
// @namespace    mecanickel
// @version      0.3
// @updateURL    https://raw.githubusercontent.com/Bastien-Mecanickel/Template_TapeMonkey/main/foxyz-date-paiement.user.js
// @downloadURL  https://raw.githubusercontent.com/Bastien-Mecanickel/Template_TapeMonkey/main/foxyz-date-paiement.user.js
// @description  Donne la date de paiement d'une facture selon les conditions de reglement du client (lecture seule)
// @author       Bastien BARBIER
// @match        https://mecanickel.gpao-foxyz.fr/ERP/Interfaces/*
// @match        https://temp-mecanickel.gpao-foxyz.fr/ERP/Interfaces/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

/*
  CHANGELOG
  0.3 (18/12/2026) : boutons Rafraichir et Fermer remis en haut a droite de l'en-tete (le CSS de Foxyz les deplacait).
  0.2 (18/12/2026) : bouton Rafraichir (remet a zero : date du jour, client du BL ouvert s'il y en a un)
    et remise a zero complete a la fermeture, pour laisser l'outil ouvert et passer d'un BL a l'autre.
  0.1 (18/12/2026) : premiere version.
    - Client lu sur le BL ouvert (#id_entreprise / #mode_entreprise), sinon saisie avec suggestions.
    - Date de facture = aujourd'hui par defaut. Resultat : date de paiement + date de facture
      a viser pour etre paye plus tot.
    - Calcul des conditions reproduit puis verifie sur 414 factures reelles PROD (99 % de concordance
      avec l'echeance calculee par Foxyz ; les ecarts sont des factures a condition specifique).

  LECTURE SEULE. Requetes emises (toutes en GET, jamais d'ecriture) :
    - ../Tableaux/_tableau_general.php?id_tableau_foxyz=5   (liste des entreprises, 1 fois par session)
    - ../Formulaires/entreprise.php?id_entreprise=N         (secours, seulement si la colonne
                                                              "condition de reglement" manque dans la liste)
  Aucun clic sur un bouton Foxyz, aucune modification de champ Foxyz.
*/

(function () {
  'use strict';

  // ===== DEBUT LOGIQUE ECHEANCE =====
  // Dates manipulees en UTC (minuit) pour eviter tout decalage d'heure d'ete.
  var JOURS_SEMAINE = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];

  function ajouterJours(d, n) { return new Date(d.getTime() + n * 86400000); }
  function finDeMois(d) { return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)); }

  // Transforme l'intitule d'une condition en regle de calcul. Renvoie null si non reconnu.
  function parserCondition(texte) {
    var c = String(texte || '').toUpperCase().replace(/\s+/g, ' ').trim();
    if (!c) { return null; }
    var m;
    if (/RECEPTION|R\u00c9CEPTION|COMPTANT/.test(c)) { return { type: 'reception', n: 0 }; }
    // "FIN DE MOIS 45 JOURS NETS" : fin du mois de facture, puis +45 jours
    m = /^FIN DE MOIS (\d+) JOURS?/.exec(c);
    if (m) { return { type: 'fdm_puis_jours', n: +m[1] }; }
    // "30 JOURS FIN DE MOIS LE 15" : +30 jours, fin de mois, puis le 15 du mois suivant
    m = /(\d+) JOURS? FIN DE MOIS LE (\d+)/.exec(c);
    if (m) { return { type: 'jours_fdm_le', n: +m[1], jour: +m[2] }; }
    // "45 JOURS FIN DE MOIS" : +45 jours, puis fin de ce mois
    m = /(\d+) JOURS? FIN DE MOIS/.exec(c);
    if (m) { return { type: 'jours_puis_fdm', n: +m[1] }; }
    // "60 JOURS NET"
    m = /(\d+) JOURS? NETS?/.exec(c);
    if (m) { return { type: 'net', n: +m[1] }; }
    return null;
  }

  function calculerEcheance(regle, dateFacture) {
    switch (regle.type) {
      case 'reception': return dateFacture;
      case 'net': return ajouterJours(dateFacture, regle.n);
      case 'jours_puis_fdm': return finDeMois(ajouterJours(dateFacture, regle.n));
      case 'fdm_puis_jours': return ajouterJours(finDeMois(dateFacture), regle.n);
      case 'jours_fdm_le': return ajouterJours(finDeMois(ajouterJours(dateFacture, regle.n)), regle.jour);
    }
    return null;
  }

  // Date de facture la plus tardive (strictement avant celle saisie) qui avance le paiement.
  function datePourPayerPlusTot(regle, dateFacture) {
    var cible = calculerEcheance(regle, dateFacture).getTime();
    for (var i = 1; i <= 120; i++) {
      var d = ajouterJours(dateFacture, -i);
      var e = calculerEcheance(regle, d);
      if (e.getTime() < cible) { return { facture: d, paiement: e, jours: Math.round((cible - e.getTime()) / 86400000) }; }
    }
    return null;
  }

  function formatDateFR(d) {
    var j = ('0' + d.getUTCDate()).slice(-2), m = ('0' + (d.getUTCMonth() + 1)).slice(-2);
    return JOURS_SEMAINE[d.getUTCDay()] + ' ' + j + '/' + m + '/' + d.getUTCFullYear();
  }

  // "2026-12-18" (champ date HTML) -> Date UTC. null si invalide.
  function parseDateISO(s) {
    var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(s || ''));
    return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
  }
  function dateISOAujourdhui() {
    var n = new Date();
    return n.getFullYear() + '-' + ('0' + (n.getMonth() + 1)).slice(-2) + '-' + ('0' + n.getDate()).slice(-2);
  }

  // Minuscules sans accents, pour la recherche de client.
  function normaliser(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
  }
  // Suggestions : noms qui commencent par la saisie d'abord, puis ceux qui la contiennent.
  function suggererClients(clients, saisie, max) {
    var q = normaliser(saisie);
    if (!q) { return []; }
    var debut = [], contient = [];
    for (var i = 0; i < clients.length; i++) {
      var n = clients[i].norm;
      if (n.indexOf(q) === 0) { debut.push(clients[i]); } else if (n.indexOf(q) > 0) { contient.push(clients[i]); }
    }
    return debut.concat(contient).slice(0, max || 8);
  }
  // ===== FIN LOGIQUE ECHEANCE =====

  // Export pour les tests Node (hors navigateur, rien de plus n'est execute).
  if (typeof window === 'undefined') {
    module.exports = {
      parserCondition: parserCondition, calculerEcheance: calculerEcheance, datePourPayerPlusTot: datePourPayerPlusTot,
      formatDateFR: formatDateFR, parseDateISO: parseDateISO, suggererClients: suggererClients, normaliser: normaliser
    };
    return;
  }

  // =========================================================================
  // CONSTANTES
  // =========================================================================
  var ORANGE = '#CB4315';
  var ID_TABLEAU_ENTREPRISES = 5;
  var CHAMP_NOM = '2';          // id_foxyz_champ : raison sociale
  var CHAMP_CONDITION = '18';   // id_foxyz_champ : condition de reglement de l'entreprise

  var panneau = null;
  var clients = null;           // [{ id, nom, norm, condition (ou null si colonne absente) }]
  var clientChoisi = null;      // { id, nom, condition }
  var chargement = null;        // promesse de chargement de la liste

  // =========================================================================
  // HELPERS
  // =========================================================================
  function waitForReady() {
    return new Promise(function (resolve) {
      var t0 = Date.now();
      var t = setInterval(function () {
        if (window.$ || Date.now() - t0 > 10000) { clearInterval(t); resolve(); }
      }, 200);
    });
  }

  function nettoyer(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }

  // =========================================================================
  // LECTURE (GET uniquement)
  // =========================================================================
  // Liste des entreprises : un seul appel, mis en cache pour la session.
  function chargerClients() {
    if (chargement) { return chargement; }
    var url = '../Tableaux/_tableau_general.php?id_tableau_foxyz=' + ID_TABLEAU_ENTREPRISES + '&input_s0=';
    chargement = fetch(url, { credentials: 'same-origin' }).then(function (r) { return r.text(); }).then(function (html) {
      var doc = new DOMParser().parseFromString(html, 'text/html');
      var ths = doc.querySelectorAll('thead th');
      var iNom = -1, iCond = -1;
      for (var i = 0; i < ths.length; i++) {
        if (ths[i].querySelector('[id_foxyz_champ="' + CHAMP_NOM + '"]')) { iNom = i; }
        if (ths[i].querySelector('[id_foxyz_champ="' + CHAMP_CONDITION + '"]')) { iCond = i; }
      }
      if (iNom < 0) { throw new Error('Colonne nom introuvable dans la liste des entreprises'); }
      var liste = [];
      var lignes = doc.querySelectorAll('tbody tr');
      for (var k = 0; k < lignes.length; k++) {
        var cells = lignes[k].children;
        var oc = '';
        var el = lignes[k].querySelector('[onclick*="id_entreprise"]') || lignes[k];
        oc = el.getAttribute('onclick') || '';
        var m = /id_entreprise\D+(\d+)/.exec(oc);
        var nom = nettoyer(cells[iNom] && cells[iNom].textContent);
        if (!m || !nom) { continue; }
        var cond = iCond >= 0 ? nettoyer(cells[iCond] && cells[iCond].textContent) : null;
        if (cond === '-') { cond = ''; }
        liste.push({ id: m[1], nom: nom, norm: normaliser(nom), condition: cond });
      }
      clients = liste;
      console.log('[Foxyz-date-paiement] ' + liste.length + ' entreprises chargees' + (iCond < 0 ? ' (colonne condition absente : lecture a la demande)' : ''));
      return liste;
    });
    chargement.catch(function (e) { chargement = null; console.warn('[Foxyz-date-paiement] chargement liste : ' + e.message); });
    return chargement;
  }

  // Secours : lit la condition dans la fiche entreprise (GET du formulaire, sans l'ouvrir dans la page).
  function lireConditionFiche(idEntreprise) {
    return fetch('../Formulaires/entreprise.php?id_entreprise=' + encodeURIComponent(idEntreprise), { credentials: 'same-origin' })
      .then(function (r) { return r.text(); })
      .then(function (html) {
        var doc = new DOMParser().parseFromString(html, 'text/html');
        var champ = doc.getElementById('reglement_entreprise');
        return champ ? nettoyer(champ.getAttribute('value') || champ.value) : '';
      });
  }

  // Client du BL ouvert (formulaire dans la page) : "4 : DIOR (...)" et condition dans #mode_entreprise.
  function lireClientDuBL() {
    var ent = document.getElementById('id_entreprise');
    var mode = document.getElementById('mode_entreprise');
    if (!ent || !mode || !ent.offsetParent) { return null; }
    var brut = nettoyer(ent.value);
    if (!brut) { return null; }
    var m = /^(\d+)\s*:\s*(.*)$/.exec(brut);
    return { id: m ? m[1] : '', nom: m ? m[2] : brut, condition: nettoyer(mode.value) };
  }

  // =========================================================================
  // STYLES + PANNEAU
  // =========================================================================
  function injecterStyles() {
    if (document.getElementById('fzdp_styles')) { return; }
    var css = [
      '#fzdp_panneau{position:fixed;bottom:20px;right:92px;width:360px;background:#fff;border:1px solid #ccc;border-radius:6px;',
      'box-shadow:0 4px 18px rgba(0,0,0,.25);z-index:99999;font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#222;}',
      '#fzdp_entete{display:flex;align-items:center;justify-content:space-between;background:', ORANGE, ';color:#fff;',
      'padding:8px 10px;border-radius:5px 5px 0 0;font-weight:bold;font-size:13px;}',
      // Boutons de l'en-tete : positionnes en absolu a droite, !important pour resister au CSS de Foxyz sur <button>.
      '#fzdp_entete{position:relative;padding-right:64px !important;white-space:nowrap;}',
      '#fzdp_boutons{position:absolute !important;right:8px;top:50%;transform:translateY(-50%);display:flex !important;gap:10px;align-items:center;}',
      '#fzdp_fermer,#fzdp_rafraichir{position:static !important;float:none !important;margin:0 !important;width:auto !important;height:auto !important;',
      'min-width:0 !important;cursor:pointer;background:none !important;border:none !important;box-shadow:none !important;color:#fff !important;',
      'font-size:18px;line-height:1;padding:0 2px !important;}',
      '#fzdp_corps{padding:10px;}',
      '.fzdp_lib{display:block;color:#555;margin:8px 0 3px;}',
      '#fzdp_corps input[type=search],#fzdp_corps input[type=date]{width:100%;box-sizing:border-box;padding:5px 6px;',
      'border:1px solid #bbb;border-radius:3px;font-size:13px;}',
      '#fzdp_suggestions{border:1px solid #ccc;border-top:none;max-height:170px;overflow-y:auto;}',
      '.fzdp_sugg{padding:5px 6px;cursor:pointer;border-bottom:1px solid #eee;}',
      '.fzdp_sugg:hover{background:#fdf1ec;}',
      '.fzdp_sugg small{color:#888;}',
      '#fzdp_cond{margin-top:6px;color:#444;}',
      '#fzdp_resultat{margin-top:10px;}',
      '.fzdp_fort{background:#fdf1ec;border:1px solid ', ORANGE, ';border-radius:4px;padding:8px;}',
      '.fzdp_grand{font-size:16px;font-weight:bold;color:', ORANGE, ';}',
      '.fzdp_tot{margin-top:8px;padding:8px;border:1px dashed #bbb;border-radius:4px;background:#fafafa;}',
      '.fzdp_info{color:#888;font-style:italic;}',
      '.fzdp_err{color:#b00020;}',
      '.fzdp_lien{color:', ORANGE, ';cursor:pointer;text-decoration:underline;}'
    ].join('');
    var st = document.createElement('style');
    st.id = 'fzdp_styles';
    st.textContent = css;
    document.head.appendChild(st);
  }

  function construirePanneau() {
    injecterStyles();
    panneau = document.createElement('div');
    panneau.id = 'fzdp_panneau';
    panneau.innerHTML = [
      '<div id="fzdp_entete"><span>Date de paiement client</span>',
      '<div id="fzdp_boutons">',
      '<button id="fzdp_rafraichir" title="Rafra\u00eechir : remet \u00e0 z\u00e9ro et relit le BL ouvert">', String.fromCharCode(8635), '</button>',
      '<button id="fzdp_fermer" title="Fermer">', String.fromCharCode(215), '</button></div></div>',
      '<div id="fzdp_corps">',
      '<label class="fzdp_lib" for="fzdp_client">Client <span id="fzdp_bl" class="fzdp_lien" style="float:right"></span></label>',
      '<input type="search" id="fzdp_client" placeholder="Premiers caract\u00e8res du nom" autocomplete="off">',
      '<div id="fzdp_suggestions"></div>',
      '<div id="fzdp_cond"></div>',
      '<label class="fzdp_lib" for="fzdp_date">Date de facture</label>',
      '<input type="date" id="fzdp_date">',
      '<div id="fzdp_resultat"></div>',
      '</div>'
    ].join('');
    document.body.appendChild(panneau);

    panneau.querySelector('#fzdp_fermer').addEventListener('click', fermerPanneau);
    panneau.querySelector('#fzdp_rafraichir').addEventListener('click', reinitialiser);
    panneau.querySelector('#fzdp_client').addEventListener('input', surSaisieClient);
    panneau.querySelector('#fzdp_date').addEventListener('input', afficherResultat);
    panneau.querySelector('#fzdp_date').addEventListener('change', afficherResultat);
    panneau.querySelector('#fzdp_suggestions').addEventListener('click', function (ev) {
      var el = ev.target.closest('.fzdp_sugg');
      if (el) { choisirClient(el.getAttribute('data-id')); }
    });
    panneau.querySelector('#fzdp_bl').addEventListener('click', utiliserClientDuBL);
  }

  function el(id) { return panneau.querySelector('#' + id); }

  function echapper(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // =========================================================================
  // INTERACTIONS
  // =========================================================================
  function surSaisieClient() {
    clientChoisi = null;
    el('fzdp_cond').innerHTML = '';
    el('fzdp_resultat').innerHTML = '';
    var q = el('fzdp_client').value;
    var zone = el('fzdp_suggestions');
    if (!nettoyer(q)) { zone.innerHTML = ''; return; }
    chargerClients().then(function () {
      var res = suggererClients(clients, el('fzdp_client').value, 8);
      zone.innerHTML = res.length ? res.map(function (c) {
        return '<div class="fzdp_sugg" data-id="' + echapper(c.id) + '">' + echapper(c.nom) +
          (c.condition ? ' <small>' + echapper(c.condition) + '</small>' : '') + '</div>';
      }).join('') : '<div class="fzdp_info" style="padding:5px 6px">Aucun client trouv\u00e9</div>';
    }).catch(function (e) { zone.innerHTML = '<div class="fzdp_err" style="padding:5px 6px">' + echapper(e.message) + '</div>'; });
  }

  function choisirClient(id) {
    var c = null;
    for (var i = 0; i < clients.length; i++) { if (clients[i].id === id) { c = clients[i]; break; } }
    if (!c) { return; }
    el('fzdp_suggestions').innerHTML = '';
    el('fzdp_client').value = c.nom;
    if (c.condition === null) {
      // colonne absente de la liste : lecture a la demande dans la fiche
      el('fzdp_cond').innerHTML = '<span class="fzdp_info">Lecture de la condition\u2026</span>';
      lireConditionFiche(c.id).then(function (cond) {
        clientChoisi = { id: c.id, nom: c.nom, condition: cond };
        afficherResultat();
      }).catch(function (e) { el('fzdp_cond').innerHTML = '<span class="fzdp_err">' + echapper(e.message) + '</span>'; });
      return;
    }
    clientChoisi = { id: c.id, nom: c.nom, condition: c.condition };
    afficherResultat();
  }

  function utiliserClientDuBL() {
    var bl = lireClientDuBL();
    if (!bl) { return; }
    el('fzdp_suggestions').innerHTML = '';
    el('fzdp_client').value = bl.nom;
    clientChoisi = bl;
    afficherResultat();
  }

  // Propose le client du BL ouvert (lien) et le prend d'office s'il y en a un.
  function rafraichirLienBL() {
    var bl = lireClientDuBL();
    el('fzdp_bl').textContent = bl ? 'Client du BL : ' + bl.nom.slice(0, 22) : '';
    return bl;
  }

  function afficherResultat() {
    var zone = el('fzdp_resultat'), condZone = el('fzdp_cond');
    if (!clientChoisi) { zone.innerHTML = ''; return; }
    var cond = clientChoisi.condition;
    condZone.innerHTML = 'Condition : <b>' + (cond ? echapper(cond) : 'non renseign\u00e9e') + '</b>';
    if (!cond) { zone.innerHTML = '<div class="fzdp_tot fzdp_info">Aucune condition de r\u00e8glement sur la fiche de ce client.</div>'; return; }
    var regle = parserCondition(cond);
    if (!regle) { zone.innerHTML = '<div class="fzdp_tot fzdp_err">Condition non reconnue par l\u2019outil : calcule \u00e0 la main.</div>'; return; }
    var d = parseDateISO(el('fzdp_date').value);
    if (!d) { zone.innerHTML = '<div class="fzdp_tot fzdp_info">Saisis une date de facture.</div>'; return; }

    var eche = calculerEcheance(regle, d);
    var html = '<div class="fzdp_fort">Facture du ' + formatDateFR(d) + '<br>pay\u00e9e le <span class="fzdp_grand">' + formatDateFR(eche) + '</span></div>';
    var tot = datePourPayerPlusTot(regle, d);
    if (tot) {
      html += '<div class="fzdp_tot">Pour \u00eatre pay\u00e9 plus t\u00f4t : facturer au plus tard le <b>' + formatDateFR(tot.facture) +
        '</b><br>\u2192 pay\u00e9e le <b>' + formatDateFR(tot.paiement) + '</b> (' + tot.jours + ' jour' + (tot.jours > 1 ? 's' : '') + ' plus t\u00f4t)</div>';
    }
    zone.innerHTML = html;
  }

  // =========================================================================
  // OUVERTURE / FERMETURE
  // =========================================================================
  // Remise a zero : client vide, date du jour, puis client du BL ouvert s'il y en a un.
  function reinitialiser() {
    clientChoisi = null;
    el('fzdp_client').value = '';
    el('fzdp_suggestions').innerHTML = '';
    el('fzdp_cond').innerHTML = '';
    el('fzdp_resultat').innerHTML = '';
    el('fzdp_date').value = dateISOAujourdhui();
    var bl = rafraichirLienBL();
    if (bl) { utiliserClientDuBL(); } else { el('fzdp_client').focus(); }
  }

  function ouvrirPanneau() {
    if (!panneau) { construirePanneau(); }
    panneau.style.display = 'block';
    chargerClients();   // prechargement en arriere-plan (mis en cache)
    reinitialiser();
  }

  function fermerPanneau() {
    if (!panneau) { return; }
    panneau.style.display = 'none';
    reinitialiser();    // la prochaine ouverture repart de zero
  }

  // =========================================================================
  // CONNECTEUR HUB
  // =========================================================================
  function connecterHub(outil) {
    var t0 = Date.now();
    var t = setInterval(function () {
      if (window.__foxyz_hub__) {
        clearInterval(t);
        window.__foxyz_hub__.enregistrer(outil);
      } else if (Date.now() - t0 > 10000) {
        clearInterval(t);
        console.warn('[Foxyz-date-paiement] Hub introuvable, outil non enregistre.');
      }
    }, 200);
  }

  waitForReady().then(function () {
    connecterHub({ id: 'date_paiement', label: 'Date de paiement client', icone: 'DP', categorie: 'utilitaire', onOpen: ouvrirPanneau });
    console.log('[Foxyz-date-paiement] v0.3 enregistre dans le hub');
  });

})();
