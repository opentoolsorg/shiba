---
title: Costs
description: Understand what you pay for when you use or host Shiba.
---

Shiba is free, open-source software. Running a workspace can still incur charges for hosting and the AI services it uses.

## If you use a team's workspace

The person who runs your installation chooses its hosting and model connections. Ask them which services are available and how usage is paid for.

There isn't a fixed price for every task. The model, task size, and time spent working can affect usage. Planning and automation-condition checks may incur usage before a workspace run is approved. A run-approval gate is not a guarantee of zero earlier model usage. Start with a small task when you're trying a new setup.

## If you run your own workspace

You pay your hosting and model providers for the services you configure. Review their current prices and set budgets or alerts where available. Shiba’s optional execution budget uses harness-reported costs and may have unreported runs; it is not a complete provider invoice or a hard cap on all account charges.

## Prepaid workspace credits

An installation can charge each workspace up front through Stripe. Set the Worker secrets `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`, then point a Stripe webhook for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`, `invoice.paid`, `customer.subscription.updated` and `customer.subscription.deleted` at `https://<host>/api/billing/stripe/webhook`. The last three carry plan subscriptions; without `invoice.paid`, a paid plan gets no monthly credits. `STRIPE_PORTAL_CONFIGURATION_ID` optionally picks a Billing Portal configuration. Use `sk_test_` keys to try it in Stripe test mode.

With both secrets set, **Analytics → Workspace credits** shows the balance and lets people add $5 to $500 at a time through Stripe Checkout or open the Billing Portal. Credits pay for computer time and for models the installation pays for. Runs on a person's own provider key, ChatGPT or Claude plan, or paired computer don't use model credits. When the balance reaches zero, approved runs don't start and running ones stop until someone adds credits. The spending limits still apply on top. Stripe keys and customer ids stay in the Worker and never reach the dashboard or a sandbox.

## Plans for team workspaces

A team workspace can start a 14-day trial with $5 of credits, once, with no card. Its owners and admins can then buy the Starter, Business or Scale plan. Each plan sets a people limit and adds that plan's credits for every paid month.

To sell plans, create one recurring monthly Stripe price for each plan. Set their ids as the Worker secrets `STRIPE_PRICE_STARTER`, `STRIPE_PRICE_BUSINESS` and `STRIPE_PRICE_SCALE`. A plan without a price id shows as not for sale. Subscribe the webhook to the events in the section above.

A workspace holds one open plan Checkout at a time. A second click reuses it, and a click for another plan ends the open one first. People change or cancel a paid plan in the Billing Portal.

## Client-owned model keys

Set `SHIBA_CLIENT_MODEL_KEYS_ONLY=1` when every customer brings their own model access. Shiba then refuses each model call that the deployment would pay for: at run intake, at sandbox egress, for team model turns and for the router classifier. People's own provider keys, team workspace model keys, plan subscriptions, custom endpoints and paired computers keep working. Runs on that access use credits for computer time only.

Like the emergency stop below, this setting does not stop the Workers AI features that run inside the Worker. The emergency stop section lists them.

## See where the money went

**Settings → Usage** and **Analytics** break spend down by person, employee, thread, automation and model over the last 7, 30 or 90 days. With prepaid credits on, the amounts are read from the credit ledger, so they add up to what left the balance. Spend recorded before this breakdown existed shows as "Not recorded". With credits off, your own page reads your retained runs instead: the model cost the harness reported plus computer time, the same way the spending limits count it.

In a team workspace, owners and admins see everyone's spend. Members see only their own, and only once credits are on, because a team's spend is read from its credit ledger.

## Spend alerts

Set `SHIBA_USAGE_ALERTS=1` to warn people before money runs out. When a workspace's prepaid credits pass 70% and then 90% used, its owners and admins get one alert per threshold. Adding credits, or a refund, starts the count again. A person who set a monthly limit under spending limits gets the same two alerts for that limit, once per month. Each alert gives what was used, the limit, and an estimated run-out date from the last seven days' spend.

Alerts appear in the dashboard's notifications and go to any Web Push, Slack or email endpoints the person registered for notifications. They change nothing: runs still stop only at zero credits or at a spending limit.

## Emergency stop for hosted models

Set `SHIBA_HOSTED_PROVIDER_KILL_SWITCH=1` to stop AI Gateway provider traffic, gateway-backed runs (refused before an approval is created), team model turns and the router classifier. People's own provider keys, plan subscriptions and paired computers keep working, so the switch stops the deployment's own spend rather than all inference. **Settings → Providers** tells people while the stop is on.

It does not stop Workers AI, which runs inside the Worker rather than through the gateway: chat replies and read-only specialist turns, note chat, session summaries, learning review, image generation, voice transcription, voice synthesis, and search embeddings keep working. Stop the deployment entirely if those must halt.

Credits are debited to a ledger when a run finishes, so clearing a task's history never refunds what it cost. Stripe refunds for a top-up remove the credits they reverse. A balance can go negative after a refund if the credits were already spent, and runs stay stopped until it is positive again. Setting `SHIBA_CREDITS_GATE_USER_FUNDED_RUNS=0` lets runs paid for by a plan subscription or a paired computer keep going at zero credits.

The [self-hosting guide](/docs/self-hosting/) covers setup. [Runtime costs and limits](/docs/runtime-limits/) lists the technical references for installation owners.
