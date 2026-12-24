'use strict';

const log = document.getElementById('log');
const input = document.getElementById('input');
const composer = document.getElementById('composer');
const decisionBox = document.getElementById('decision');
const chips = document.getElementById('chips');

const SAMPLES = [
  'Where is my order KC-10490?',
  'My glass jars arrived broken, order KC-10501',
  'Can I return the skillet from KC-10512?',
  'I want a refund of 219 dollars on KC-10538',
  'track KC-10455',
  'My kettle caught fire and burnt my hand',
  'What is your return window?'
];

const history = { order_id: null };

for (const s of SAMPLES) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = s;
  b.addEventListener('click', () => send(s));
  chips.appendChild(b);
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function addMessage(who, text) {
  const row = el('div', 'msg ' + who);
  row.appendChild(el('div', 'who', who === 'user' ? 'Customer' : 'Agent'));
  row.appendChild(el('div', 'bubble', text));
  log.appendChild(row);
  log.scrollTop = log.scrollHeight;
  return row;
}

function renderDecision(r) {
  decisionBox.classList.remove('empty');
  decisionBox.textContent = '';

  const head = el('div', 'row');
  const badge = el('span', 'badge ' + (r.escalation ? 'handover' : 'answer'), r.escalation ? 'handover to a person' : 'answered');
  head.appendChild(badge);
  head.appendChild(el('span', 'muted', 'intent: ' + r.intent + ' · confidence ' + r.confidence));
  decisionBox.appendChild(head);

  if (r.escalation) {
    const box = el('div', 'reason');
    box.appendChild(el('strong', null, r.escalation.label));
    if (r.escalation.reasons && r.escalation.reasons.length > 1) {
      box.appendChild(el('span', 'muted', 'also: ' + r.escalation.reasons.slice(1).map((x) => x.label).join('; ')));
    }
    decisionBox.appendChild(box);
  }

  if (r.order) {
    const o = el('div', 'block');
    o.appendChild(el('h3', null, 'Order ' + r.order.id));
    o.appendChild(el('p', null, r.order.items.join(', ') + ' · ' + r.order.total + ' · ' + r.order.status));
    decisionBox.appendChild(o);
  }

  const ev = el('div', 'block');
  ev.appendChild(el('h3', null, 'Policy evidence'));
  if (!r.evidence.length) {
    ev.appendChild(el('p', 'muted', 'nothing in the policy set matched'));
  } else {
    for (const e of r.evidence) {
      const line = el('p');
      line.appendChild(el('span', 'code', e.id));
      line.appendChild(document.createTextNode(' ' + e.title + ' '));
      line.appendChild(el('span', 'muted', '(' + e.score + ')'));
      ev.appendChild(line);
    }
  }
  decisionBox.appendChild(ev);

  const tr = el('div', 'block');
  tr.appendChild(el('h3', null, 'Tool calls'));
  for (const t of r.trace) {
    const line = el('p');
    line.appendChild(el('span', 'code', t.tool));
    line.appendChild(document.createTextNode(' → ' + t.result));
    tr.appendChild(line);
  }
  decisionBox.appendChild(tr);
}

async function send(text) {
  const message = (text || input.value || '').trim();
  if (!message) return;
  input.value = '';
  addMessage('user', message);
  const pending = addMessage('agent', 'thinking…');
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message, history })
    });
    const data = await res.json();
    pending.querySelector('.bubble').textContent = data.reply;
    if (data.order && data.order.id) history.order_id = data.order.id;
    renderDecision(data);
  } catch (err) {
    pending.querySelector('.bubble').textContent =
      'I could not reach the agent just now, so nothing was answered. Please try again.';
  }
  log.scrollTop = log.scrollHeight;
}

composer.addEventListener('submit', (e) => {
  e.preventDefault();
  send();
});

addMessage('agent', 'Hi, this is Kettle & Co. support. Ask me about an order or one of our policies. If it is something I should not decide on my own, I will pass you to a person and say why.');

fetch('/api/chat')
  .then((r) => r.json())
  .then((d) => {
    const pill = document.getElementById('mode-pill');
    if (d && d.mode) pill.textContent = d.mode;
  })
  .catch(() => {});
