/**
 * Workspace credits: `GET /api/billing` (balance and recent top-ups),
 * `POST /api/billing/checkout` (Stripe Checkout for a top-up),
 * `POST /api/billing/portal` (Stripe Billing Portal),
 * `POST /api/billing/plan/trial` and `POST /api/billing/plan/checkout`
 * (Shiba Cloud plans for team workspaces) and the signed
 * `POST /api/billing/stripe/webhook`.
 *
 * Credits belong to the paying user for personal work, or to a team
 * workspace when the request names one the caller belongs to. Both keys are
 * resolved server-side; nothing here trusts a client-supplied owner.
 */
import { isPaidWorkspacePlanId, isTeamWorkspaceId, type PaidWorkspacePlanId, isValidWorkspaceTopUpUsd, WORKSPACE_TOP_UP_MAX_USD, WORKSPACE_TOP_UP_MIN_USD } from "@shiba/shared";
import type { Env } from "./env.js";
import { audit } from "./audit.js";
import { isAuthorizedRequest } from "./request-auth.js";
import { resolveRunStoreTarget } from "./runs-routes.js";
import { rejectCrossOriginMutation, rejectNonJsonMutation } from "./dashboard-mutation.js";
import { getTeamWorkspaceMembership } from "./team-workspaces-store.js";
import { COLLAB_WORKSPACE_ID } from "./collaboration-store.js";
import { logStructured } from "./log.js";
import { personalBillingSubject, teamBillingSubject, type BillingSubject } from "./billing-subject.js";
import {
  closeTopUp, ensureBillingAccount, findTopUp, isWorkspaceBillingEnabled, readBillingAccount, readWorkspaceBilling, recordPendingTopUp, recordRefund, saveStripeCustomer,
  settleTopUp, stripeGet, stripePost, StripeRequestError, verifyStripeSignature,
} from "./workspace-billing.js";
import {
  applyPaidPlan, claimPlanCheckout, closePlanCheckout, fillFirstPaidPeriod, grantPlanCredits, hasLiveSubscription, monthlyGrantMicroUsd, planForPriceId, planPriceId,
  type PlanCheckoutClaim, planStatusFromStripe, readWorkspacePlan, releasePlanCheckout, savePlanCheckout, startWorkspaceTrial, subjectForSubscription,
  WorkspacePlanError,
} from "./workspace-plans.js";

export const STRIPE_WEBHOOK_PATH = "/api/billing/stripe/webhook";
const TOP_UP_KIND = "shiba_workspace_credits";
const PLAN_KIND = "shiba_workspace_plan";
const ROLES_WHO_BUY = new Set(["owner", "admin"]);

function billingError(error: unknown): Response {
  if (error instanceof StripeRequestError) {
    return Response.json({ error: "Stripe rejected the request.", code: error.code }, { status: 502 });
  }
  throw error;
}

/**
 * The subject this request bills to: a team workspace it must belong to (and
 * may pay for), otherwise the caller's own account.
 */
async function billingSubject(request: Request, env: Env, userId: string, purpose: "read" | "pay"): Promise<BillingSubject | Response> {
  const requested = new URL(request.url).searchParams.get("workspace") ?? request.headers.get("X-Shiba-Workspace");
  if (requested !== null && requested !== COLLAB_WORKSPACE_ID) {
    if (!isTeamWorkspaceId(requested)) return Response.json({ error: "Unknown workspace." }, { status: 404 });
    const membership = await getTeamWorkspaceMembership(env, requested, userId);
    if (membership === null) return Response.json({ error: "You are not a member of this workspace." }, { status: 403 });
    if (purpose === "pay" && !ROLES_WHO_BUY.has(membership.role)) {
      return Response.json({ error: "Only a workspace owner or admin can add credits for it." }, { status: 403 });
    }
    return teamBillingSubject(requested);
  }
  return personalBillingSubject(userId);
}

export async function handleWorkspaceBilling(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname === STRIPE_WEBHOOK_PATH) return handleStripeWebhook(request, env);
  const route = url.pathname === "/api/billing" ? "status"
    : url.pathname === "/api/billing/checkout" ? "checkout"
    : url.pathname === "/api/billing/portal" ? "portal"
    : url.pathname === "/api/billing/plan/trial" ? "trial"
    : url.pathname === "/api/billing/plan/checkout" ? "plan" : null;
  if (route === null) return null;
  if (!(await isAuthorizedRequest(request, env))) return Response.json({ error: "Authentication required." }, { status: 401 });
  if (request.method !== (route === "status" ? "GET" : "POST")) return Response.json({ error: "Method not allowed." }, { status: 405 });
  if (route !== "status") {
    const rejected = rejectCrossOriginMutation(request) ?? rejectNonJsonMutation(request);
    if (rejected) return rejected;
  }
  const resolved = await resolveRunStoreTarget(request, env, url);
  if ("error" in resolved) return resolved.error;
  const subject = await billingSubject(request, env, resolved.userId, route === "status" ? "read" : "pay");
  if (subject instanceof Response) return subject;

  if (route === "status") {
    return Response.json({ billing: await readWorkspaceBilling(env, subject.key, Date.now()) });
  }
  if (!isWorkspaceBillingEnabled(env)) return Response.json({ error: "Billing is not configured on this deployment." }, { status: 503 });
  const returnUrl = subject.scope === "team" ? `${url.origin}/settings/?section=team&teamTab=settings` : `${url.origin}/analytics`;
  if ((route === "trial" || route === "plan") && subject.scope !== "team") {
    return Response.json({ error: "Plans are for team workspaces. Choose a workspace first." }, { status: 400 });
  }
  const account = await ensureBillingAccount(env.AGENT_AUDIT, subject.key, Date.now());

  if (route === "trial") {
    try {
      const plan = await startWorkspaceTrial(env.AGENT_AUDIT, subject.key);
      await audit(env, { principal: resolved.userId, tool: "billing.plan.trial", argsHash: await hashOf(subject.key), outcome: "ok" }).catch(() => undefined);
      return Response.json({ plan });
    } catch (error) {
      if (error instanceof WorkspacePlanError) return Response.json({ error: error.message }, { status: error.status });
      throw error;
    }
  }

  if (route === "plan") {
    const input = await request.json().catch(() => null) as { plan?: unknown } | null;
    if (!isPaidWorkspacePlanId(input?.plan)) return Response.json({ error: "Choose the starter, business or scale plan." }, { status: 400 });
    const price = planPriceId(env, input.plan);
    if (price === null) return Response.json({ error: "This plan is not for sale on this deployment yet." }, { status: 503 });
    // A second subscription would bill twice; plan changes go through the Billing Portal.
    if (await hasLiveSubscription(env.AGENT_AUDIT, subject.key)) {
      return Response.json({ error: "This workspace already has a paid plan. Change it in Manage billing." }, { status: 409 });
    }
    const claim = await openPlanCheckoutClaim(env, subject.key, input.plan);
    if (claim instanceof Response) return claim;
    if (claim.kind === "open") return Response.json({ url: claim.url });
    let session: { id: string; url: string };
    try {
      const customer = await ensureStripeCustomer(env, subject.key, account);
      await expireUntrackedPlanSessions(env, customer);
      const metadata = { kind: PLAN_KIND, shiba_subject: subject.key, shiba_plan: input.plan };
      session = await stripePost<{ id: string; url: string }>(env, "checkout/sessions", {
        mode: "subscription",
        customer,
        line_items: [{ quantity: 1, price }],
        metadata,
        subscription_data: { metadata },
        expires_at: Math.floor(claim.expiresAt / 1000),
        success_url: `${returnUrl}&billing=success`,
        cancel_url: `${returnUrl}&billing=cancelled`,
      }, `shiba-plan-checkout-${claim.claimId}`);
    } catch (error) {
      await releasePlanCheckout(env.AGENT_AUDIT, subject.key, claim.claimId);
      return billingError(error);
    }
    // The session exists at Stripe now. If this request cannot record it, end it
    // before the claim goes, so the workspace never holds an untracked session.
    let saved: boolean;
    try {
      saved = await savePlanCheckout(env.AGENT_AUDIT, subject.key, claim.claimId, { id: session.id, url: session.url, expiresAt: claim.expiresAt });
    } catch (error) {
      // Keep the claim when Stripe did not confirm the expiry: it lapses on its
      // own, and the next claim ends any open plan session before it opens one.
      if (await expirePlanSession(env, session.id)) {
        await releasePlanCheckout(env.AGENT_AUDIT, subject.key, claim.claimId).catch(() => undefined);
      }
      throw error;
    }
    if (!saved) {
      await expirePlanSession(env, session.id);
      return Response.json({ error: PLAN_CHECKOUT_BUSY }, { status: 409 });
    }
    return Response.json({ url: session.url });
  }

  if (route === "portal") {
    if (!account.stripe_customer_id) return Response.json({ error: "Add credits once before managing billing." }, { status: 409 });
    try {
      const portal = await stripePost<{ url: string }>(env, "billing_portal/sessions", {
        customer: account.stripe_customer_id, return_url: returnUrl,
        ...(env.STRIPE_PORTAL_CONFIGURATION_ID?.trim() ? { configuration: env.STRIPE_PORTAL_CONFIGURATION_ID.trim() } : {}),
      });
      return Response.json({ url: portal.url });
    } catch (error) {
      return billingError(error);
    }
  }

  const input = await request.json().catch(() => null) as { amountUsd?: unknown } | null;
  if (!isValidWorkspaceTopUpUsd(input?.amountUsd)) {
    return Response.json({ error: `Top-ups are whole dollars from $${WORKSPACE_TOP_UP_MIN_USD} to $${WORKSPACE_TOP_UP_MAX_USD}.` }, { status: 400 });
  }
  const amountUsd = input.amountUsd;
  const publicId = `top_${crypto.randomUUID().replaceAll("-", "")}`;
  try {
    const customer = await ensureStripeCustomer(env, subject.key, account);
    const metadata = { kind: TOP_UP_KIND, shiba_subject: subject.key, shiba_topup: publicId };
    const session = await stripePost<{ id: string; url: string }>(env, "checkout/sessions", {
      mode: "payment",
      customer,
      line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: amountUsd * 100, product_data: { name: "Shiba workspace credits" } } }],
      metadata,
      payment_intent_data: { metadata },
      success_url: `${returnUrl}${returnUrl.includes("?") ? "&" : "?"}billing=success`,
      cancel_url: `${returnUrl}${returnUrl.includes("?") ? "&" : "?"}billing=cancelled`,
    });
    await recordPendingTopUp(env.AGENT_AUDIT, { publicId, sessionId: session.id, subject: subject.key, amountMicroUsd: amountUsd * 1_000_000 });
    return Response.json({ url: session.url });
  } catch (error) {
    return billingError(error);
  }
}

const PLAN_CHECKOUT_BUSY = "A plan checkout is already starting for this workspace. Try again in a minute.";

/**
 * The organization's one plan Checkout. The same plan reuses the open session.
 * Another plan ends the open session at Stripe first, so the workspace never
 * holds two sessions that could each start a subscription.
 */
async function openPlanCheckoutClaim(env: Env, subject: string, plan: PaidWorkspacePlanId): Promise<Exclude<PlanCheckoutClaim, { kind: "busy" }> | Response> {
  const claim = await claimPlanCheckout(env.AGENT_AUDIT, subject, plan);
  if (claim.kind === "busy") return Response.json({ error: PLAN_CHECKOUT_BUSY }, { status: 409 });
  if (claim.kind !== "open" || claim.plan === plan) return claim;
  try {
    await stripePost(env, `checkout/sessions/${encodeURIComponent(claim.sessionId)}/expire`, {});
  } catch (error) {
    if (error instanceof StripeRequestError) {
      return Response.json({ error: `A checkout for the ${claim.plan} plan is still open. Finish it or wait 30 minutes.` }, { status: 409 });
    }
    throw error;
  }
  await closePlanCheckout(env.AGENT_AUDIT, subject, claim.sessionId);
  const next = await claimPlanCheckout(env.AGENT_AUDIT, subject, plan);
  return next.kind === "claimed" ? next : Response.json({ error: PLAN_CHECKOUT_BUSY }, { status: 409 });
}

/**
 * This request holds the workspace's claim and no session is recorded, so any
 * open plan session at Stripe is one that an earlier request lost, for example
 * when Stripe's answer never arrived. End it before opening another.
 */
async function expireUntrackedPlanSessions(env: Env, customer: string): Promise<void> {
  const open = await stripeGet<{ data?: { id?: unknown; metadata?: { kind?: unknown } | null }[] }>(env, "checkout/sessions", {
    customer, status: "open", limit: "20",
  });
  for (const session of open.data ?? []) {
    if (typeof session.id === "string" && session.metadata?.kind === PLAN_KIND) {
      await stripePost(env, `checkout/sessions/${encodeURIComponent(session.id)}/expire`, {});
    }
  }
}

/** Ends a plan session that this Worker could not record. Returns false when Stripe did not confirm it. */
async function expirePlanSession(env: Env, sessionId: string): Promise<boolean> {
  try {
    await stripePost(env, `checkout/sessions/${encodeURIComponent(sessionId)}/expire`, {});
    return true;
  } catch (error) {
    logStructured("error", { event: "billing.plan_session_not_expired", detail: `session=${sessionId} reason=${error instanceof StripeRequestError ? error.code : "error"}` });
    return false;
  }
}

/** The subject's Stripe customer, created once with an idempotency key. */
async function ensureStripeCustomer(env: Env, subject: string, account: { stripe_customer_id: string | null; created_at: number }): Promise<string> {
  if (account.stripe_customer_id) return account.stripe_customer_id;
  const created = await stripePost<{ id: string }>(env, "customers", { metadata: { shiba_subject: subject } }, `shiba-customer-${account.created_at}-${subject}`.slice(0, 255));
  await saveStripeCustomer(env.AGENT_AUDIT, subject, created.id);
  return (await ensureBillingAccount(env.AGENT_AUDIT, subject, Date.now())).stripe_customer_id ?? created.id;
}

interface CheckoutSessionObject {
  id?: unknown;
  mode?: unknown;
  subscription?: unknown;
  customer?: unknown;
  amount_total?: unknown;
  payment_status?: unknown;
  payment_intent?: unknown;
  metadata?: { kind?: unknown; shiba_subject?: unknown; shiba_topup?: unknown; shiba_plan?: unknown } | null;
}

interface RefundChargeObject {
  payment_intent?: unknown;
  amount_refunded?: unknown;
  refunds?: { data?: { id?: unknown; amount?: unknown }[] } | null;
}

/**
 * A paid session with no matching row means the Worker's write was lost. The
 * credits still belong to someone, so record them from the signed event and
 * reconcile, as long as it names a subject the Worker itself wrote. Anything
 * else is logged and answered non-2xx so it reaches Stripe's retries.
 */
async function reconcilePaidSession(env: Env, session: CheckoutSessionObject, sessionId: string, amountMicroUsd: number, paymentIntentId: string | null): Promise<boolean> {
  const subject = session.metadata?.shiba_subject;
  if (typeof subject !== "string" || subject.trim() === "") {
    logStructured("error", { event: "billing.unmatched_paid_session", detail: `session=${sessionId} reason=missing_subject` });
    return false;
  }
  // Signed metadata alone proves nothing: the session must belong to the
  // customer this Worker already recorded for that subject, or it is not ours.
  const account = await readBillingAccount(env.AGENT_AUDIT, subject.slice(0, 256));
  if (account === null || account.stripe_customer_id === null || typeof session.customer !== "string" || session.customer !== account.stripe_customer_id) {
    logStructured("error", { event: "billing.unmatched_paid_session", detail: `session=${sessionId} reason=foreign_customer` });
    return false;
  }
  const publicId = typeof session.metadata?.shiba_topup === "string" ? session.metadata.shiba_topup : `top_${crypto.randomUUID().replaceAll("-", "")}`;
  await recordPendingTopUp(env.AGENT_AUDIT, { publicId, sessionId, subject: subject.slice(0, 256), amountMicroUsd });
  const settled = await settleTopUp(env.AGENT_AUDIT, { sessionId, subject, amountMicroUsd, paymentIntentId });
  logStructured("warn", { event: "billing.reconciled_paid_session", detail: `session=${sessionId} settled=${String(settled)}` });
  await audit(env, { principal: "stripe", tool: "billing.topup.reconciled", argsHash: await hashOf(sessionId), outcome: settled ? "ok" : "skipped" }).catch(() => undefined);
  return settled;
}

async function hashOf(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function handleStripeWebhook(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") return Response.json({ error: "Method not allowed." }, { status: 405 });
  if (!isWorkspaceBillingEnabled(env)) return Response.json({ error: "Billing is not configured on this deployment." }, { status: 503 });
  const payload = await request.text();
  if (!(await verifyStripeSignature(payload, request.headers.get("stripe-signature"), env.STRIPE_WEBHOOK_SECRET!.trim()))) {
    return Response.json({ error: "Invalid Stripe signature." }, { status: 400 });
  }
  const event = JSON.parse(payload) as { id?: string; type?: string; created?: number; data?: { object?: CheckoutSessionObject & RefundChargeObject } };
  const object = event.data?.object ?? {};
  if (event.type === "charge.refunded") return handleRefund(env, object);
  const eventAt = seconds(event.created);
  if (event.type === "invoice.paid") return handlePlanInvoice(env, object as InvoiceObject, eventAt);
  if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
    return handleSubscriptionChange(env, object as SubscriptionObject, event.type === "customer.subscription.deleted", eventAt);
  }

  const session = object as CheckoutSessionObject;
  if (typeof session.id !== "string") return Response.json({ received: true, ignored: true });
  if (session.metadata?.kind === PLAN_KIND) return handlePlanCheckout(env, { ...session, id: session.id }, event.type, eventAt);
  // Any other Checkout traffic on this Stripe account is not ours: acknowledge
  // it so Stripe neither retries nor disables the endpoint.
  if (session.metadata?.kind !== TOP_UP_KIND) return Response.json({ received: true, ignored: true });
  const paid = event.type === "checkout.session.async_payment_succeeded" ||
    (event.type === "checkout.session.completed" && session.payment_status === "paid");
  if (!paid) {
    if (event.type === "checkout.session.async_payment_failed" || event.type === "checkout.session.expired") {
      const known = await findTopUp(env.AGENT_AUDIT, { sessionId: session.id });
      if (known !== null) await closeTopUp(env.AGENT_AUDIT, { sessionId: session.id, subject: known.subject, status: event.type === "checkout.session.expired" ? "expired" : "failed" });
    }
    return Response.json({ received: true });
  }
  if (typeof session.amount_total !== "number") {
    logStructured("error", { event: "billing.unmatched_paid_session", detail: `session=${session.id} reason=missing_amount` });
    return Response.json({ error: "Paid session has no amount." }, { status: 500 });
  }
  const amountMicroUsd = session.amount_total * 10_000;
  const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : null;
  const known = await findTopUp(env.AGENT_AUDIT, { sessionId: session.id });
  if (known !== null) {
    const settled = await settleTopUp(env.AGENT_AUDIT, { sessionId: session.id, subject: known.subject, amountMicroUsd: known.amountMicroUsd, paymentIntentId });
    return Response.json({ received: true, settled });
  }
  const reconciled = await reconcilePaidSession(env, session, session.id, amountMicroUsd, paymentIntentId);
  return reconciled ? Response.json({ received: true, settled: true, reconciled: true })
    : Response.json({ error: "Payment could not be matched to a workspace." }, { status: 500 });
}

/**
 * A refund removes the credits it reverses. Stripe's `amount_refunded` is the
 * running total for the payment, so partials in any order and redeliveries all
 * reconcile to the same total. A refund for a payment this Worker never
 * recorded is someone else's Stripe traffic: acknowledge it so Stripe neither
 * retries nor disables the endpoint.
 */
async function handleRefund(env: Env, charge: RefundChargeObject): Promise<Response> {
  const paymentIntentId = typeof charge.payment_intent === "string" ? charge.payment_intent : null;
  const topUp = paymentIntentId === null ? null : await findTopUp(env.AGENT_AUDIT, { paymentIntentId });
  if (topUp === null || paymentIntentId === null) return Response.json({ received: true, ignored: true });
  const refundedCents = typeof charge.amount_refunded === "number" ? charge.amount_refunded
    : typeof charge.refunds?.data?.[0]?.amount === "number" ? charge.refunds.data[0].amount : null;
  if (refundedCents === null || refundedCents <= 0) {
    logStructured("error", { event: "billing.unmatched_refund", detail: `payment=${paymentIntentId} reason=missing_amount` });
    return Response.json({ error: "Refund has no amount." }, { status: 500 });
  }
  const removedMicroUsd = await recordRefund(env.AGENT_AUDIT, { subject: topUp.subject, paymentIntentId, refundedSoFarMicroUsd: refundedCents * 10_000 });
  logStructured("info", { event: "billing.refund_recorded", detail: `payment=${paymentIntentId} removed=${String(removedMicroUsd)}` });
  return Response.json({ received: true, removedMicroUsd });
}

interface StripeMetadata { kind?: unknown; shiba_subject?: unknown; shiba_plan?: unknown }
interface InvoiceLine {
  period?: { start?: unknown; end?: unknown } | null;
  price?: { id?: unknown } | null;
  pricing?: { price_details?: { price?: unknown } | null } | null;
}
interface InvoiceObject {
  id?: unknown;
  customer?: unknown;
  billing_reason?: unknown;
  subscription?: unknown;
  subscription_details?: { metadata?: StripeMetadata | null } | null;
  parent?: { subscription_details?: { subscription?: unknown; metadata?: StripeMetadata | null } | null } | null;
  lines?: { data?: InvoiceLine[] } | null;
}
interface SubscriptionObject {
  id?: unknown;
  customer?: unknown;
  status?: unknown;
  current_period_end?: unknown;
  metadata?: StripeMetadata | null;
  items?: { data?: { price?: { id?: unknown } | null; current_period_end?: unknown }[] } | null;
}

/**
 * The subject an event names is ours only when the event's customer is the
 * one this Worker recorded for that subject, as for top-ups.
 */
async function ownedSubject(env: Env, subject: unknown, customer: unknown): Promise<string | null> {
  if (typeof subject !== "string" || !subject.startsWith("team:")) return null;
  const account = await readBillingAccount(env.AGENT_AUDIT, subject.slice(0, 256));
  return account !== null && account.stripe_customer_id !== null && customer === account.stripe_customer_id ? account.owner : null;
}

/**
 * A finished subscription Checkout links the subscription to the workspace;
 * credits come with the paid invoice. A finished or expired session also
 * frees the workspace's one open plan Checkout.
 */
async function handlePlanCheckout(env: Env, session: CheckoutSessionObject & { id: string }, type: string | undefined, eventAt: number | null): Promise<Response> {
  const finished = type === "checkout.session.completed" || type === "checkout.session.expired";
  if (!finished) return Response.json({ received: true });
  const subject = await ownedSubject(env, session.metadata?.shiba_subject, session.customer);
  if (type === "checkout.session.expired") {
    if (subject !== null) await closePlanCheckout(env.AGENT_AUDIT, subject, session.id);
    return Response.json({ received: true });
  }
  if (session.mode !== "subscription" || typeof session.subscription !== "string") return Response.json({ received: true });
  const plan = session.metadata?.shiba_plan;
  if (subject === null || !isPaidWorkspacePlanId(plan)) {
    logStructured("error", { event: "billing.unmatched_plan_checkout", detail: "reason=foreign_customer_or_plan" });
    return Response.json({ received: true, ignored: true });
  }
  // No period here: the store keeps one that this subscription's invoice already
  // set, and clears a trial's end so the first invoice can fill the paid one.
  const applied = await applyPaidPlan(env.AGENT_AUDIT, { subject, plan, subscriptionId: session.subscription, status: "active", periodEnd: null, eventAt });
  if (!applied) logStructured("warn", { event: "billing.plan_event_skipped", detail: `session=${session.id} reason=stale_or_second_subscription` });
  await closePlanCheckout(env.AGENT_AUDIT, subject, session.id);
  return Response.json({ received: true, plan, applied });
}

function seconds(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value * 1000 : null;
}

/** Each paid subscription invoice grants that period's credits, once. */
async function handlePlanInvoice(env: Env, invoice: InvoiceObject, eventAt: number | null): Promise<Response> {
  const details = invoice.parent?.subscription_details;
  const subscriptionId = typeof invoice.subscription === "string" ? invoice.subscription
    : typeof details?.subscription === "string" ? details.subscription : null;
  if (subscriptionId === null) return Response.json({ received: true, ignored: true });
  const metadata = details?.metadata ?? invoice.subscription_details?.metadata ?? null;
  const recorded = await subjectForSubscription(env.AGENT_AUDIT, subscriptionId);
  const subject = await ownedSubject(env, recorded ?? (metadata?.kind === PLAN_KIND ? metadata.shiba_subject : null), invoice.customer);
  if (subject === null) return Response.json({ received: true, ignored: true });
  const line = invoice.lines?.data?.find((item) => planForPriceId(env, item.pricing?.price_details?.price ?? item.price?.id) !== null);
  const plan = line ? planForPriceId(env, line.pricing?.price_details?.price ?? line.price?.id) : null;
  const periodStart = seconds(line?.period?.start);
  if (plan === null || periodStart === null) {
    logStructured("error", { event: "billing.unmatched_plan_invoice", detail: `subscription=${subscriptionId} reason=unknown_price_or_period` });
    return Response.json({ error: "Paid invoice has no known plan price." }, { status: 500 });
  }
  // A new or renewed month sets the paid period. A proration invoice can list
  // the old price first, so it never sets the plan. A late or redelivered
  // invoice is older than the stored event and changes nothing.
  if (invoice.billing_reason === "subscription_create" || invoice.billing_reason === "subscription_cycle") {
    const periodEnd = seconds(line?.period?.end);
    await applyPaidPlan(env.AGENT_AUDIT, { subject, plan, subscriptionId, status: "active", periodEnd, eventAt });
    if (invoice.billing_reason === "subscription_create" && periodEnd !== null) {
      await fillFirstPaidPeriod(env.AGENT_AUDIT, { subject, subscriptionId, periodEnd });
    }
  }
  // Only a new or renewed month grants credits; a mid-month plan change bills a proration, not a month.
  if (invoice.billing_reason !== "subscription_create" && invoice.billing_reason !== "subscription_cycle") {
    return Response.json({ received: true, granted: false });
  }
  const granted = await grantPlanCredits(env.AGENT_AUDIT, {
    subject, periodKey: `${subscriptionId}:${periodStart}`, planId: plan, amountMicroUsd: monthlyGrantMicroUsd(plan),
  });
  logStructured("info", { event: "billing.plan_credits", detail: `subscription=${subscriptionId} granted=${String(granted)}` });
  return Response.json({ received: true, granted });
}

/** Plan changes and cancellations made in the Billing Portal follow the subscription. */
async function handleSubscriptionChange(env: Env, subscription: SubscriptionObject, deleted: boolean, eventAt: number | null): Promise<Response> {
  if (typeof subscription.id !== "string") return Response.json({ received: true, ignored: true });
  const recorded = await subjectForSubscription(env.AGENT_AUDIT, subscription.id);
  const subject = recorded === null ? null : await ownedSubject(env, recorded, subscription.customer);
  if (subject === null) return Response.json({ received: true, ignored: true });
  const status = deleted ? "canceled" : planStatusFromStripe(subscription.status);
  const item = subscription.items?.data?.find((entry) => planForPriceId(env, entry.price?.id) !== null);
  const known = await readWorkspacePlan(env.AGENT_AUDIT, subject);
  const plan = planForPriceId(env, item?.price?.id) ?? (known !== null && isPaidWorkspacePlanId(known.plan) ? known.plan : null);
  if (status === null || plan === null) return Response.json({ received: true, ignored: true });
  await applyPaidPlan(env.AGENT_AUDIT, {
    subject, plan, subscriptionId: subscription.id, status,
    periodEnd: seconds(item?.current_period_end) ?? seconds(subscription.current_period_end),
    eventAt,
  });
  return Response.json({ received: true, plan, status });
}
