# Kettle & Co. support agent

A customer support agent for an invented kitchenware store. It answers from the store's own policies, its order table and a live carrier status feed, and it hands the conversation to a person when the stakes are higher than it can stand behind. **Live demo:** https://kettle-and-co-support-agent.onrender.com (free instance, so the first request after a pause takes about a minute to wake).

Built for the AccioJob India AI Open, Round 2 (AI Engineer track, Build level). The store, its policies and its orders are invented for this build.

## What it does

A customer types a question. The agent:

1. **Classifies the intent** and pulls the order number out of the message if there is one.
2. **Calls tools**: `lookup_order` for the order record, `get_order_status` for the carrier feed, `search_policies` for the policy sections that match.
3. **Checks an escalation table** before it answers anything. Fifteen written reasons to hand over, each with the policy that justifies it.
4. **Answers only from evidence** it retrieved. Policy answers are extracted sentences from the policy text, not paraphrases, so the agent cannot state a rule the store never wrote.

The right-hand panel on the demo shows what it decided, why, which policy sections it used and every tool call it made. Nothing is hidden behind the chat bubble.

## Knowing when to stop

The interesting half of support is the part where the agent should not answer. `lib/policy.js` holds the list. It hands over when:

- the customer asks for a person, or is threatening, or mentions a chargeback, a lawyer, a regulator, or posting it publicly
- anything suggests injury, fire, smoke or a shock
- the card was used without the customer knowing, or a charge looks duplicated
- an item arrived damaged, missing or wrong (the policy sends these to the team, not the automated returns flow)
- the refund is above the $75 agent limit, or the order is past the 90 day refund limit
- the customer wants an exception to a published policy: outside the 30 day window, a used item, a final sale item
- the carrier status feed fails
- no order matches the number given
- nothing in the policy set actually answers the question, or two policies match equally well
- the same issue has already been raised on the same order

Every handover states its reason in the reply. The agent never promises an outcome it cannot approve; where a supervisor is needed it says so instead of agreeing.

## What it measured

`npm run eval` runs two sets through the same `respond()` the live endpoint uses.

| set | cases | handover decision | handover reason | answer facts | fully correct |
| --- | --- | --- | --- | --- | --- |
| `eval/cases.json` | 30 | 100% | 100% | 100% | 100% |
| `eval/holdout.json` | 12 | 100% | 100% | 100% | 100% |

Read that table with the history behind it, because the history is the honest part:

- The first set was written alongside the rules. 100% on it means the rules do what they say, nothing more.
- The second set was written **after** the code, in phrasings the rules had never seen. On its first run it scored **41.7% fully correct**, and found six real gaps: card fraud, a duplicate charge, a public-review threat, "wrong flat number" for an address change, "still coming today" with no order number, and a refund with no figure attached slipping past the $75 limit.
- I fixed those six in the rules. The set is now a regression suite, not a held-out one. Its 100% means those cases stay fixed, not that the agent generalises.

What this does not measure: accuracy against anyone else's questions. The hidden test set in the contest is exactly that, and this build has not seen it. The honest claim is that the escalation logic is explicit and tested, not that the agent is accurate in general.

## What broke while building it

- **The answer picked the wrong sentence.** Extractive scoring chose whichever sentence shared the most words with the question, so "what is your return window" answered with the exception clause and never the 30 day rule. Fixed by always leading with the section's first sentence, which is where the rule is stated, then adding the best-matching qualifier.

- **A named order was handed over instead of looked up.** "where is KC-10530" matched no intent pattern, so it fell through to "no policy answers this" and escalated, while the order record sat there with the answer. Fixed: an unrecognised message that names an order is treated as a status question.
- **A refund with no amount escaped the agent limit.** "I want my money back on KC-10538" has no figure to compare against $75, so the limit never fired. Fixed: an unstated refund is at least the order total, and the limit is checked against that.

## Limits

- The store, orders and carrier feed are invented. `getOrderStatus` deliberately fails for one order so the failure path can be seen: it reports that the feed is down and hands over rather than guessing a delivery date.
- The deployed build runs the deterministic engine. There is no model call in the live path, so the demo needs no API key and cannot invent a policy. An optional model layer that rewrites the grounded answer is the next step, not something this build claims.
- Single-turn with light memory: it remembers the last order number in the conversation and whether the issue is a repeat, nothing more.

## Run it

```bash
node server.js      # http://localhost:3000, no dependencies, no build step
npm run eval        # both eval sets, failures printed
```

`api/chat.js` is the same handler deployed as a serverless function.

## Layout

```
lib/knowledge.js  policy sections + BM25 retrieval and the coverage test
lib/tools.js      order lookup, carrier status (with a failure mode), date maths
lib/policy.js     the escalation table
lib/agent.js      intent, evidence gathering, answer composition
api/chat.js       serverless endpoint with a per-IP throttle
public/           the demo page
eval/             two eval sets and the runner
```
## Deploying it

The live demo runs on a Render free web service: start command `node server.js`, no build step, no environment variables. Render created it from this repository's public URL, and a service created that way does not poll for changes. After a push, the running demo stays on the old commit until someone deploys it: open the service, choose Manual Deploy, then Deploy latest commit, and check that the commit it shows is the one you pushed. A demo that answers is not proof that it is running the current code.
