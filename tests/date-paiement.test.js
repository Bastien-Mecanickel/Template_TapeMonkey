// Tests de la logique de foxyz-date-paiement.user.js. Usage : node tests/date-paiement.test.js
// Valeurs calculees a la main (calendrier) ; les cas "reels" viennent de factures PROD verifiees (18/12/2026).
var assert = require('assert'), path = require('path');
var L = require(path.join(__dirname, '..', 'foxyz-date-paiement.user.js'));
function t(nom, f) { try { f(); console.log('ok   ' + nom); } catch (e) { console.log('ECHEC ' + nom + ' : ' + e.message); process.exitCode = 1; } }
var eq = assert.strictEqual;
function iso(d) { return d.toISOString().slice(0, 10); }
function ech(cond, jour) { var r = L.parserCondition(cond); return iso(L.calculerEcheance(r, L.parseDateISO(jour))); }
function tot(cond, jour) { var r = L.parserCondition(cond); var x = L.datePourPayerPlusTot(r, L.parseDateISO(jour)); return x && [iso(x.facture), iso(x.paiement), x.jours]; }

t('parser : intitules reels de la base', function () {
  eq(L.parserCondition('30 JOURS FIN DE MOIS.').type, 'jours_puis_fdm');
  eq(L.parserCondition('45 JOURS FIN DE MOIS').n, 45);
  eq(L.parserCondition('60 JOURS NET').type, 'net');
  eq(L.parserCondition('FIN DE MOIS 45 JOURS NETS').type, 'fdm_puis_jours');
  eq(L.parserCondition('30 JOURS FIN DE MOIS LE 15').jour, 15);
  eq(L.parserCondition('30 JOURS FIN DE MOIS LE 10').jour, 10);
  eq(L.parserCondition('R\u00e8glement \u00e0 la r\u00e9ception de la facture').type, 'reception');
  eq(L.parserCondition('30 JOURS NET').n, 30);
  eq(L.parserCondition('60 JOURS FIN DE MOIS').type, 'jours_puis_fdm');
});
t('parser : vide ou inconnu => null', function () { eq(L.parserCondition(''), null); eq(L.parserCondition('selon contrat'), null); });

t('45 jours fin de mois : 18/12/2026 -> 28/02/2027', function () { eq(ech('45 JOURS FIN DE MOIS', '2026-12-18'), '2027-02-28'); });
t('30 jours fin de mois : 18/12/2026 -> 31/01/2027', function () { eq(ech('30 JOURS FIN DE MOIS', '2026-12-18'), '2027-01-31'); });
t('60 jours net : 18/12/2026 -> 16/02/2027', function () { eq(ech('60 JOURS NET', '2026-12-18'), '2027-02-16'); });
t('fin de mois 45 jours nets : 18/12/2026 -> 14/02/2027', function () { eq(ech('FIN DE MOIS 45 JOURS NETS', '2026-12-18'), '2027-02-14'); });
t('30 j fin de mois le 15 : 18/12/2026 -> 15/02/2027', function () { eq(ech('30 JOURS FIN DE MOIS LE 15', '2026-12-18'), '2027-02-15'); });
t('30 j fin de mois le 10 : 18/12/2026 -> 10/02/2027', function () { eq(ech('30 JOURS FIN DE MOIS LE 10', '2026-12-18'), '2027-02-10'); });
t('reception : meme jour', function () { eq(ech('R\u00e8glement \u00e0 la r\u00e9ception de la facture', '2026-12-18'), '2026-12-18'); });
t('annee bissextile : 45 j fdm au 10/01/2028 -> 29/02/2028', function () { eq(ech('45 JOURS FIN DE MOIS', '2028-01-10'), '2028-02-29'); });

// Cas verifies sur PROD (echeance Foxyz = echeance calculee) : 05/08/2026 en "30 jours net" -> 04/09/2026
t('reel PROD : 30 jours net, 05/08/2026 -> 04/09/2026', function () { eq(ech('30 JOURS NET', '2026-08-05'), '2026-09-04'); });
t('reel PROD : 45 jours fin de mois, 31/07/2026 -> 30/09/2026', function () { eq(ech('45 JOURS FIN DE MOIS', '2026-07-31'), '2026-09-30'); });

t('plus tot : 45 j fdm, 18/12/2026 -> facturer le 17/12, paye le 31/01/2027 (28 jours plus tot)', function () {
  assert.deepStrictEqual(tot('45 JOURS FIN DE MOIS', '2026-12-18'), ['2026-12-17', '2027-01-31', 28]);
});
t('plus tot : 60 jours net -> la veille, 1 jour', function () {
  assert.deepStrictEqual(tot('60 JOURS NET', '2026-12-18'), ['2026-12-17', '2027-02-15', 1]);
});
t('plus tot : fin de mois 45 nets, 02/12 -> 30/11 (paye 14/01 au lieu du 14/02, 31 jours)', function () {
  assert.deepStrictEqual(tot('FIN DE MOIS 45 JOURS NETS', '2026-12-02'), ['2026-11-30', '2027-01-14', 31]);
});
t('plus tot : reception -> la veille', function () {
  assert.deepStrictEqual(tot('Règlement à la réception de la facture', '2026-12-18'), ['2026-12-17', '2026-12-17', 1]);
});

t('format date FR avec jour de semaine', function () { eq(L.formatDateFR(L.parseDateISO('2026-12-18')), 'ven. 18/12/2026'); });
t('date invalide => null', function () { eq(L.parseDateISO('18/12/2026'), null); eq(L.parseDateISO(''), null); });

t('suggestions : debut d\'abord, accents ignores, max respecte', function () {
  var cl = ['Dior Parfums', 'Christian Dior', '\u00c9tablissements Dubois', 'Chanel'].map(function (n, i) { return { id: String(i), nom: n, norm: L.normaliser(n) }; });
  eq(L.suggererClients(cl, 'dio').map(function (c) { return c.nom; }).join('|'), 'Dior Parfums|Christian Dior');
  eq(L.suggererClients(cl, 'etab')[0].nom, '\u00c9tablissements Dubois');
  eq(L.suggererClients(cl, '').length, 0);
  eq(L.suggererClients(cl, 'dio', 1).length, 1);
});
