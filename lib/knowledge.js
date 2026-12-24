'use strict';

const policies = require('../data/policies.json');
const orders = require('../data/orders.json');

const STOPWORDS = new Set(
  ('a an the and or but if then than that this these those is are was were be been being do does did done ' +
    'i me my we our you your it its of to in on at for from with about as by can could would should will shall ' +
    'have has had not no yes please thanks thank hi hello hey there what when where which who how why any some ' +
    'just also very really much many more most so up out over under again still')
    .split(/\s+/)
);

function stem(word) {
  if (word.length > 4 && word.endsWith('ies')) return word.slice(0, -3) + 'y';
  if (word.length > 4 && word.endsWith('ing')) return word.slice(0, -3);
  if (word.length > 3 && word.endsWith('ed')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('es')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

function tokenize(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w))
    .map(stem);
}

// BM25 index over policy sections. The title is indexed twice so a query that
// names the topic outranks a section that only mentions it in passing.
function buildIndex(docs) {
  const df = new Map();
  const entries = docs.map((doc) => {
    const tokens = tokenize(doc.title + ' ' + doc.title + ' ' + doc.text + ' ' + doc.tags.join(' '));
    const tf = new Map();
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
    for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
    return { doc, tf, len: tokens.length };
  });
  const avgLen = entries.reduce((s, e) => s + e.len, 0) / entries.length;
  return { entries, df, avgLen, N: entries.length };
}

const INDEX = buildIndex(policies);

function search(query, k = 3) {
  const qTokens = tokenize(query);
  const k1 = 1.5;
  const b = 0.75;
  const scored = INDEX.entries.map((e) => {
    let score = 0;
    for (const q of new Set(qTokens)) {
      const f = e.tf.get(q) || 0;
      if (!f) continue;
      const n = INDEX.df.get(q) || 0;
      const idf = Math.log(1 + (INDEX.N - n + 0.5) / (n + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (e.len / INDEX.avgLen))));
    }
    return { section: e.doc, score: Number(score.toFixed(3)) };
  });
  return scored
    .filter((s) => s.score > 0)
    .sort((x, y) => y.score - x.score)
    .slice(0, k);
}

// A question is "covered" only when the top hit clears a floor and the runner-up
// is not effectively tied with it. Both conditions matter: a weak top score means
// nothing in the policy set answers it, and a tie means the question straddles two
// policies and picking one would be a guess.
function coverage(results) {
  if (!results.length) return { covered: false, confidence: 0, reason: 'no_matching_policy' };
  const top = results[0].score;
  const second = results[1] ? results[1].score : 0;
  const confidence = Math.min(1, top / 6);
  if (top < 2.2) return { covered: false, confidence, reason: 'weak_match' };
  if (second > 0 && second / top > 0.92) return { covered: false, confidence, reason: 'ambiguous_match' };
  return { covered: true, confidence, reason: 'ok' };
}

module.exports = { policies, orders, tokenize, search, coverage };
