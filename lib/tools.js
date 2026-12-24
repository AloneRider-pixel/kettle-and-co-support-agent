'use strict';

const { orders } = require('./knowledge');

function now() {
  if (process.env.FIXED_NOW) return new Date(process.env.FIXED_NOW);
  return new Date();
}

function daysBetween(a, b) {
  return Math.floor((b.getTime() - a.getTime()) / 86400000);
}

function parseDate(s) {
  return s ? new Date(s + 'T00:00:00Z') : null;
}

// Order ids are KC-##### in this store; accept the bare digits too, because
// customers paste what they remember from an email subject line.
function extractOrderId(message) {
  const m = String(message).match(/\bKC[-\s]?(\d{5})\b/i) || String(message).match(/\b(\d{5})\b/);
  return m ? 'KC-' + m[1] : null;
}

function lookupOrder(orderId) {
  const order = orders.find((o) => o.id.toUpperCase() === String(orderId).toUpperCase());
  if (!order) return { ok: true, found: false, order: null };
  return { ok: true, found: true, order };
}

// The live status feed. Deliberately can fail: one order's carrier API is down,
// which is the failure the agent has to handle honestly rather than paper over.
function getOrderStatus(order) {
  if (!order) return { ok: false, error: 'no_order' };
  if (order.flags && order.flags.status_api === 'down') {
    return { ok: false, error: 'carrier_api_unavailable', carrier: order.carrier };
  }
  const last = order.events[order.events.length - 1];
  const result = {
    ok: true,
    status: order.status,
    carrier: order.carrier,
    tracking: order.tracking,
    eta: order.eta,
    last_event: last,
    events: order.events
  };
  if (order.flags && order.flags.tracking_stale && last) {
    result.stale_days = daysBetween(new Date(last.at), now());
    result.eta_passed = order.eta ? daysBetween(parseDate(order.eta), now()) > 0 : false;
    result.days_past_eta = order.eta ? Math.max(0, daysBetween(parseDate(order.eta), now())) : 0;
  }
  return result;
}

function orderFacts(order) {
  if (!order) return null;
  const delivered = parseDate(order.delivered_at);
  return {
    id: order.id,
    status: order.status,
    items: order.items.map((i) => `${i.qty} x ${i.name}`),
    total: order.total,
    placed_at: order.placed_at,
    delivered_at: order.delivered_at,
    days_since_delivery: delivered ? daysBetween(delivered, now()) : null,
    carrier: order.carrier,
    eta: order.eta,
    shipping: order.shipping
  };
}

module.exports = { now, daysBetween, parseDate, extractOrderId, lookupOrder, getOrderStatus, orderFacts };
