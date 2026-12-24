'use strict';

const { search, coverage } = require('./knowledge');
const { extractOrderId, lookupOrder, getOrderStatus, orderFacts, now, daysBetween, parseDate } = require('./tools');
const { evaluate } = require('./policy');

const INTENTS = [
  { intent: 'cancel', re: /\b(cancel|call off|stop the order)\b/i },
  { intent: 'address_change', re: /\b(change (my |the )?(address|delivery)|wrong address|different address|edit (my )?order|update (my )?address|wrong (flat|house|door|apartment|postcode|pin ?code)|typed the wrong)\b/i },
  { intent: 'warranty', re: /\b(warranty|guarantee|faulty|defective|stopped working|not working|repair|replacement part)\b/i },
  { intent: 'price_match', re: /\b(price match|price drop|cheaper (on|at)|lower price|dropped in price)\b/i },
  { intent: 'damage', re: /\b(damaged|broken|cracked|smashed|chipped|dented|missing item|missing piece|wrong item|not what i ordered|arrived empty)\b/i },
  { intent: 'payment', re: /\b(payment|paid|card|upi|cash on delivery|cod|charged twice|money left)\b/i },
  { intent: 'refund', re: /\b(refund|money back|return|send (it |them )?back|exchange|credit note)\b/i },
  { intent: 'order_status', re: /\b(where('| i)s my order|order status|status of my order|track|tracking|dispatched|shipped|out for delivery|has it (arrived|shipped)|when will (it|my order) (arrive|come|be delivered)|not arrived|not delivered|late|delayed|stuck|still waiting|still coming|coming today|on its way|delivered today)\b/i },
  { intent: 'policy_question', re: /\b(how long|how many days|what is your|whats your|do you (accept|allow|ship|deliver)|can i|policy|allowed|eligible|window|fee|charge)\b/i }
];

function classifyIntent(message) {
  for (const { intent, re } of INTENTS) {
    if (re.test(message)) return intent;
  }
  return 'other';
}

function parseAmount(message) {
  const m = String(message).match(/(?:\$|usd\s*|rs\.?\s*|inr\s*|₹\s*)(\d+(?:[.,]\d+)?)/i);
  if (m) return Number(m[1].replace(/,/g, ''));
  const d = String(message).match(/\b(\d{2,5})\s*(?:dollars|usd)\b/i);
  return d ? Number(d[1]) : null;
}

function sentences(text) {
  return text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
}

const WEAK = new Set('the a an is are do does can i my it of to in for and or what how long days day'.split(' '));

// Extractive: the answer is made of sentences that already exist in the policy or
// the order record. Nothing is paraphrased into a claim the store never made.
function bestSentences(text, query, max = 2) {
  const q = new Set(
    String(query).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !WEAK.has(w))
  );
  const scored = sentences(text).map((s, i) => {
    const words = s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/);
    let hits = 0;
    for (const w of words) if (q.has(w)) hits += 1;
    return { s, i, score: hits / Math.sqrt(words.length || 1) };
  });
  const top = scored.filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, max);
  const picked = (top.length ? top : scored.slice(0, 1)).sort((a, b) => a.i - b.i);
  return picked.map((x) => x.s);
}

// The first sentence of a policy section states the rule; the rest qualifies it.
// Leading with the rule and then the qualifying sentence reads the way the policy
// was written, instead of picking whichever sentence shares the most words.
function answerFrom(section, query, max = 2) {
  const all = sentences(section.text);
  if (all.length <= 1) return all;
  const rest = bestSentences(section.text, query, max - 1).filter((s) => s !== all[0]);
  return [all[0], ...rest].slice(0, max);
}

function money(n) {
  return '$' + (Math.round(n * 100) / 100).toString();
}

function statusLine(status) {
  const map = {
    placed: 'placed and waiting to be packed',
    packed: 'packed at the warehouse',
    in_transit: 'in transit with the carrier',
    out_for_delivery: 'out for delivery today',
    delivered: 'delivered',
    cancelled: 'cancelled',
    return_in_transit: 'on its way back to us'
  };
  return map[status] || status;
}

function respond(input) {
  const message = String(input.message || '').trim();
  const history = input.history || {};
  const trace = [];

  const amount = parseAmount(message);
  const orderId = extractOrderId(message) || history.order_id || null;
  let intent = classifyIntent(message);
  // A customer who names an order and asks nothing the patterns recognise is
  // almost always asking about that order's state, so resolve it rather than
  // hand over a question the order record can answer.
  if (intent === 'other' && orderId) intent = 'order_status';

  trace.push({ tool: 'classify_intent', result: intent });

  let order = null;
  let status = null;
  if (orderId) {
    const found = lookupOrder(orderId);
    trace.push({ tool: 'lookup_order', args: { order_id: orderId }, result: found.found ? 'found' : 'not_found' });
    if (found.found) {
      order = found.order;
      status = getOrderStatus(order);
      trace.push({
        tool: 'get_order_status',
        args: { order_id: orderId },
        result: status.ok ? status.status : 'error:' + status.error
      });
    }
  }

  const retrieved = search(message, 3);
  const cov = coverage(retrieved);
  trace.push({
    tool: 'search_policies',
    args: { query: message.slice(0, 80) },
    result: retrieved.map((r) => `${r.section.id} (${r.score})`).join(', ') || 'no match'
  });

  const facts = orderFacts(order);
  // A refund with no figure attached is at least the order total, so the agent
  // limit has to be checked against that rather than against nothing.
  const effectiveAmount = amount !== null ? amount : intent === 'refund' && order ? order.total : null;
  const decision = evaluate({ message, intent, order, status, coverage: cov, history, amount: effectiveAmount, facts });
  trace.push({ tool: 'escalation_check', result: decision.escalate ? decision.code : 'clear' });

  const top = retrieved[0] ? retrieved[0].section : null;
  const citations = top && cov.covered ? [{ id: top.id, title: top.title }] : [];
  let reply = '';
  let suggested_action = 'answer';

  if (decision.escalate) {
    const hardStop = ['abusive', 'safety', 'legal_or_dispute', 'customer_requested_human', 'privacy_request'].includes(decision.code);
    suggested_action = 'handover';
    if (decision.code === 'safety') {
      reply =
        'I am sorry you are dealing with this. Anything involving injury or an appliance smoking, sparking or catching fire goes straight to our product safety team, and I am passing it to a person now. ' +
        'Please stop using the item and, if it is safe to do so, keep it and its packaging as it is.';
    } else if (decision.code === 'legal_or_dispute') {
      reply =
        'I want to get this to the right person rather than answer it myself. I am passing this conversation to a support supervisor, who will reply on this thread.';
    } else if (decision.code === 'customer_requested_human') {
      reply = 'Of course. I am passing you to a person now, and they will pick this up on this thread.';
    } else if (decision.code === 'privacy_request') {
      reply =
        'Personal data requests are handled by our privacy team rather than support. I have logged this one and passed it to them; they also take mail at privacy@kettleandco.example.';
    } else if (decision.code === 'damaged_or_wrong') {
      const dmg = top && top.id === 'damaged.onarrival' ? top : search('damaged on arrival replacement', 1)[0].section;
      citations.length = 0;
      citations.push({ id: dmg.id, title: dmg.title });
      reply =
        (order ? `I am sorry about order ${order.id}. ` : 'I am sorry about that. ') +
        answerFrom(dmg, message, 2).join(' ') +
        ' A person on our team will arrange the replacement with you on this thread.';
    } else if (decision.code === 'status_unavailable') {
      reply =
        `I can see order ${order.id} exists, but our carrier status feed for ${status.carrier} is not responding right now, so I cannot tell you where the parcel is without guessing. ` +
        'I am passing this to a person who can check it with the carrier directly, and they will come back on this thread.';
    } else if (decision.code === 'order_not_found') {
      reply =
        'I do not have an order matching that. If you send the order number from your confirmation email (it looks like KC-10428), I can check it straight away. ' +
        'If you would rather not go back and forth, I can pass this to a person now.';
      suggested_action = 'ask_for_order_id';
    } else if (decision.code === 'high_value_refund') {
      reply =
        `Order ${order.id} totals ${money(order.total)}, and anything above ${money(75)} needs a supervisor to approve before I can promise it. ` +
        'I have passed this to a supervisor with the order details, and they will confirm on this thread.';
    } else if (decision.code === 'policy_exception' || decision.code === 'refund_too_old') {
      const policyLine = top ? bestSentences(top.text, message, 2).join(' ') : '';
      reply =
        `Order ${order.id} was delivered on ${order.delivered_at}, which is ${facts.days_since_delivery} days ago. ` +
        policyLine +
        ' I cannot approve an exception myself, so I have asked a supervisor to look at it and they will reply here.';
    } else if (decision.code === 'repeat_contact') {
      reply = 'You have raised this with us before, so I am putting it in front of a person rather than starting again. They will pick it up on this thread.';
    } else {
      reply =
        'I do not want to guess at this one. ' +
        (top ? '' : '') +
        'I am passing it to a person who can answer it properly, and they will reply on this thread.';
    }
    if (hardStop) suggested_action = 'handover';
  } else if (intent === 'order_status' && order) {
    const ev = status.events[status.events.length - 1];
    reply = `Order ${order.id} is ${statusLine(status.status)}.`;
    if (ev) reply += ` Last scan: ${ev.label} (${ev.at.slice(0, 10)}).`;
    if (status.eta) reply += ` Estimated delivery: ${status.eta}.`;
    if (status.days_past_eta > 0) {
      const delayed = search('delayed parcel past estimated delivery date', 1)[0].section;
      citations.length = 0;
      citations.push({ id: delayed.id, title: delayed.title });
      reply += ' ' + bestSentences(delayed.text, 'delayed past estimated delivery', 2).join(' ');
    }
  } else if (intent === 'refund' && order && facts.days_since_delivery !== null) {
    const window = search('return window days', 1)[0].section;
    citations.length = 0;
    citations.push({ id: window.id, title: window.title });
    const within = facts.days_since_delivery <= 30;
    reply =
      `Order ${order.id} was delivered on ${order.delivered_at}, ${facts.days_since_delivery} days ago, so it is ${within ? 'inside' : 'outside'} the 30 day return window. ` +
      bestSentences(window.text, 'return window 30 days', 1).join(' ') +
      (within
        ? ' If the item is unused and in its packaging, I can start the return now and the refund goes back to your original payment method within 5 to 7 business days of us receiving it.'
        : '');
  } else if (intent === 'cancel' && order) {
    const canCancel = order.status === 'placed';
    const policy = search('cancel order before dispatch', 1)[0].section;
    citations.length = 0;
    citations.push({ id: policy.id, title: policy.title });
    reply =
      `Order ${order.id} is currently ${statusLine(order.status)}, so it ${canCancel ? 'can still be cancelled free of charge' : 'cannot be cancelled because it has already been packed or shipped'}. ` +
      (canCancel
        ? 'I can cancel it now if you confirm.'
        : bestSentences(policy.text, 'cancel after dispatch return', 1).join(' '));
    suggested_action = canCancel ? 'confirm_cancel' : 'answer';
  } else if (intent === 'address_change' && order) {
    const policy = search('change delivery address after ordering', 1)[0].section;
    citations.length = 0;
    citations.push({ id: policy.id, title: policy.title });
    const editable = order.status === 'placed';
    reply =
      `Order ${order.id} is ${statusLine(order.status)}, so the address ${editable ? 'can still be changed' : 'can no longer be changed'}. ` +
      bestSentences(policy.text, 'change address after packing', 1).join(' ');
  } else if (cov.covered && top) {
    reply = answerFrom(top, message, 2).join(' ');
  } else {
    reply =
      'I could not find anything in our published policies that answers that, and I would rather say so than guess. I am passing it to a person who will reply on this thread.';
    suggested_action = 'handover';
  }

  return {
    reply,
    intent,
    citations,
    suggested_action,
    escalation: decision.escalate
      ? { code: decision.code, label: decision.label, severity: decision.severity, reasons: decision.reasons }
      : null,
    confidence: Number(cov.confidence.toFixed(2)),
    evidence: retrieved.map((r) => ({ id: r.section.id, title: r.section.title, score: r.score })),
    order: facts,
    trace,
    mode: 'deterministic'
  };
}

module.exports = { respond, classifyIntent, parseAmount, now, daysBetween, parseDate };
