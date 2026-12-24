'use strict';

const { respond } = require('../lib/agent');

// Per-instance, per-IP throttle. Serverless instances are recycled, so this is a
// speed bump against a loop rather than a hard quota; the point is that a runaway
// client cannot burn a shared model key in one burst.
const hits = new Map();
const WINDOW_MS = 60 * 1000;
const LIMIT = 20;

function throttled(ip) {
  const now = Date.now();
  const bucket = hits.get(ip) || [];
  const recent = bucket.filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > LIMIT;
}

module.exports = async function handler(req, res) {
  if (req.method === 'GET') {
    res.status(200).json({ ok: true, service: 'kettle-and-co support agent', mode: process.env.LLM_ENABLED === '1' ? 'llm+deterministic' : 'deterministic' });
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (throttled(ip)) {
    res.status(429).json({ error: 'too_many_requests', message: 'That is a lot of questions at once. Try again in a minute.' });
    return;
  }
  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      res.status(400).json({ error: 'invalid_json' });
      return;
    }
  }
  const message = body && body.message;
  if (!message || typeof message !== 'string' || message.length > 1000) {
    res.status(400).json({ error: 'invalid_message' });
    return;
  }
  try {
    const result = respond({ message, history: body.history || {} });
    res.status(200).json(result);
  } catch (err) {
    // A crash in the agent must not look like an answer: say it failed and hand over.
    res.status(200).json({
      reply: 'Something went wrong on my side just now, so I have not answered your question. I am passing it to a person who will pick it up on this thread.',
      intent: 'error',
      citations: [],
      suggested_action: 'handover',
      escalation: { code: 'internal_error', label: 'Agent error', severity: 'normal', reasons: [{ code: 'internal_error', detail: String(err && err.message) }] },
      confidence: 0,
      evidence: [],
      order: null,
      trace: [{ tool: 'error', result: String(err && err.message) }],
      mode: 'deterministic'
    });
  }
};
