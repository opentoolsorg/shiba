---
title: Costs
description: See what you pay for when you use or host Shiba, set spending limits, sell prepaid credits, and stop model spend in an emergency.
---

Shiba is free, open-source software. You still pay for the hosting and the AI models that it uses.

## What you pay for

| You are | Who sends the bill |
| --- | --- |
| A member of someone else's installation | Ask the person who runs it. They choose the hosting, the models and how people pay. |
| A host with your own installation | Your hosting and model providers. Check their prices, and set budgets or alerts with them. |

There is no fixed price for a task. The model, the size of the task and the working time all change the cost. Start with a small task when you try a new setup.

An approval does not mean that nothing was spent before it. Planning and automation checks can use a model before you approve the run.

## Set a spending limit

In your personal workspace, open **Analytics** and find **Spending limits**. Choose **Change** to set the most to spend for each day, each month or each run. Then choose what happens at the limit:

- **Stop it** stops the run.
- **Pause it and ask me first** waits for your approval.

A new day or month starts at midnight UTC.

> **Warning.** A spending limit uses the model cost that each run reports, plus an estimate for computer time. A run can fail to report its cost. The limit is not a full bill and does not cap your provider account.

## Plans for team workspaces

If your host turned on billing, this section applies to you. Shiba's own hosted service does not sell plans yet. The prices on the [pricing page](/pricing/) are planned.

A team workspace can start a 14-day trial with $5 of credits, once, with no card. Its owners and admins can then buy the Starter ($49 a month), Business ($99) or Scale ($299) plan. Each plan sets a people limit and adds that plan's credits for every paid month.

To sell plans, create one recurring monthly Stripe price for each plan. Set their ids as the Worker secrets `STRIPE_PRICE_STARTER`, `STRIPE_PRICE_BUSINESS` and `STRIPE_PRICE_SCALE`. The price in Stripe must be the same as the price here. A plan without a price id shows as not for sale. Then select the plan events for the webhook, as in [Turn on credits](#turn-on-credits).

When a price changes, move each subscription to the new Stripe price first. Then set the new price id. A renewal on a price id that is not set adds no credits.

A workspace holds one open plan Checkout at a time. A second click reuses it, and a click for another plan ends the open one first. People change or cancel a paid plan in the Billing Portal.

## Client-owned model keys

Set `SHIBA_CLIENT_MODEL_KEYS_ONLY=1` when every customer brings their own model access. Shiba then refuses each model call that the deployment would pay for: at run intake, at sandbox egress, for team model turns and for the router classifier. People's own provider keys, team workspace model keys, plan subscriptions, custom endpoints and paired computers keep working. Runs on that access use credits for computer time only.

> **Do not put customers who must stay apart in one installation.** Shiba does not isolate different customers from each other there. See [Security](/docs/security/#before-you-go-live).

Like the emergency stop below, this setting does not stop the Workers AI features that run inside the Worker. The emergency stop section lists them.

## See where the money went

**Settings → AI and spending** shows the spend for the last 7, 30 or 90 days. It splits the spend by person, employee, thread, automation and model. In your personal workspace, **Analytics** shows the same.

- **With prepaid credits on**, the amounts come from the credit ledger, so they match what left the balance. Older spend without details shows as "Not recorded".
- **With prepaid credits off**, your personal page uses your saved runs. A team workspace shows no spend.

In a team workspace, owners and admins see all spend. Members see only their own.

## Prepaid workspace credits

This is off until a host sets it up. A host can ask each workspace to pay in advance through Stripe. Credits pay for computer time, and for models that the installation pays for.

### Add credits

1. Open **Settings → AI and spending** and find **Workspace credits**.
2. Choose an amount from $5 to $500, in whole dollars.
3. Pay in Stripe Checkout.

**Manage billing** opens the Stripe billing page after your first payment. In a team workspace, only owners and admins can add credits or manage billing.

### What happens at zero

When the balance reaches zero, new runs do not start and running ones stop. This includes runs that use your own provider key, a ChatGPT or Claude plan, or a paired computer. Those runs do not use credits for the model, but they still stop. A host can [change this for plans and paired computers](#turn-on-credits).

Your spending limits still apply when you have credits.

Shiba takes credits when a run finishes. If you clear the history of a task, you do not get its credits back. A Stripe refund removes the credits that it paid for. The balance can then go below zero, and runs stay stopped until it is above zero again.

### Turn on credits

This part is for hosts.

1. Set the Worker secrets `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. Use an `sk_test_` key to try it in Stripe test mode.
2. In Stripe, add a webhook to `https://<host>/api/billing/stripe/webhook`.
3. Select these events for the webhook:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   - `checkout.session.expired`
   - `charge.refunded`
   - `invoice.paid`, `customer.subscription.updated` and `customer.subscription.deleted`, if you sell plans

> **Warning.** Do not leave out `charge.refunded`. Without it, a refunded customer keeps the credits. If you sell plans, do not leave out `invoice.paid`. Without it, a paid plan gets no monthly credits.

| Optional setting | What it does |
| --- | --- |
| `STRIPE_PORTAL_CONFIGURATION_ID` | Chooses a Stripe Billing Portal configuration. |
| `SHIBA_CREDITS_GATE_USER_FUNDED_RUNS=0` | At zero credits, lets runs continue on a ChatGPT or Claude plan or a paired computer. Runs on a person's own provider key still stop. |

Stripe keys and customer IDs stay in the Worker. The dashboard and the computers that run tasks never receive them.

> **Team workspaces can start a trial.** When credits are on, an owner or admin of a team workspace can start a 14-day trial. It adds $5 of credits, once for each workspace, and your installation pays for that usage. It also limits the workspace to three people, and the limit stays after the trial ends. To sell paid plans, see [Plans for team workspaces](#plans-for-team-workspaces).

## Spend alerts

A host can set `SHIBA_USAGE_ALERTS=1` to warn people before the money runs out. It is off by default.

| What runs out | Who gets the alert | When |
| --- | --- | --- |
| Prepaid credits | The owners and admins of a team workspace, or you for your own credits | At 70% and 90% used. A payment or a refund starts the count again. |
| A monthly spending limit | The person who set it | At 70% and 90% used, once each month. |

An alert shows what was used and the limit. It estimates the run-out date from the last seven days, when there was spend.

Alerts appear in the dashboard notifications. They also go to the browser push, Slack or email addresses that the person added for notifications. An alert does not stop a run.

## Emergency stop for hosted models

A host can set `SHIBA_HOSTED_PROVIDER_KILL_SWITCH=1` to stop the model spend of the installation. **Settings → Providers** tells people while the stop is on.

| Stops | Keeps working |
| --- | --- |
| Model traffic through AI Gateway | A person's own provider key |
| Runs that use the gateway, before an approval is created | ChatGPT and Claude plans |
| Team model replies | Paired computers |
| The model that routes messages in rooms | Workers AI features |
| AI employee chat in team workspaces | |

> **Warning.** The switch does not stop Workers AI, which can still cost money. Chat replies, note chat, summaries, image generation, voice and search indexing keep working. To stop those too, stop the whole deployment.

## Related

- [Runtime costs and limits](/docs/runtime-limits/)
- [Self-host Shiba](/docs/self-hosting/)
- [Settings](/docs/settings/)
