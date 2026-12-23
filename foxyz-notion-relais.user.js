// ==UserScript==
// @name         Foxyz — Relais Notion (tâches)
// @namespace    mecanickel
// @version      0.1
// @updateURL    https://raw.githubusercontent.com/Bastien-Mecanickel/Template_TapeMonkey/main/foxyz-notion-relais.user.js
// @downloadURL  https://raw.githubusercontent.com/Bastien-Mecanickel/Template_TapeMonkey/main/foxyz-notion-relais.user.js
// @description  Crée dans la base Notion TACHES les tâches demandées par le Suivi OF. Ne touche jamais à Foxyz.
// @author       Bastien BARBIER
// @match        https://mecanickel.gpao-foxyz.fr/ERP/Interfaces/*
// @match        https://temp-mecanickel.gpao-foxyz.fr/ERP/Interfaces/*
// @run-at       document-idle
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @connect      api.notion.com
// ==/UserScript==

/*
 * ============================================================================
 *  POURQUOI UN SCRIPT SÉPARÉ
 *  L'API Notion refuse les appels directs d'une page web (CORS). Seul Tampermonkey peut
 *  l'appeler, avec GM_xmlhttpRequest. Mais ce @grant isole le script de la page : le Suivi OF
 *  n'aurait plus accès au Hub ni aux fonctions Foxyz. Il reste donc en @grant none, et ce petit
 *  relais fait l'appel à sa place (décision Bastien, 2026-12-23).
 *
 *  DIALOGUE AVEC LE SUIVI OF (évènements sur document, contenu en texte JSON)
 *    foxyz-notion-demande : { id, action: 'etat' | 'reglages' | 'creer', tache }
 *    foxyz-notion-reponse : { id, ok, erreur, ... }
 *    tache = { titre, priorite: 'P1' à 'P4', details: [textes], lien }
 *
 *  REQUÊTES (vers api.notion.com uniquement, jamais vers Foxyz)
 *    GET  /v1/users/me            : contrôle du jeton
 *    GET  /v1/data_sources/<id>   : contrôle de l'accès à TACHES
 *    POST /v1/pages               : création d'une tâche dans TACHES
 *
 *  JETON : saisi par l'utilisateur dans la fenêtre du relais, gardé dans le stockage
 *  Tampermonkey de ce navigateur. Il n'est jamais transmis à la page.
 *
 *  CHANGELOG
 *  0.1 - 2026-12-23 - Première version.
 * ============================================================================
 */

(function () {
  'use strict';

  // ===== DEBUT LOGIQUE RELAIS NOTION (pure, testée sous Node)

  var SOURCE_TACHES = '9bba90e3-2177-4c19-aa01-4349aea47134';
  var CATEGORIE = 'Affaires';
  var ETAT_INITIAL = 'Pas commencé';
  // Attention : dans TACHES, le nom de cette propriété finit par une espace.
  var PROP_ETAT = 'État ';
  var PRIORITES = ['P1', 'P2', 'P3', 'P4'];

  /** Notion refuse un texte de plus de 2000 caractères. */
  function texte(t, url) {
    var bloc = { type: 'text', text: { content: String(t).slice(0, 2000) } };
    if (url) { bloc.text.link = { url: url }; }
    return bloc;
  }

  function paragraphe(t, url) {
    return { object: 'block', type: 'paragraph', paragraph: { rich_text: [texte(t, url)] } };
  }

  /** Corps du POST /v1/pages. Pas de date : la planification est faite par un autre outil. */
  function pageNotion(tache) {
    var titre = String((tache && tache.titre) || '').trim();
    if (!titre) { throw new Error('tâche sans titre'); }
    var proprietes = {
      'Titre': { title: [texte(titre)] },
      'Priorité': { select: { name: PRIORITES.indexOf(tache.priorite) !== -1 ? tache.priorite : 'P4' } },
      'Catégorie': { select: { name: CATEGORIE } }
    };
    proprietes[PROP_ETAT] = { status: { name: ETAT_INITIAL } };
    var blocs = (tache.details || []).filter(Boolean).slice(0, 50).map(function (d) { return paragraphe(d); });
    if (/^https:\/\//.test(tache.lien || '')) { blocs.push(paragraphe('Ouvrir l\'OF dans Foxyz', tache.lien)); }
    return {
      parent: { type: 'data_source_id', data_source_id: SOURCE_TACHES },
      properties: proprietes,
      children: blocs
    };
  }

  /** Message clair pour une réponse Notion en erreur. */
  function messageErreur(statut, corps) {
    var detail = (corps && corps.message) || '';
    if (statut === 401) { return 'jeton Notion refusé : le saisir à nouveau'; }
    if (statut === 403) { return 'jeton Notion sans le droit nécessaire (voir les capacités de l\'intégration)'; }
    if (statut === 404) { return 'accès à TACHES refusé : dans Notion, ouvrir TACHES › ••• › Connexions et ajouter l\'intégration'; }
    if (statut === 429) { return 'Notion est saturé, réessayer dans une minute'; }
    return 'Notion a répondu ' + statut + (detail ? ' : ' + detail : '');
  }

  // ===== FIN LOGIQUE RELAIS NOTION

  if (typeof window === 'undefined' || typeof document === 'undefined') { return; }

  var VERSION = '0.1';
  var API = 'https://api.notion.com/v1';
  var VERSION_API = '2025-09-03';
  var CLE_JETON = 'jeton_notion';
  var COULEUR = '#CB4315';

  /** SEULE fonction réseau du relais. */
  function appelNotion(methode, chemin, corps, jeton) {
    return new Promise(function (resolve, reject) {
      GM_xmlhttpRequest({
        method: methode,
        url: API + chemin,
        headers: {
          'Authorization': 'Bearer ' + jeton,
          'Notion-Version': VERSION_API,
          'Content-Type': 'application/json'
        },
        data: corps ? JSON.stringify(corps) : undefined,
        anonymous: true,
        timeout: 20000,
        onload: function (r) {
          var rep = null;
          try { rep = JSON.parse(r.responseText); } catch (e) { rep = null; }
          if (r.status >= 200 && r.status < 300) { resolve(rep || {}); return; }
          var err = new Error(messageErreur(r.status, rep));
          err.statut = r.status;
          reject(err);
        },
        onerror: function () { reject(new Error('Notion injoignable (réseau, ou accès à api.notion.com refusé dans Tampermonkey)')); },
        // La tâche a pu être créée quand même : le dire évite un doublon.
        ontimeout: function () { reject(new Error('Notion n\'a pas répondu à temps : vérifier dans TACHES avant de recommencer')); }
      });
    });
  }

  /** Contrôle du jeton puis de l'accès à TACHES. Renvoie un avertissement, ou ''. */
  async function controlerJeton(jeton) {
    await appelNotion('GET', '/users/me', null, jeton);
    try {
      await appelNotion('GET', '/data_sources/' + SOURCE_TACHES, null, jeton);
    } catch (e) {
      // Intégration limitée à l'insertion : la lecture est refusée, la création peut marcher.
      if (e.statut === 403) { return 'Jeton valide. Accès à TACHES non vérifiable : l\'intégration n\'a pas le droit de lecture.'; }
      throw e;
    }
    return '';
  }

  // ---------------------------------------------------------------- fenêtre du jeton

  var hote = null;

  function fermerReglages() { if (hote) { hote.remove(); hote = null; } }

  /** Fenêtre dans un shadow DOM fermé : les scripts de la page n'y ont pas accès. */
  function ouvrirReglages() {
    fermerReglages();
    hote = document.createElement('div');
    hote.style.cssText = 'position:fixed;top:80px;left:50%;transform:translateX(-50%);z-index:1000001;';
    var racine = hote.attachShadow({ mode: 'closed' });
    racine.innerHTML =
      '<div style="width:460px;background:#fff;border:2px solid ' + COULEUR + ';border-radius:8px;box-shadow:0 4px 18px rgba(0,0,0,.35);padding:14px;font:14px sans-serif;color:#222;">' +
        '<b style="color:' + COULEUR + ';">Relais Notion — base TACHES</b>' +
        '<span id="fermer" title="Fermer" style="float:right;cursor:pointer;color:#888;font-weight:bold;">✕</span>' +
        '<div id="etat" style="margin:10px 0;"></div>' +
        '<input id="jeton" type="password" autocomplete="off" placeholder="Jeton de l\'intégration Notion" style="width:100%;box-sizing:border-box;padding:6px;font-size:14px;">' +
        '<div style="margin-top:10px;"><button id="valider">Valider le jeton</button> <button id="oublier">Oublier le jeton</button></div>' +
        '<div id="msg" style="margin-top:10px;"></div>' +
        '<div style="margin-top:10px;color:#777;font-size:12px;">Jeton : notion.so/my-integrations › ton intégration. Il reste dans Tampermonkey, sur ce navigateur.</div>' +
      '</div>';
    var q = function (id) { return racine.getElementById(id); };
    function dire(t, couleur) { q('msg').textContent = t; q('msg').style.color = couleur; }
    function etat() {
      var present = !!GM_getValue(CLE_JETON, '');
      q('etat').textContent = present ? 'Un jeton est enregistré sur ce navigateur.' : 'Aucun jeton enregistré.';
      q('oublier').style.display = present ? '' : 'none';
    }
    // La frappe ne doit pas remonter à Foxyz (raccourcis clavier, scripts de la page).
    ['keydown', 'keyup', 'keypress', 'input'].forEach(function (n) {
      q('jeton').addEventListener(n, function (ev) { ev.stopPropagation(); });
    });
    q('fermer').addEventListener('click', fermerReglages);
    q('oublier').addEventListener('click', function () { GM_deleteValue(CLE_JETON); etat(); dire('Jeton oublié.', '#555'); prevenir(); });
    q('valider').addEventListener('click', async function () {
      var v = q('jeton').value.trim();
      if (!v) { dire('Colle d\'abord le jeton.', '#B71C1C'); return; }
      dire('Contrôle auprès de Notion…', '#555');
      try {
        var avert = await controlerJeton(v);
        GM_setValue(CLE_JETON, v);
        q('jeton').value = '';
        etat();
        dire(avert || 'Jeton valide, accès à TACHES vérifié.', avert ? '#EF6C00' : '#2E7D32');
        prevenir();
      } catch (e) { dire('Jeton non enregistré : ' + e.message, '#B71C1C'); }
    });
    etat();
    document.body.appendChild(hote);
  }

  // ---------------------------------------------------------------- dialogue avec la page

  function repondre(rep) {
    document.dispatchEvent(new CustomEvent('foxyz-notion-reponse', { detail: JSON.stringify(rep) }));
  }

  /** Signale au Suivi OF que l'état du jeton a changé (jamais le jeton lui-même). */
  function prevenir() { repondre({ id: 'etat', ok: true, version: VERSION, jeton: !!GM_getValue(CLE_JETON, '') }); }

  document.addEventListener('foxyz-notion-demande', async function (ev) {
    var d = null;
    try { d = JSON.parse(ev.detail); } catch (e) { return; }
    if (!d || !d.id) { return; }
    try {
      var jeton = GM_getValue(CLE_JETON, '');
      if (d.action === 'etat') { repondre({ id: d.id, ok: true, version: VERSION, jeton: !!jeton }); return; }
      if (d.action === 'reglages') { ouvrirReglages(); repondre({ id: d.id, ok: true }); return; }
      if (d.action === 'creer') {
        if (!jeton) { throw new Error('aucun jeton Notion enregistré'); }
        await appelNotion('POST', '/pages', pageNotion(d.tache), jeton);
        repondre({ id: d.id, ok: true });
        return;
      }
      throw new Error('action inconnue');
    } catch (e) {
      repondre({ id: d.id, ok: false, erreur: e.message, arret: e.statut === 401 || e.statut === 403 || e.statut === 404 });
    }
  });

  console.log('[Foxyz-notion-relais] pret v' + VERSION);
})();
