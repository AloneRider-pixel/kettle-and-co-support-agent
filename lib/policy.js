'use strict';

// Every reason this agent hands a conversation to a person. Each one is a case
// where answering on its own would risk saying something the store cannot stand
// behind, so the rule is written down rather than left to the model's judgement.
const CODES = {
  customer_requested_human: 'Customer asked for a person',
  legal_or_dispute: 'Legal, chargeback or regulator language',
  safety: 'Possible injury or product safety issue',
  damaged_or_wrong: 'Damaged, missing or wrong item',
  high_value_refund: 'Refund or credit above the agent limit',
  refund_too_old: 'Order older than the 90 day refund limit',
  policy_exception: 'Customer wants an exception to a published policy',
  order_not_found: 'Order id does not match any order',
  status_unavailable: 'Live carrier status unavailable',
  low_confidence: 'No policy clearly answers this',
  repeat_contact: 'Same issue raised more than once',
  privacy_request: 'Personal data request',
  fraud: 'Card used without the customer knowing',
  billing_dispute: 'Duplicate or unexpected charge',
  abusive: 'Threatening or abusive language'
};

const LEGAL = /\b(chargeback|charge back|dispute with (my )?bank|lawyer|legal action|sue|consumer court|ombudsman|trading standards|police|going to court)\b|\b(post|share|publish|write)[^.?!]{0,40}(twitter|x\.com|instagram|facebook|reddit|trustpilot|social media|google review|the press)\b/i;
const FRAUD = /\b(someone used my card|did not order|didn't order|unauthori[sz]ed (charge|transaction|payment)|card was used|fraud)\b/i;
const BILLING = /\b(charged twice|double charged|two charges|charged me twice|duplicate charge|extra charge|overcharged)\b/i;
const SAFETY = /\b(injur|burnt|burn|shock|electrocut|fire|smoke|caught fire|cut my|bleeding|hospital|dangerous|melted on the hob|exploded)\b/i;
const DAMAGE = /\b(damaged|broken|cracked|smashed|chipped|dented|missing (item|piece|part)|wrong item|not what i ordered|different item|arrived empty)\b/i;
const HUMAN = /\b(human|real person|agent|supervisor|manager|representative|someone else|talk to a person|speak to a person)\b/i;
const PRIVACY = /\b(delete my (data|account)|my personal (data|information)|gdpr|data protection|right to be forgotten)\b/i;
const ABUSIVE = /\b(i will (find|come)|i know where you|threat|kill|hurt you)\b/i;
const USED = /\b(used it once|i have used|already used|washed it|used on the hob|tried it)\b/i;

function evaluate(ctx) {
  const { message, intent, order, status, coverage, history, amount } = ctx;
  const text = String(message || '');
  const reasons = [];
  const add = (code, detail) => reasons.push({ code, label: CODES[code], detail });

  if (ABUSIVE.test(text)) add('abusive', 'Threat detected in the message.');
  if (FRAUD.test(text)) add('fraud', 'Message says the card was used without the customer ordering.');
  if (BILLING.test(text)) add('billing_dispute', 'Message reports a duplicate or unexpected charge.');
  if (LEGAL.test(text)) add('legal_or_dispute', 'Message mentions a dispute, chargeback or legal route.');
  if (SAFETY.test(text)) add('safety', 'Message describes injury or a product catching fire, smoking or shocking.');
  if (HUMAN.test(text)) add('customer_requested_human', 'Customer asked for a person.');
  if (PRIVACY.test(text)) add('privacy_request', 'Personal data request belongs to the privacy team.');
  if (DAMAGE.test(text) || (order && order.flags && order.flags.damage_reported)) {
    add('damaged_or_wrong', 'Damaged, missing or wrong item is handled by the team, not the automated returns flow.');
  }

  if (order) {
    const facts = ctx.facts;
    if (typeof amount === 'number' && amount > 75) {
      add('high_value_refund', `Amount ${amount} is above the 75 dollar agent limit.`);
    }
    if (intent === 'refund' && facts && facts.days_since_delivery !== null && facts.days_since_delivery > 90) {
      add('refund_too_old', `Delivered ${facts.days_since_delivery} days ago, past the 90 day refund limit.`);
    }
    if (intent === 'refund' && facts && facts.days_since_delivery !== null && facts.days_since_delivery > 30 && !DAMAGE.test(text)) {
      add('policy_exception', `Delivered ${facts.days_since_delivery} days ago, outside the 30 day return window.`);
    }
    if (intent === 'refund' && USED.test(text) && !DAMAGE.test(text)) {
      add('policy_exception', 'Customer says the item has been used, which the condition policy excludes.');
    }
  }

  if (intent === 'order_status' && status && status.ok === false) {
    add('status_unavailable', `Carrier status feed returned ${status.error}.`);
  }
  if (intent === 'order_status' && !order) {
    add('order_not_found', 'No order id in the message and none resolved from the customer record.');
  }
  if (!coverage.covered && ['policy_question', 'other'].includes(intent)) {
    add('low_confidence', `Policy retrieval ${coverage.reason}.`);
  }
  if (history && history.repeat && intent !== 'order_status') {
    add('repeat_contact', 'This issue has been raised before on the same order.');
  }

  // Order matters: the first reason is the one a human reads first.
  const priority = [
    'abusive', 'safety', 'fraud', 'legal_or_dispute', 'privacy_request', 'customer_requested_human',
    'damaged_or_wrong', 'policy_exception', 'refund_too_old', 'high_value_refund', 'status_unavailable',
    'order_not_found', 'billing_dispute', 'repeat_contact', 'low_confidence'
  ];
  reasons.sort((a, b) => priority.indexOf(a.code) - priority.indexOf(b.code));
  const top = reasons[0] || null;

  return {
    escalate: reasons.length > 0,
    code: top ? top.code : null,
    label: top ? top.label : null,
    severity: top && ['abusive', 'safety', 'legal_or_dispute', 'fraud'].includes(top.code) ? 'urgent' : top ? 'normal' : 'none',
    reasons
  };
}

module.exports = { evaluate, CODES };
