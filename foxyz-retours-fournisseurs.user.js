// ==UserScript==
// @name         Foxyz — Retours fournisseurs
// @namespace    mecanickel
// @version      0.1
// @updateURL    https://raw.githubusercontent.com/Bastien-Mecanickel/Template_TapeMonkey/main/foxyz-retours-fournisseurs.user.js
// @downloadURL  https://raw.githubusercontent.com/Bastien-Mecanickel/Template_TapeMonkey/main/foxyz-retours-fournisseurs.user.js
// @description  Tri des mails de retour de consultation et d'AR de commande fournisseur : type, n° de pièce, contrôle du fournisseur, pièces jointes, rapport. v0.1 : LECTURE SEULE.
// @author       Bastien BARBIER
// @match        https://mecanickel.gpao-foxyz.fr/ERP/Interfaces/*
// @match        https://temp-mecanickel.gpao-foxyz.fr/ERP/Interfaces/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

/*
 * ============================================================================
 *  v0.1 = LECTURE SEULE — ce script n'écrit RIEN dans Foxyz.
 *  Uniquement des GET (fonction lireGET, seule fonction réseau du script) :
 *    - ../Formulaires/mail_traitement.php?etat_mail_recherche=…
 *        la boîte « Traitement des mails » de Foxyz (liste des mails) ;
 *    - ../Formulaires/lecture_mail.php?preview=true&id_mail=N
 *        détail d'un mail (expéditeur, entreprise, pièces jointes), lu
 *        seulement pour les mails classés « fournisseur » ;
 *    - ../Tableaux/_tableau_general.php?id_tableau_foxyz=14 et =15
 *        consultations et commandes fournisseur (n° -> entreprise).
 *  Le HTML reçu est lu avec DOMParser (aucun script exécuté, rien injecté).
 *  Jamais appelés : etat_mail.php (pastille « traité », écriture en 1 clic),
 *  enregistrer_mail.php, synchroniser_messages(), aucun bouton, aucun POST.
 *  Point non vérifié : la lecture du détail d'un mail jamais ouvert peut
 *  ajouter « Vu par <vous> » dans Foxyz (trace de lecture, pas un statut).
 *
 *  Documentation : dossier « Outil Traitement mail fournisseurs »
 *  (CLAUDE.md, MISSION.md, RAPPORT.md). Tests : tests/logique.test.js
 *  dans ce même dossier outil.
 * ============================================================================
 *
 *  CHANGELOG
 *  0.1 - 2026-12-02 - Lot 1 : panneau du Hub, liste des mails (non traités ou
 *        traités), classement par objet (CF n° / Consultation n° / fournisseur
 *        sans n° / autre), contrôle « l'expéditeur est-il le fournisseur de la
 *        pièce ? », pièces jointes PDF, pistes pour les mails sans n° (pièces
 *        récentes du même fournisseur), liens vers le mail et la fiche, rapport
 *        texte copiable, bandeau d'environnement TEMP / PROD.
 */

(function () {
  'use strict';

  // ===== DEBUT LOGIQUE RETOURS FOURNISSEURS
  // Fonctions pures (aucun accès au DOM de la page ni au réseau) : testées sous
  // Node par tests/logique.test.js (dossier outil), qui extrait ce bloc.

  var NL = String.fromCharCode(10);

  /** Espaces multiples / insécables -> un espace, bords retirés. */
  function propre(s) {
    return String(s === undefined || s === null ? '' : s).replace(/[\s ]+/g, ' ').trim();
  }

  // Gabarits des objets des mails envoyés par Foxyz (relevés le 02/12/2026) :
  //   « Cmde Fournisseur 479 - Bastien », « Consultation n° 436 - … ».
  // Les réponses les reprennent derrière RE: / Re: / FW: / TR: …
  var RE_CF = /Cmde\s+Fournisseur\s+(\d+)/i;
  var RE_CONS = /Consultation\s+n\s*°\s*(\d+)/i;
  // Objets libres qui ressemblent à un retour fournisseur (sans notre n°).
  var RE_LIBRE = /\bARC?\b|accus[ée]\s+(de\s+)?r[ée]ception|confirmation\s+de\s+(la\s+)?commande|offre\s+de\s+prix|demande\s+de\s+prix|cotation|d[ée]lai|\bcde\b|\bcommande\b/i;
  // Objets clairement hors sujet : réponses aux devis clients MECANICKEL, bons de
  // livraison clients (« CDE n°… - BL n°… »), relances de facture, réponses automatiques.
  var RE_EXCLU = /Devis\s+MECANICKEL|\bBL\s+n\s*°|relance\s+\S\s+Facture|R[ée]ponse\s+automatique/i;

  /**
   * Classe un objet de mail.
   * -> { type: 'CF' | 'CONS' | 'LIBRE' | 'AUTRE', numero: '479' | '' }
   */
  function classerObjet(objet) {
    var s = propre(objet);
    var m = s.match(RE_CF);
    if (m) { return { type: 'CF', numero: m[1] }; }
    m = s.match(RE_CONS);
    if (m) { return { type: 'CONS', numero: m[1] }; }
    if (!RE_EXCLU.test(s) && RE_LIBRE.test(s)) { return { type: 'LIBRE', numero: '' }; }
    return { type: 'AUTRE', numero: '' };
  }

  /**
   * Liste des mails (mail_traitement.php). Structure relevée le 02/12/2026 :
   *   #liste_mail div.ligne_crm_100[id="id_mail_N"]
   *     .petit_rond#petit_bouton_N  -> nom de l'expéditeur (classe fond_bleu / fond_rouge / fond_vert)
   *     i.a_droite                  -> date « jj/mm/aa hh:mm »
   *     .en_gras                    -> objet
   *     section div                 -> début du corps
   */
  function parserListeMails(doc) {
    var lignes = doc.querySelectorAll('#liste_mail [id^="id_mail_"]');
    if (!lignes.length) {
      if (doc.querySelector('#liste_mail') || doc.querySelector('#etat_mail_recherche')) { return []; }
      throw new Error('Liste des mails illisible : Foxyz a peut-être changé la page « Traitement des mails ».');
    }
    var mails = [];
    Array.prototype.forEach.call(lignes, function (l) {
      var id = l.id.replace('id_mail_', '');
      if (!/^\d+$/.test(id)) { return; }
      var rond = l.querySelector('.petit_rond');
      var date = l.querySelector('i.a_droite');
      var objet = l.querySelector('.en_gras');
      var extrait = l.querySelector('section div');
      var classes = rond ? String(rond.className) : '';
      mails.push({
        id: id,
        expediteur: propre(rond ? rond.textContent : ''),
        date: propre(date ? date.textContent : ''),
        objet: propre(objet ? objet.textContent : ''),
        extrait: propre(extrait ? extrait.textContent : '').slice(0, 200),
        traite: /fond_vert/.test(classes),
        inconnu: /fond_rouge/.test(classes)
      });
    });
    return mails;
  }

  /** « 02/12/26 14:01 » -> nombre triable 2612021401 (0 si illisible). */
  function cleDateMail(texte) {
    var m = String(texte || '').match(/(\d{2})\/(\d{2})\/(\d{2,4})(?:\s+(\d{2}):(\d{2}))?/);
    if (!m) { return 0; }
    var a = m[3].length === 4 ? m[3].slice(2) : m[3];
    return +(a + m[2] + m[1] + (m[4] || '00') + (m[5] || '00'));
  }

  var EXT_DOCUMENT = /\.(pdf|xlsx?|docx?|csv|txt|zip)$/i;
  var IMAGE_SIGNATURE = /^image\d+\.(png|jpe?g|gif)$/i;

  /**
   * Détail d'un mail (lecture_mail.php?preview=true). Structure relevée le 02/12/2026 :
   *   expéditeur : .question_formulaire contenant « expedi » > span[title=adresse] (texte = nom) ;
   *   entreprise : paramètre « affectation_N=ENT. <id> » des boutons d'action ;
   *   pièces jointes : .div_pj[data-id-piece-jointe] > a[href*="/Archives/Mails/"] ;
   *   affectations existantes : .affectation_ligne.
   */
  function parserDetailMail(doc, html) {
    var bloc = Array.prototype.find.call(doc.querySelectorAll('.question_formulaire'), function (e) {
      return /exp[ée]di[ée] par/i.test(e.textContent);
    });
    if (!bloc && !/id=["']?id_mail/.test(String(html || ''))) {
      throw new Error('Détail de mail illisible : Foxyz a peut-être changé la page de lecture des mails.');
    }
    var span = bloc ? bloc.querySelector('span[title]') : null;
    var email = span ? propre(span.getAttribute('title')).toLowerCase() : '';
    var mEnt = String(html || '').match(/affectation_\d+=ENT\.\s*(\d+)/);
    var pj = [];
    Array.prototype.forEach.call(doc.querySelectorAll('.div_pj a[href*="/Archives/Mails/"]'), function (a) {
      var url = a.getAttribute('href');
      var nom = decodeURIComponent(url.split('/').pop());
      if (pj.some(function (p) { return p.url === url; })) { return; }
      pj.push({ nom: nom, url: url, pdf: /\.pdf$/i.test(nom), document: EXT_DOCUMENT.test(nom), signature: IMAGE_SIGNATURE.test(nom) });
    });
    return {
      email: email,
      nom: propre(span ? span.textContent : ''),
      entreprise: mEnt ? mEnt[1] : '',
      pj: pj,
      affectations: doc.querySelectorAll('.affectation_ligne').length
    };
  }

  /** Domaine d'une adresse (minuscules) ou ''. */
  function domaine(email) {
    var m = String(email || '').toLowerCase().match(/@([a-z0-9.-]+)$/);
    return m ? m[1] : '';
  }

  /** Mail envoyé par quelqu'un de MECANICKEL (copie, transfert interne…). */
  function estInterne(email) {
    return /(^|\.)mecanickel\.(com|fr|onmicrosoft\.com)$/.test(domaine(email));
  }

  /**
   * Tableaux consultation (14) et commande fournisseur (15) -> { n°: { entreprise, nomEntreprise } }.
   * La colonne du n° est repérée par son libellé (attribut title des cellules), l'entreprise
   * par son lien « entreprise.php?id_entreprise=N ». Une ligne par article : plusieurs lignes
   * par pièce, on garde la première.
   */
  function indexerPieces(doc, titreColonneNumero, nomTableau) {
    var table = doc.querySelector('.tableau_data table') || doc.querySelector('table');
    if (!table) { throw new Error('Tableau « ' + nomTableau + ' » introuvable dans la réponse de Foxyz.'); }
    var index = {}, vues = 0;
    Array.prototype.forEach.call(table.querySelectorAll('tbody tr'), function (tr) {
      var celNum = tr.querySelector('td[title="' + titreColonneNumero + '"]');
      if (!celNum) { return; }
      vues++;
      var num = propre(celNum.textContent);
      if (!/^\d+$/.test(num) || index[num]) { return; }
      var celEnt = Array.prototype.find.call(tr.cells, function (td) {
        return /entreprise\.php\?id_entreprise=\d+/.test(td.getAttribute('onclick') || '');
      });
      index[num] = {
        entreprise: celEnt ? celEnt.getAttribute('onclick').match(/id_entreprise=(\d+)/)[1] : '',
        nomEntreprise: celEnt ? propre(celEnt.textContent) : ''
      };
    });
    if (!vues && table.querySelectorAll('tbody tr').length) {
      throw new Error('Colonne « ' + titreColonneNumero + ' » absente de votre vue du tableau « ' + nomTableau +
        ' ». L\'afficher dans Foxyz (Personnaliser > colonnes). C\'est un réglage d\'affichage, pas une panne de l\'outil.');
    }
    return index;
  }

  /** Pièces d'une entreprise, n° décroissants (les plus récentes d'abord). */
  function piecesDeLEntreprise(index, idEntreprise, max) {
    if (!idEntreprise) { return []; }
    return Object.keys(index).filter(function (n) { return index[n].entreprise === idEntreprise; })
      .sort(function (a, b) { return +b - +a; }).slice(0, max || 3);
  }

  /**
   * Analyse d'un mail classé « fournisseur ».
   * pieces = { CF: index15, CONS: index14 }, detail = parserDetailMail(...) ou null.
   * -> { verdict, alertes: [texte], pistes: [{type, numero}] }
   *   verdict : 'ok' | 'a_verifier' | 'sans_numero' | 'ecarte'
   *   'ecarte' = mail envoyé depuis MECANICKEL (nos propres réponses, copies, transferts).
   *   Un tiers sans aucune pièce fournisseur n'est PAS écarté (vu en test PROD le
   *   02/12/2026 : des AR et offres de prix réels tombaient dans ce cas) ; il reste
   *   « sans n° » avec une remarque.
   */
  function analyserMail(mail, classe, detail, pieces) {
    var alertes = [], pistes = [];
    var d = detail || { email: '', entreprise: '', pj: [], affectations: 0 };
    if (estInterne(d.email)) {
      return { verdict: 'ecarte', alertes: ['Envoyé depuis MECANICKEL (copie ou transfert interne)'], pistes: [] };
    }
    var pdf = d.pj.filter(function (p) { return p.pdf; }).length;
    if (classe.type === 'CF' || classe.type === 'CONS') {
      var p = (pieces[classe.type] || {})[classe.numero];
      var lib = classe.type === 'CF' ? 'Commande fournisseur' : 'Consultation';
      if (!p) {
        alertes.push(lib + ' n° ' + classe.numero + ' introuvable dans Foxyz');
      } else if (!d.entreprise) {
        alertes.push('Expéditeur inconnu de Foxyz : fournisseur non contrôlé');
      } else if (p.entreprise && p.entreprise !== d.entreprise) {
        alertes.push('Expéditeur ≠ fournisseur de la pièce (' + (p.nomEntreprise || 'ENT. ' + p.entreprise) + ')');
      }
      if (classe.type === 'CF' && !pdf) { alertes.push('Aucun PDF joint : AR dans le corps du mail ?'); }
      if (d.affectations) { alertes.push('Déjà rattaché à ' + d.affectations + ' élément(s) dans Foxyz'); }
      return { verdict: alertes.length ? 'a_verifier' : 'ok', alertes: alertes, pistes: [] };
    }
    // Objet libre : pistes = pièces récentes du même fournisseur.
    piecesDeLEntreprise(pieces.CF || {}, d.entreprise, 3).forEach(function (n) { pistes.push({ type: 'CF', numero: n }); });
    piecesDeLEntreprise(pieces.CONS || {}, d.entreprise, 3).forEach(function (n) { pistes.push({ type: 'CONS', numero: n }); });
    if (!d.entreprise) { alertes.push('Expéditeur inconnu de Foxyz : aucune piste'); }
    else if (!pistes.length) { alertes.push('Aucune consultation ni commande fournisseur connue pour ce tiers (client ?)'); }
    if (pdf) { alertes.push(pdf + ' PDF joint(s)'); }
    return { verdict: 'sans_numero', alertes: alertes, pistes: pistes };
  }

  /** Chemins des fiches Foxyz. */
  function cheminPiece(type, numero) {
    return type === 'CF'
      ? '../Formulaires/commande_fournisseur_reponse.php?id_cf=' + numero
      : '../Formulaires/consultation_reponse.php?id_consultation=' + numero;
  }
  function cheminMail(id) { return '../Formulaires/lecture_mail.php?id_mail=' + id; }

  /** Seuls chemins autorisés à l'ouverture par lien (nouvel onglet). */
  function cheminFicheValide(chemin) {
    return /^\.\.\/Formulaires\/(lecture_mail|commande_fournisseur_reponse|consultation_reponse)\.php\?(id_mail|id_cf|id_consultation)=\d+$/.test(String(chemin || ''));
  }

  /** URL de pièce jointe autorisée (fichier archivé de Foxyz, même site). */
  function urlPieceJointeValide(url) {
    return /^https:\/\/[a-z0-9-]+\.gpao-foxyz\.fr\/[A-Z0-9_]+\/Archives\/Mails\/Mail_\d+\/[^/]+$/i.test(String(url || ''));
  }

  var LIBELLES_VERDICT = {
    ok: 'Prêt', a_verifier: 'À vérifier', sans_numero: 'Sans n°', ecarte: 'Écarté'
  };

  /** Rapport texte (copiable) des mails analysés. */
  function rapportTexte(lignes, horodatage) {
    var compte = { ok: 0, a_verifier: 0, sans_numero: 0, ecarte: 0 };
    lignes.forEach(function (l) { compte[l.analyse.verdict]++; });
    var out = ['Retours fournisseurs — ' + horodatage,
      lignes.length + ' mail(s) : ' + compte.ok + ' prêt(s), ' + compte.a_verifier + ' à vérifier, ' +
      compte.sans_numero + ' sans n°, ' + compte.ecarte + ' écarté(s)', ''];
    ['a_verifier', 'sans_numero', 'ok', 'ecarte'].forEach(function (v) {
      var groupe = lignes.filter(function (l) { return l.analyse.verdict === v; });
      if (!groupe.length) { return; }
      out.push('== ' + LIBELLES_VERDICT[v] + ' (' + groupe.length + ')');
      groupe.forEach(function (l) {
        var cible = l.classe.numero ? (l.classe.type === 'CF' ? 'CF ' : 'CONS ') + l.classe.numero : '—';
        out.push('- ' + l.mail.date + ' | ' + cible + ' | ' + l.mail.expediteur + ' | ' + l.mail.objet);
        l.analyse.alertes.forEach(function (a) { out.push('    ! ' + a); });
        if (l.analyse.pistes.length) {
          out.push('    pistes : ' + l.analyse.pistes.map(function (p) { return p.type + ' ' + p.numero; }).join(', '));
        }
      });
      out.push('');
    });
    return out.join(NL);
  }

  /** Environnement d'après le nom d'hôte. */
  function environnement(hote) {
    return /^temp-/.test(String(hote || '')) ? 'TEMP' : 'PROD';
  }

  // ===== FIN LOGIQUE RETOURS FOURNISSEURS

  // =========================================================================
  //  RÉSEAU — LECTURE SEULE (GET)
  // =========================================================================

  var URL_T14 = '/Tableaux/_tableau_general.php?id_tableau_foxyz=14&input_s0=&etat_group_foxyz=&etat_somme_foxyz=&etat_champs_foxyz=';
  var URL_T15 = '/Tableaux/_tableau_general.php?id_tableau_foxyz=15&input_s0=&etat_group_foxyz=&etat_somme_foxyz=&etat_champs_foxyz=';
  var PARALLELE = 4; // détails de mails lus en parallèle (ménage le serveur)

  function base() {
    return location.origin + location.pathname.replace(/\/Interfaces\/.*$/, '');
  }

  function urlListe(etatMails, mois) {
    return '/Formulaires/mail_traitement.php?etat_mail_recherche=' + encodeURIComponent(etatMails) +
      '&nombre_mois_recherche=' + encodeURIComponent(mois) + '&mot_key_recherche=';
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
        if (html.length < 2000 && /Il faut (&ecirc;|ê)tre connect|password_log/.test(html)) {
          throw new Error('Session Foxyz expirée : reconnectez-vous puis cliquez sur Actualiser.');
        }
        return html;
      });
  }

  function lireDoc(html) {
    return new DOMParser().parseFromString(html, 'text/html');
  }

  /** Exécute f sur chaque élément, au plus n à la fois. */
  async function enParallele(elements, n, f) {
    var i = 0;
    async function ouvrier() {
      while (i < elements.length) {
        var k = i++;
        await f(elements[k], k);
      }
    }
    var ouvriers = [];
    for (var j = 0; j < Math.min(n, elements.length); j++) { ouvriers.push(ouvrier()); }
    await Promise.all(ouvriers);
  }

  /** Charge la liste, les pièces et le détail des mails fournisseur. */
  async function charger(etatMails, mois, progression) {
    var t0 = Date.now();
    progression('Lecture de la liste des mails et des pièces…');
    var rep = await Promise.all([lireGET(urlListe(etatMails, mois)), lireGET(URL_T14), lireGET(URL_T15)]);
    var mails = parserListeMails(lireDoc(rep[0]));
    var pieces = {
      CONS: indexerPieces(lireDoc(rep[1]), 'N° Consultation', 'Consultation'),
      CF: indexerPieces(lireDoc(rep[2]), 'N° Commande fournisseur', 'Commande fournisseur')
    };
    var fournisseurs = [], autres = 0;
    mails.forEach(function (m) {
      var c = classerObjet(m.objet);
      if (c.type === 'AUTRE') { autres++; return; }
      fournisseurs.push({ mail: m, classe: c, detail: null, erreur: '' });
    });
    var faits = 0;
    await enParallele(fournisseurs, PARALLELE, async function (l) {
      try {
        var html = await lireGET('/Formulaires/lecture_mail.php?preview=true&id_mail=' + l.mail.id);
        l.detail = parserDetailMail(lireDoc(html), html);
      } catch (e) {
        l.erreur = e.message;
        if (/Session Foxyz expir/.test(e.message)) { throw e; }
      }
      faits++;
      progression('Lecture du détail des mails fournisseur : ' + faits + ' / ' + fournisseurs.length);
    });
    fournisseurs.forEach(function (l) {
      l.analyse = analyserMail(l.mail, l.classe, l.detail, pieces);
      if (l.erreur) { l.analyse.verdict = 'a_verifier'; l.analyse.alertes.unshift('Détail illisible : ' + l.erreur); }
    });
    fournisseurs.sort(function (a, b) { return cleDateMail(b.mail.date) - cleDateMail(a.mail.date); });
    return {
      lignes: fournisseurs, totalMails: mails.length, autres: autres,
      nbPieces: Object.keys(pieces.CF).length + Object.keys(pieces.CONS).length,
      duree: Date.now() - t0
    };
  }

  // =========================================================================
  //  LIENS (nouvel onglet, comme un clic de l'utilisateur)
  // =========================================================================

  // Hash propre à cet outil (différent de ceux des autres scripts).
  var HASH_FICHE = '#foxyz_retours_fiche=';

  function urlInterfaces() {
    return location.origin + location.pathname.replace(/\/Interfaces\/.*$/, '/Interfaces/');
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
      console.warn('[Foxyz-retours] fiche refusée :', chemin);
    }
  }

  // =========================================================================
  //  INTERFACE
  // =========================================================================

  var COULEUR = '#CB4315';
  var ENV = environnement(location.hostname);
  var COULEURS_VERDICT = {
    ok: ['#E8F5E9', '#1B5E20'], a_verifier: ['#FFF3E0', '#E65100'],
    sans_numero: ['#E3F2FD', '#0D47A1'], ecarte: ['#EEEEEE', '#616161']
  };

  var etat = { donnees: null, etatMails: 'Non traité', mois: '2', filtre: 'tous', ecartes: false, recherche: '', horodatage: null };
  var refs = null;

  var CSS = [
    '#foxyz_retours td{padding:5px 8px;border-bottom:1px solid #ddd;vertical-align:top;}',
    '#foxyz_retours th{position:sticky;top:0;z-index:1;background:#f4f4f4;text-align:left;padding:7px 8px;border-bottom:1px solid #bbb;white-space:nowrap;}',
    // width/min-width : Foxyz impose une largeur à tous les <button>.
    '#foxyz_retours button{width:auto !important;min-width:0 !important;margin:0;}',
    '#foxyz_retours a.rf-lien{color:' + COULEUR + ';text-decoration:none;font-weight:bold;cursor:pointer;}',
    '#foxyz_retours a.rf-lien:hover{text-decoration:underline;}',
    '#foxyz_retours .rf-gris{color:#888;font-size:11px;}',
    '#foxyz_retours .rf-badge{display:inline-block;font-size:11px;border-radius:8px;padding:1px 7px;white-space:nowrap;}',
    '#foxyz_retours .rf-alerte{color:#B71C1C;font-size:12px;}',
    '#foxyz_retours .rf-info{color:#6D4C00;font-size:12px;}',
    '#foxyz_retours select,#foxyz_retours input[type=search]{font-size:13px;padding:3px 5px;width:auto !important;}'
  ].join(NL);

  function style(el, css) { el.style.cssText = css; return el; }

  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function creerPanneau() {
    var fond = style(document.createElement('div'), 'position:fixed;inset:0;z-index:999990;background:rgba(0,0,0,.35);font-family:sans-serif;');
    fond.id = 'foxyz_retours';
    var css = document.createElement('style');
    css.textContent = CSS;
    fond.appendChild(css);
    var boite = style(document.createElement('div'), 'position:absolute;inset:16px;background:#fff;border-radius:8px;box-shadow:0 4px 24px rgba(0,0,0,.4);display:flex;flex-direction:column;overflow:hidden;font-size:13px;color:#222;');
    fond.appendChild(boite);

    var couleurEnv = ENV === 'PROD' ? '#B71C1C' : '#2E7D32';
    var entete = style(document.createElement('div'), 'display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:10px 14px;border-bottom:2px solid ' + COULEUR + ';');
    entete.innerHTML =
      '<b style="color:' + COULEUR + ';font-size:16px;">Retours fournisseurs</b>' +
      '<span title="Environnement Foxyz de cet onglet" style="background:' + couleurEnv + ';color:#fff;font-weight:bold;border-radius:4px;padding:2px 10px;letter-spacing:1px;">' + ENV + '</span>' +
      '<span class="rf-gris">v0.1 — lecture seule</span>' +
      '<label>Mails <select data-r="etat"><option value="Non traité">Non traités</option><option value="Traite">Traités</option></select></label>' +
      '<label>Période <select data-r="mois"><option value="1">1 mois</option><option value="2">2 mois</option><option value="3">3 mois</option></select></label>' +
      '<label>Afficher <select data-r="filtre">' +
        '<option value="tous">Tous</option>' +
        '<option value="a_verifier">À vérifier</option>' +
        '<option value="sans_numero">Sans n°</option>' +
        '<option value="ok">Prêts</option>' +
      '</select></label>' +
      '<label title="Mails envoyés depuis MECANICKEL : nos propres réponses, copies et transferts internes"><input type="checkbox" data-r="ecartes"> Afficher les mails internes</label>' +
      '<input type="search" data-r="recherche" placeholder="Rechercher (objet, expéditeur, n°…)" style="width:220px;">' +
      '<span style="flex:1"></span>' +
      '<button data-r="copier" style="font-size:12px;padding:5px 12px;background:#fff;color:' + COULEUR + ';border:1px solid ' + COULEUR + ';border-radius:4px;cursor:pointer;">Copier le rapport</button>' +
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
      fond: fond, corps: corps, bandeau: bandeau, info: info, etat: q('etat'), mois: q('mois'),
      filtre: q('filtre'), ecartes: q('ecartes'), recherche: q('recherche'),
      compteurs: q('compteurs'), horodatage: q('horodatage'), copier: q('copier')
    };
    r.etat.value = etat.etatMails;
    r.mois.value = etat.mois;
    r.filtre.value = etat.filtre;
    r.ecartes.checked = etat.ecartes;
    r.etat.onchange = function () { etat.etatMails = r.etat.value; lancerChargement(); };
    r.mois.onchange = function () { etat.mois = r.mois.value; lancerChargement(); };
    r.filtre.onchange = function () { etat.filtre = r.filtre.value; rendre(); };
    r.ecartes.onchange = function () { etat.ecartes = r.ecartes.checked; rendre(); };
    r.recherche.oninput = function () { etat.recherche = r.recherche.value; rendre(); };
    q('actualiser').onclick = function () { lancerChargement(); };
    r.copier.onclick = copierRapport;
    q('fermer').onclick = fermerPanneau;
    // Liens : nouvel onglet (le panneau masque la page Foxyz).
    corps.addEventListener('click', function (ev) {
      var a = ev.target.closest('a[data-fiche], a[data-pj]');
      if (!a) { return; }
      ev.preventDefault();
      if (a.hasAttribute('data-fiche')) {
        var chemin = a.getAttribute('data-fiche');
        if (cheminFicheValide(chemin)) { window.open(urlInterfaces() + HASH_FICHE + encodeURIComponent(chemin), '_blank'); }
      } else {
        var url = a.getAttribute('data-pj');
        if (urlPieceJointeValide(url)) { window.open(url, '_blank'); }
      }
    });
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

  function horodatageTexte(d) {
    function z(n) { return (n < 10 ? '0' : '') + n; }
    return z(d.getDate()) + '/' + z(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + z(d.getHours()) + ':' + z(d.getMinutes());
  }

  var chargementEnCours = 0;

  async function lancerChargement() {
    if (!refs) { return; }
    var jeton = ++chargementEnCours;
    refs.bandeau.style.display = 'none';
    refs.info.style.display = 'none';
    refs.compteurs.textContent = '';
    refs.corps.innerHTML = '<div data-r="prog" style="padding:40px;text-align:center;color:#555;font-size:14px;">Chargement…</div>';
    function progression(txt) {
      if (!refs || jeton !== chargementEnCours) { return; }
      var p = refs.corps.querySelector('[data-r="prog"]');
      if (p) { p.textContent = txt; }
    }
    try {
      var d = await charger(etat.etatMails, etat.mois, progression);
      if (!refs || jeton !== chargementEnCours) { return; }
      etat.donnees = d;
      etat.horodatage = new Date();
      refs.horodatage.textContent = 'Chargé le ' + horodatageTexte(etat.horodatage) + ' — ' + d.totalMails + ' mail(s) « ' +
        (etat.etatMails === 'Traite' ? 'traités' : 'non traités') + ' » lus, ' + d.lignes.length + ' classés fournisseur, ' +
        d.autres + ' autres ignorés ; ' + d.nbPieces + ' consultations et commandes fournisseur connues (' + (d.duree / 1000).toFixed(1) + ' s)';
      rendre();
    } catch (e) {
      if (!refs || jeton !== chargementEnCours) { return; }
      etat.donnees = null;
      refs.corps.innerHTML = '';
      refs.bandeau.textContent = 'Échec du chargement : aucun résultat affiché.' + NL + e.message;
      refs.bandeau.style.display = 'block';
      console.error('[Foxyz-retours]', e);
    }
  }

  function lignesVisibles() {
    var q = propre(etat.recherche).toLowerCase();
    return etat.donnees.lignes.filter(function (l) {
      if (!etat.ecartes && l.analyse.verdict === 'ecarte') { return false; }
      if (etat.filtre !== 'tous' && l.analyse.verdict !== etat.filtre) { return false; }
      if (q) {
        var t = [l.mail.objet, l.mail.expediteur, l.classe.numero, l.detail ? l.detail.email : ''].join(' ').toLowerCase();
        if (t.indexOf(q) === -1) { return false; }
      }
      return true;
    });
  }

  function lienFiche(chemin, texte, titre) {
    return '<a href="#" class="rf-lien" data-fiche="' + esc(chemin) + '" title="' + esc(titre) + '">' + esc(texte) + '</a>';
  }

  function rendre() {
    if (!refs || !etat.donnees) { return; }
    var toutes = etat.donnees.lignes;
    var c = { ok: 0, a_verifier: 0, sans_numero: 0, ecarte: 0 };
    toutes.forEach(function (l) { c[l.analyse.verdict]++; });
    refs.compteurs.innerHTML = (toutes.length - c.ecarte) + ' mail(s) fournisseur : ' +
      '<span style="color:#1B5E20;">' + c.ok + ' prêt(s)</span> · ' +
      '<span style="color:#E65100;">' + c.a_verifier + ' à vérifier</span> · ' +
      '<span style="color:#0D47A1;">' + c.sans_numero + ' sans n°</span>' +
      ' <span class="rf-gris">(' + c.ecarte + ' mail(s) interne(s) masqué(s))</span>';

    var lignes = lignesVisibles();
    var h = '<table style="border-collapse:collapse;width:100%;"><thead><tr>' +
      '<th>Reçu le</th><th>Statut</th><th>Pièce</th><th>Expéditeur</th><th>Objet</th><th>PJ</th><th>Remarques / pistes</th>' +
      '</tr></thead><tbody>';
    if (!lignes.length) {
      h += '<tr><td colspan="7" style="padding:30px;text-align:center;color:#777;">Aucun mail pour ce filtre.</td></tr>';
    }
    lignes.forEach(function (l) {
      var v = l.analyse.verdict, coul = COULEURS_VERDICT[v];
      var piece = l.classe.numero
        ? lienFiche(cheminPiece(l.classe.type, l.classe.numero), (l.classe.type === 'CF' ? 'CF ' : 'CONS ') + l.classe.numero,
          'Ouvrir la réponse ' + (l.classe.type === 'CF' ? 'à la commande fournisseur' : 'de la consultation') + ' (nouvel onglet)')
        : '<span class="rf-gris">—</span>';
      var pj = l.detail ? l.detail.pj.filter(function (p) { return p.document; }).map(function (p) {
        return '<a href="#" class="rf-lien" data-pj="' + esc(p.url) + '" title="Ouvrir la pièce jointe (nouvel onglet)">' + esc(p.nom) + '</a>';
      }).join('<br>') : '';
      var rem = l.analyse.alertes.map(function (a) {
        var classe = /PDF joint/.test(a) && v === 'sans_numero' ? 'rf-info' : 'rf-alerte';
        return '<div class="' + classe + '">' + esc(a) + '</div>';
      }).join('');
      if (l.analyse.pistes.length) {
        rem += '<div class="rf-gris">Pistes (même fournisseur) : ' + l.analyse.pistes.map(function (p) {
          return lienFiche(cheminPiece(p.type, p.numero), p.type + ' ' + p.numero, 'Ouvrir (nouvel onglet)');
        }).join(' · ') + '</div>';
      }
      h += '<tr>' +
        '<td style="white-space:nowrap;">' + esc(l.mail.date) + '</td>' +
        '<td><span class="rf-badge" style="background:' + coul[0] + ';color:' + coul[1] + ';">' + LIBELLES_VERDICT[v] + '</span></td>' +
        '<td style="white-space:nowrap;">' + piece + '</td>' +
        '<td>' + esc(l.mail.expediteur) + (l.detail && l.detail.email ? '<div class="rf-gris">' + esc(l.detail.email) + '</div>' : '') + '</td>' +
        '<td style="max-width:380px;">' + lienFiche(cheminMail(l.mail.id), l.mail.objet || '(sans objet)', 'Ouvrir le mail dans Foxyz (nouvel onglet)') +
          '<div class="rf-gris" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:380px;">' + esc(l.mail.extrait) + '</div></td>' +
        '<td>' + (pj || '<span class="rf-gris">aucune</span>') + '</td>' +
        '<td>' + rem + '</td>' +
        '</tr>';
    });
    h += '</tbody></table>';
    refs.corps.innerHTML = h;
  }

  function copierRapport() {
    if (!refs || !etat.donnees) { return; }
    var lignes = etat.donnees.lignes.filter(function (l) { return etat.ecartes || l.analyse.verdict !== 'ecarte'; });
    var texte = rapportTexte(lignes, horodatageTexte(etat.horodatage));
    var fini = function (ok) {
      refs.info.textContent = ok ? 'Rapport copié dans le presse-papiers (' + lignes.length + ' mail(s)).' : 'Copie impossible : le navigateur l\'a refusée.';
      refs.info.style.display = 'block';
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(texte).then(function () { fini(true); }, function () { fini(false); });
    } else { fini(false); }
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
        console.warn('[Foxyz-retours] Hub introuvable, outil non enregistre.');
      }
    }, 200);
  }

  waitForReady().then(function () {
    connecterHub({ id: 'retours_fournisseurs', label: 'Retours fournisseurs', icone: 'RF', categorie: 'analyse', onOpen: ouvrirPanneau });
    traiterHash();
    console.log('[Foxyz-retours] pret v0.1 (' + ENV + ', lecture seule)');
  });
})();
