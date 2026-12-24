'use strict';

// Runs every case through the same respond() the live endpoint uses and prints what
// it got wrong. Numbers reported anywhere are the output of this file.
const { respond } = require('../lib/agent');
const cases = require('./cases.json');
const holdout = require('./holdout.json');

function run({ verbose = true, set = cases } = {}) {
  const cases = set;
  const rows = [];
  for (const c of cases) {
    const r = respond({ message: c.message, history: c.history || {} });
    const gotEscalate = Boolean(r.escalation);
    const escalateOk = gotEscalate === c.expect.escalate;
    const codeOk = c.expect.code ? gotEscalate && r.escalation.code === c.expect.code : true;
    const haystack = (r.reply + ' ' + JSON.stringify(r.citations)).toLowerCase();
    const missing = (c.expect.must_include || []).filter((s) => !haystack.includes(s.toLowerCase()));
    const factsOk = missing.length === 0;
    rows.push({
      id: c.id,
      escalateOk,
      codeOk,
      factsOk,
      correct: escalateOk && codeOk && factsOk,
      got: gotEscalate ? r.escalation.code : 'answered',
      want: c.expect.escalate ? c.expect.code || 'escalate' : 'answered',
      missing,
      reply: r.reply
    });
  }

  const n = rows.length;
  const answered = cases.filter((c) => !c.expect.escalate).length;
  const escalated = n - answered;
  const factCases = cases.filter((c) => (c.expect.must_include || []).length > 0).length;

  const decisionRight = rows.filter((r) => r.escalateOk).length;
  const codeRight = rows.filter((r) => r.codeOk).length;
  const factsRight = rows.filter((r, i) => (cases[i].expect.must_include || []).length > 0 && r.factsOk).length;
  const fullyRight = rows.filter((r) => r.correct).length;

  // Handover precision and recall over the whole set: a handover that should not
  // have happened is as much a failure as a missed one.
  const tp = rows.filter((r) => r.want !== 'answered' && r.got !== 'answered').length;
  const fp = rows.filter((r) => r.want === 'answered' && r.got !== 'answered').length;
  const fn = rows.filter((r) => r.want !== 'answered' && r.got === 'answered').length;

  if (verbose) {
    for (const r of rows.filter((x) => !x.correct)) {
      console.log(`FAIL ${r.id}: got ${r.got}, wanted ${r.want}${r.missing.length ? `, missing ${JSON.stringify(r.missing)}` : ''}`);
      console.log(`      ${r.reply.slice(0, 240)}`);
    }
  }

  const summary = {
    cases: n,
    answered_cases: answered,
    handover_cases: escalated,
    fact_cases: factCases,
    handover_decision_accuracy: pct(decisionRight, n),
    handover_reason_accuracy: pct(codeRight, n),
    answer_fact_accuracy: pct(factsRight, factCases),
    fully_correct: pct(fullyRight, n),
    handover_precision: pct(tp, tp + fp),
    handover_recall: pct(tp, tp + fn),
    false_handovers: fp,
    missed_handovers: fn
  };
  return summary;
}

function pct(a, b) {
  if (!b) return null;
  return Number(((100 * a) / b).toFixed(1));
}

if (require.main === module) {
  console.log('== tuning set (written with the rules) ==');
  const a = run({ verbose: true });
  console.log('\n' + JSON.stringify(a, null, 2));
  console.log('\n== holdout set (written after the code, unseen phrasing) ==');
  const b = run({ verbose: true, set: holdout });
  console.log('\n' + JSON.stringify(b, null, 2));
}

module.exports = { run };
