// Tests de la logique de foxyz-etiquettes.user.js. Usage : node tests/etiquettes.test.js
// Extrait le bloc entre les marqueurs du userscript (pas de copie du code a maintenir).
var fs = require('fs'), assert = require('assert'), path = require('path');
var src = fs.readFileSync(path.join(__dirname, '..', 'foxyz-etiquettes.user.js'), 'utf8');
var a = src.indexOf('// ===== DEBUT LOGIQUE ETIQUETTES'), b = src.indexOf('// ===== FIN LOGIQUE ETIQUETTES');
assert(a > 0 && b > a, 'marqueurs de la logique introuvables');
var L = new Function(src.slice(a, b) + '; return { designationPropre: designationPropre, dureteMatiere: dureteMatiere, typeLigne: typeLigne, refIndusEntete: refIndusEntete, refMecanickelCommentaire: refMecanickelCommentaire, refClientCommentaire: refClientCommentaire, lireRevueOF: lireRevueOF, construireEtiquette: construireEtiquette, formatDateFR: formatDateFR, idArticleLigne: idArticleLigne };')();
function t(nom, f) { try { f(); console.log('ok   ' + nom); } catch (e) { console.log('ECHEC ' + nom + ' : ' + e.message); process.exitCode = 1; } }
var eq = assert.strictEqual;

// --- designation ---
t('exemple Bastien : cheminee (verbe, d\'une, pour le format)', function () {
  eq(L.designationPropre('Réalisation d\'une cheminée de préhenseurs prises / dépose capots pour le format RI MINI26\nMatériau : HD 1000 ANTI RAYURES'),
    'CHEMINÉE DE PRÉHENSEURS PRISES / DÉPOSE CAPOTS FORMAT RI MINI26');
});
t('de 2 mors : "de 2" retire, singulier (mors invariable)', function () { eq(L.designationPropre('Réalisation de 2 mors pour robot capots'), 'MORS POUR ROBOT CAPOTS'); });
t('regarnissage = realisation, coupe a Matiere sur la meme ligne', function () {
  eq(L.designationPropre('Regarnissage d\'un mors pour la pince de dégodétisage pots de l\'etuyeuse L 117 Matière : PU 80 shr A ( Noir ) Rèf MECANICKEL : D-522-02'),
    'MORS POUR LA PINCE DE DÉGODÉTISAGE POTS DE L\'ETUYEUSE L 117');
});
t('languette gauche', function () { eq(L.designationPropre('Réalisation d\'une languette gauche pour tunnel ROMACO E-0793\nMatériau : polycarbonate'), 'LANGUETTE GAUCHE POUR TUNNEL ROMACO E-0793'); });
t('gomme de vissage', function () { eq(L.designationPropre('Réalisation d\'une gomme de vissage Ø40 pour tête 3 pétales'), 'GOMME DE VISSAGE Ø40 POUR TÊTE 3 PÉTALES'); });
t('pluriel : gommes -> gomme, seulement le 1er mot (+ adjectif)', function () {
  eq(L.designationPropre('Réalisation de 4 gommes de vissage'), 'GOMME DE VISSAGE');
  eq(L.designationPropre('Réalisation de 10 languettes gauches pour tunnel'), 'LANGUETTE GAUCHE POUR TUNNEL');
});
t('Etude et realisation', function () { eq(L.designationPropre('Etude et Réalisation d\'un jeu de mors'), 'JEU DE MORS'); });
t('1re ligne non vide', function () { eq(L.designationPropre('\n\nRéalisation d\'un godet\nMatière : PU 60'), 'GODET'); });
t('vide', function () { eq(L.designationPropre(''), ''); });
t('tiret : on garde ce qui suit, tel qu\'ecrit', function () {
  eq(L.designationPropre('Regarnissage - Pince prise flacons Ø20 depacker verre IMA'), 'PINCE PRISE FLACONS Ø20 DEPACKER VERRE IMA');
  eq(L.designationPropre('Étude et réalisation - jeu de mors - version 2\nMatière : PU 80 shr A'), 'JEU DE MORS - VERSION 2');
  eq(L.designationPropre('Regarnissage – mors de pince'), 'MORS DE PINCE');
});
t('tiret : plus de 3 mots avant le tiret => description simplifiee', function () {
  eq(L.designationPropre('Réalisation d\'une pince de prise - ligne P05'), 'PINCE DE PRISE - LIGNE P05');
});
t('pas de tiret entoure d\'espaces (E-445-01, Ø13-5) : inchange', function () {
  eq(L.designationPropre('Réalisation d\'un mors E-445-01 pour Ø13-5'), 'MORS E-445-01 POUR Ø13-5');
});
t('commentaire qui commence par Ref MECANICKEL : pas de designation', function () {
  eq(L.designationPropre('Réf MECANICKEL : D-039-01'), '');
  eq(L.designationPropre('Réf MECANICKEL : B-082-02\nRéalisation d\'une gomme'), 'GOMME');
  eq(L.designationPropre('Matière : PU 80 shr A\nRéalisation d\'un mors'), 'MORS');
});

// --- durete ---
t('PU 80 shr A', function () { eq(L.dureteMatiere('Matière : PU 80 shr A ( Noir )'), 'PU 80 SHR A'); });
t('PU 60 shr A rouge', function () { eq(L.dureteMatiere('Matériau : PU 60 shr A ( Rouge )'), 'PU 60 SHR A'); });
t('silicone, polycarbonate, HD : pas de durete', function () {
  eq(L.dureteMatiere('Matière : Sil 25 shr A (Rose)'), '');
  eq(L.dureteMatiere('Matériau : polycarbonate'), '');
  eq(L.dureteMatiere('Matériau : HD 1000 ANTI RAYURES'), '');
});
t('PU sans shore', function () { eq(L.dureteMatiere('Matière PU 70'), 'PU 70'); });
t('CAPUCHON ne declenche pas', function () { eq(L.dureteMatiere('CAPUCHON 80 mm'), ''); });

// --- references ---
t('type de ligne', function () { eq(L.typeLigne('REP. 24-23 : REGARNISSAGE (D-522-02 Indice A)'), 'REP'); eq(L.typeLigne('ART. 25 : D-640-01 Indice A (GOMME)'), 'ART'); });
t('ref indus en-tete', function () {
  eq(L.refIndusEntete('ART. 25 : D-640-01 Indice A (GOMME DE VISSAGE Ø40 TETE 3 PETALES)'), 'D-640-01');
  eq(L.refIndusEntete('ART. 216 : F-346 Indice B (GODET BUFFER)'), 'F-346');
  eq(L.refIndusEntete('REP. 288-217 : CHEMINÉE (F-345 Indice A)'), 'F-345');
  eq(L.refIndusEntete('REP. 165-65 : REGARNISSAGE (S-029-133 Indice A)'), 'S-029-133');
});
t('ref MECANICKEL du commentaire', function () {
  eq(L.refMecanickelCommentaire('Matériau\nRèf MECANICKEL : F-592-01\nLes pions'), 'F-592-01');
  eq(L.refMecanickelCommentaire('Rèf MECANICKEL\nRéalisation de 2\nRèf MECANICKEL : F-345-01'), 'F-345-01');
  eq(L.refMecanickelCommentaire('rien'), '');
});
t('ref client du commentaire (ignore MECANICKEL)', function () {
  eq(L.refClientCommentaire('Matière : Sil 25 shr A (Rose) rèf LVMH : 7408020514'), '7408020514');
  eq(L.refClientCommentaire('Rèf MECANICKEL : D-522-02'), '');
});

// --- cloture OF ---
t('OF cloture', function () {
  var r = L.lireRevueOF(' LC. 712 # REP. 310-234 : MORS ROBOT CAPOTS LGNE OP2 FORMAT PL24 (F-592-01 Indice A) OF. 669 Lancement en fabrication : OF. 669 cloturé le 16/12/2026 08h59m40s Dossier commercial cloturé. Livraison totale.');
  eq(r.cloture, true); eq(r.date, '16/12/2026'); eq(r.lc, '712'); eq(r.titre, 'REP. 310-234 : MORS ROBOT CAPOTS LGNE OP2 FORMAT PL24 (F-592-01 Indice A)');
});
t('OF en cours', function () { eq(L.lireRevueOF('Lancement en fabrication : OF. 711 En cours Dossier commercial en cours.').cloture, false); });
t('OF inconnu', function () { eq(L.lireRevueOF('rien').cloture, null); });

// --- etiquette complete ---
t('etiquette REP cmde 50 ligne 1', function () {
  var e = L.construireEtiquette({ refArticleBrut: 'REP. 24-23 : REGARNISSAGE (D-522-02 Indice A)', refClientLigne: '', quantite: 2,
    commentaire: 'Regarnissage d\'un mors pour la pince de dégodétisage pots de l\'etuyeuse L 117\nMatière : PU 80 shr A ( Noir )\nRèf MECANICKEL : D-522-02' }, { refCmdClient: 'PO-180-2026-0241', dateTxt: '16/12/2026' });
  eq(e.refMeca, 'D-522-02'); eq(e.refClient, ''); eq(e.quantite, '2'); eq(e.numCmd, 'PO-180-2026-0241');
  eq(e.designation, 'MORS POUR LA PINCE DE DÉGODÉTISAGE POTS DE L\'ETUYEUSE L 117 - PU 80 SHR A'); eq(e.alertes.length, 0);
});
t('etiquette ART : ref en-tete', function () {
  var e = L.construireEtiquette({ refArticleBrut: 'ART. 25 : D-640-01 Indice A (GOMME DE VISSAGE Ø40 TETE 3 PETALES)', refClientLigne: '', quantite: 20,
    commentaire: 'Réalisation d\'une gomme de vissage Ø40 pour tête 3 pétales\nMatériau : PU 60 shr A ( Rouge )\nRèf MECANICKEL : D-640-01' }, { refCmdClient: 'X1', dateTxt: 'd' });
  eq(e.refMeca, 'D-640-01'); eq(e.designation, 'GOMME DE VISSAGE Ø40 POUR TÊTE 3 PÉTALES - PU 60 SHR A'); eq(e.alertes.length, 0);
});
t('ART : le commentaire prime sur l\'en-tete (en-tete = n° de projet)', function () {
  var e = L.construireEtiquette({ refArticleBrut: 'ART. 641 : F-641 Indice A (GOMME)', quantite: 16, commentaire: 'Réalisation de 16 gommes de bloqueurs\nRèf MECANICKEL : F-641-01' }, { refCmdClient: 'X', dateTxt: 'd' });
  eq(e.refMeca, 'F-641-01'); eq(e.alertes.length, 0);
});
t('ART sans ref dans le commentaire : en-tete + alerte', function () {
  var e = L.construireEtiquette({ refArticleBrut: 'ART. 641 : F-641 Indice A (GOMME)', quantite: 1, commentaire: 'Réalisation d\'une gomme' }, { refCmdClient: 'X', dateTxt: 'd' });
  eq(e.refMeca, 'F-641'); assert(e.alertes.length === 1);
});
t('REP sans ref dans le commentaire : ref de l\'indus (en-tete) + alerte', function () {
  var e = L.construireEtiquette({ refArticleBrut: 'REP. 166-66 : REGARNISSAGE (S-029-153 Indice A)', quantite: 7, commentaire: 'Regarnissage d\'une pince\nMatière : PU 80 shr A' }, { refCmdClient: 'X', dateTxt: 'd' });
  eq(e.refMeca, 'S-029-153'); assert(e.alertes.some(function (m) { return /en-tete/.test(m); })); eq(e.idArticle, '66');
});
t('aucune ref nulle part : vide + alerte', function () {
  var e = L.construireEtiquette({ refArticleBrut: 'REP. 1-1 : X', quantite: 1, commentaire: 'Réalisation d\'un godet' }, { refCmdClient: 'X', dateTxt: 'd' });
  eq(e.refMeca, ''); assert(e.alertes.some(function (m) { return /introuvable/.test(m); }));
});
t('id article : REP et ART', function () { eq(L.idArticleLigne('REP. 288-217 : CHEMINÉE (F-345 Indice A)'), '217'); eq(L.idArticleLigne('ART. 25 : D-640-01 Indice A (GOMME)'), '25'); eq(L.idArticleLigne('rien'), ''); });
t('conflit ref client : proposition cliquable (valeur du commentaire)', function () {
  var e = L.construireEtiquette({ refArticleBrut: 'ART. 1 : A-100-01 Indice A (X)', refClientLigne: '123', quantite: 1, commentaire: 'Réalisation d\'un x\nrèf LVMH : 999\nRèf MECANICKEL : A-100-01' }, { refCmdClient: 'X', dateTxt: 'd' });
  eq(e.suggestions.length, 1); eq(e.suggestions[0].champ, 'refClient'); eq(e.suggestions[0].valeur, '999');
});
t('ref client : champ prioritaire, conflit signale', function () {
  var e = L.construireEtiquette({ refArticleBrut: 'ART. 1 : A-100-01 Indice A (X)', refClientLigne: '123', quantite: 1, commentaire: 'Réalisation d\'un x\nrèf LVMH : 999\nRèf MECANICKEL : A-100-01' }, { refCmdClient: 'X', dateTxt: 'd' });
  eq(e.refClient, '123'); assert(e.alertes.some(function (m) { return /conflit/.test(m); }));
});
t('ref client : commentaire si champ vide, pas de conflit si identiques', function () {
  var e = L.construireEtiquette({ refArticleBrut: 'ART. 1 : A-100-01 Indice A (X)', refClientLigne: '', quantite: 1, commentaire: 'Réalisation d\'un x\nrèf LVMH : 999\nRèf MECANICKEL : A-100-01' }, { refCmdClient: 'X', dateTxt: 'd' });
  eq(e.refClient, '999'); eq(e.alertes.length, 0);
  e = L.construireEtiquette({ refArticleBrut: 'ART. 1 : A-100-01 Indice A (X)', refClientLigne: '999', quantite: 1, commentaire: 'Réalisation d\'un x\nrèf LVMH : 999\nRèf MECANICKEL : A-100-01' }, { refCmdClient: 'X', dateTxt: 'd' });
  eq(e.alertes.length, 0);
});
t('date FR', function () { eq(L.formatDateFR(new Date(2026, 11, 5)), '05/12/2026'); });
