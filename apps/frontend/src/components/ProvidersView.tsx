import type { AcpProviderCard, AcpProvidersSnapshot } from "@shiba/shared";
import { ChevronDown, ExternalLink, MoreHorizontal } from "lucide-react";
import { type JSX, type ReactNode, type Ref, useCallback, useEffect, useId, useRef, useState } from "react";
import { desktopCanSignInClaude } from "../desktop-provider";
import { connectedTaskDefault, describeProviderRoute } from "../supported-task-routes";
import { CustomEndpointsCard } from "./CustomEndpointsCard";
import { LoadErrorState } from "./LoadErrorState";
import { ConnectionsCard } from "./ModelRoutingSection";
import { ProviderLogo } from "./ProviderLogo";
import { providerPhaseLabel } from "./provider-phase";
import { EmptyState } from "./surface";
import { ToneChip } from "./ToneChip";
import { confirmAction } from "./ui/ConfirmDialog";
import { MainCard, type Scope } from "./ui/ContextPanel";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "./ui/Menu";
import { ViewHeader } from "./ui/ViewChrome";

type CardAction =
  | "oauth"
  | "setup-token"
  | "api-key"
  | "verify"
  | "test"
  | "disconnect"
  | "default";

const SHIBA_OAUTH_CALLBACK_MESSAGE = "shiba-oauth-callback";

function isProviderLoopbackCallback(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" || parsed.hostname !== "127.0.0.1") return false;
    if (parsed.pathname !== "/callback" && parsed.pathname !== "/auth/callback") return false;
    return (
      parsed.port === "51121" ||
      parsed.port === "56121" ||
      parsed.port === "" ||
      parsed.pathname === "/auth/callback"
    );
  } catch {
    return false;
  }
}

function actionLabel(
  busy: boolean,
  action: CardAction | null,
  expected: CardAction,
  idle: string,
  active: string,
): string {
  return busy && action === expected ? active : idle;
}

const FOCUS =
  "focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";
const BUTTON_BASE = `inline-flex min-h-9 touch:min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
const PRIMARY = `${BUTTON_BASE} bg-(--primary) text-(--primary-text) hover:brightness-110`;
const SECONDARY = `${BUTTON_BASE} border border-(--border-1) bg-(--card) text-(--fg) hover:bg-(--secondary)`;
const ICON_BUTTON = `inline-flex size-9 touch:size-11 shrink-0 items-center justify-center rounded-md text-(--icon-muted) transition-colors hover:bg-(--secondary) hover:text-(--fg) ${FOCUS}`;
const CARD = "rounded-lg border border-(--border-1) bg-(--card)";
const FIELD_LABEL = "block text-[13px] font-medium text-(--fg)";
const FIELD_HINT = "mt-1 text-[12px] leading-5 text-(--muted-foreground-2)";
const INPUT = `mt-1.5 block w-full rounded-md border border-(--border-2) bg-(--card) px-3 py-2 text-base text-(--fg) placeholder:text-(--muted-foreground-3) aria-invalid:border-(--destructive) disabled:opacity-60 sm:text-sm ${FOCUS}`;
const SECTION_TITLE = "text-sm font-semibold text-(--fg)";
const SECTION_DETAIL = "mt-0.5 text-[13px] leading-5 text-(--muted-foreground-2)";
/** A provider message past this length is clamped to three lines behind a "Show full message" toggle. */
const LONG_MESSAGE_CHARS = 280;

/** These providers have a real browser sign-in page that can open as soon as Connect starts. Claude instead uses a paired CLI/setup-token lane. */
const BROWSER_SIGN_IN_PROVIDER_IDS = new Set(["codex", "cursor", "gemini", "grok"]);

/** These vendors allow a plan only inside their own app, so the text must not send people to the operator. */
const SIGN_IN_OFF_REASON: Partial<Record<AcpProviderCard["id"], string>> = {
  claude: "Anthropic allows a Claude login only in its own app. Connect an Anthropic API key on your Providers page.",
  gemini: "Google allows an Antigravity login only in its own app. Use a Gemini API key.",
};

function hasBrowserSignInPage(card: AcpProviderCard): boolean {
  return card.capabilities.oauth && !card.signInOff && BROWSER_SIGN_IN_PROVIDER_IDS.has(card.id);
}

function openProviderSignInPopup(): Window | null {
  if (typeof window === "undefined") return null;
  const popup = window.open("", "_blank");
  if (!popup) return null;
  popup.opener = null;
  try {
    popup.document.title = "Opening provider sign-in…";
  } catch {
    // The popup is still usable even if the initial document cannot be titled.
  }
  return popup;
}

function finishProviderSignInPopup(popup: Window | null, verificationUri: string | null | undefined): void {
  if (!popup) return;
  if (verificationUri) {
    popup.location.href = verificationUri;
  } else {
    popup.close();
  }
}

/** What a failed provider list load tells the person, by HTTP status. */
function providersLoadErrorMessage(status: number): string {
  if (status === 401) return "Your session has expired. Sign in again to see your providers.";
  if (status === 403) return "You don't have access to provider settings in this workspace.";
  return `Unable to load providers (error ${status}). Try again.`;
}

function NewTabLabel({ children }: { children: string }): JSX.Element {
  return (
    <>
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </>
  );
}

function ProviderSkeleton(): JSX.Element {
  return (
    <div className={`${CARD} flex items-center gap-3 px-4 py-3`} aria-hidden="true">
      <div className="skeleton size-9 rounded-md" />
      <div className="flex flex-1 flex-col gap-2">
        <div className="skeleton h-3 w-32" />
        <div className="skeleton h-3 w-20" />
      </div>
      <div className="skeleton h-8 w-24 rounded-md" />
    </div>
  );
}

function OperatorSteps({
  id,
  steps,
}: {
  id: string;
  steps: readonly string[];
}): JSX.Element | null {
  if (steps.length === 0) return null;
  return (
    <ol
      data-testid={`provider-steps-${id}`}
      className="list-decimal space-y-1 pl-5 text-[13px] leading-5 text-(--fg)"
    >
      {steps.map((step) => (
        <li key={step}>{step}</li>
      ))}
    </ol>
  );
}

const PASTE_KEY_LABEL: Record<string, string> = {
  gemini: "Gemini API key",
  grok: "xAI API key",
  openai: "OpenAI API key",
  anthropic: "Anthropic API key",
  openrouter: "OpenRouter API key",
  groq: "Groq API key",
  copilot: "GitHub Copilot token",
  kimi: "Kimi Code API key",
  meta: "Meta Model API key",
  deepseek: "DeepSeek API key",
  zai: "Z.ai API key",
  minimax: "MiniMax API key",
  qwen: "DashScope API key",
  mistral: "Mistral API key",
};

function WaitingSignIn({
  card,
  busy,
  action,
  onVerify,
  onDisconnect,
}: {
  card: AcpProviderCard;
  busy: boolean;
  action: CardAction | null;
  onVerify: (id: string, body: Record<string, string>) => void;
  onDisconnect: (id: string) => void;
}): JSX.Element {
  const [callbackUrl, setCallbackUrl] = useState("");
  const [credential, setCredential] = useState("");
  const [tokenMissing, setTokenMissing] = useState(false);
  const fieldId = useId();
  const device = Boolean(card.connection.userCode);
  const needsCallback =
    card.connection.signInKind === "chatgpt-pkce" ||
    card.connection.signInKind === "antigravity-pkce" ||
    card.connection.signInKind === "xai-pkce";
  const cursorPoll = card.connection.signInKind === "cursor-pkce";
  const needsToken = card.connection.signInKind === "claude-setup-token";
  const steps = card.connection.operatorSteps ?? [];
  const verificationUri = card.connection.verificationUri;
  const finishRef = useRef<() => void>(() => {});
  function finish(): void {
    if (device && callbackUrl.trim() !== "") {
      onVerify(card.id, { callbackUrl: callbackUrl.trim() });
      return;
    }
    if (device && card.connection.userCode) {
      onVerify(card.id, { userCode: card.connection.userCode });
      return;
    }
    if (needsToken) {
      onVerify(card.id, { credential: credential.trim() });
      return;
    }
    if (needsCallback) {
      onVerify(card.id, { callbackUrl: callbackUrl.trim() });
      return;
    }
    onVerify(card.id, {});
  }
  finishRef.current = finish;
  useEffect(() => {
    if (!needsCallback && !device) return;
    function onMessage(event: MessageEvent): void {
      if (!event.origin.startsWith("http://127.0.0.1:")) return;
      const data = event.data;
      if (
        typeof data !== "object" ||
        data === null ||
        (data as { type?: unknown }).type !== SHIBA_OAUTH_CALLBACK_MESSAGE ||
        typeof (data as { url?: unknown }).url !== "string"
      ) {
        return;
      }
      const url = (data as { url: string }).url;
      if (!isProviderLoopbackCallback(url)) return;
      setCallbackUrl(url);
      onVerify(card.id, { callbackUrl: url });
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [needsCallback, device, card.id, onVerify]);
  useEffect(() => {
    if (!cursorPoll || busy) return;
    const timer = window.setInterval(() => {
      finishRef.current();
    }, 3_000);
    return () => window.clearInterval(timer);
  }, [cursorPoll, busy, card.id]);
  useEffect(() => {
    if (!needsCallback || busy) return;
    const oauthState = card.connection.oauthState?.trim() ?? "";
    if (oauthState === "") return;
    const poll = async () => {
      try {
        const response = await fetch(
          `/api/dev/oauth-loopback?state=${encodeURIComponent(oauthState)}&provider=${encodeURIComponent(card.id)}`,
        );
        if (!response.ok) return;
        const data = (await response.json()) as { callbackUrl?: string | null };
        const url = data.callbackUrl?.trim() ?? "";
        if (url === "" || !isProviderLoopbackCallback(url)) return;
        setCallbackUrl(url);
        onVerify(card.id, { callbackUrl: url });
      } catch {
        // Worker may still be starting.
      }
    };
    const timer = window.setInterval(() => {
      void poll();
    }, 1_500);
    void poll();
    return () => window.clearInterval(timer);
  }, [needsCallback, busy, card.id, card.connection.oauthState, onVerify]);
  const tokenErrorId = `${fieldId}-token-error`;
  const tokenHintId = `${fieldId}-token-hint`;
  const callbackHintId = `${fieldId}-callback-hint`;
  return (
    <div className="flex flex-col gap-4">
      <OperatorSteps id={card.id} steps={steps} />
      {device ? (
        <div>
          <p className="text-[13px] text-(--muted-foreground-2)">Your sign-in code</p>
          <p className="mt-1 font-mono text-lg tracking-[0.18em] text-(--fg) tabular-nums">
            {card.connection.userCode}
          </p>
        </div>
      ) : null}
      {needsCallback || device ? (
        <div>
          <label htmlFor={`${fieldId}-callback`} className={FIELD_LABEL}>
            Callback URL <span className="font-normal text-(--muted-foreground-2)">(optional)</span>
          </label>
          <textarea
            id={`${fieldId}-callback`}
            data-testid={`provider-callback-${card.id}`}
            className={`${INPUT} min-h-[72px] font-mono`}
            value={callbackUrl}
            onChange={(event) => setCallbackUrl(event.target.value)}
            placeholder="http://127.0.0.1:52841/auth/callback?state=…&code=…"
            disabled={busy}
            aria-describedby={callbackHintId}
          />
          <p id={callbackHintId} className={FIELD_HINT}>
            {device
              ? "Usually not needed. If the provider page shows a link starting with http://127.0.0.1, paste it here."
              : "Shiba picks this up automatically when it can. If the sign-in page ends on an http://127.0.0.1 address, paste that address here."}
          </p>
        </div>
      ) : null}
      {needsToken ? (
        <div>
          <label htmlFor={`${fieldId}-token`} className={FIELD_LABEL}>
            Setup token
          </label>
          <input
            id={`${fieldId}-token`}
            type="password"
            data-testid={`provider-setup-token-${card.id}`}
            className={`${INPUT} font-mono`}
            value={credential}
            onChange={(event) => {
              setCredential(event.target.value);
              if (event.target.value.trim() !== "") setTokenMissing(false);
            }}
            autoComplete="off"
            disabled={busy}
            aria-invalid={tokenMissing || undefined}
            aria-describedby={
              // The provider's own message (for example a rejected token) outranks the static hint.
              [
                card.connection.message ? `provider-token-message-${card.id}` : null,
                tokenMissing ? tokenErrorId : null,
              ]
                .filter(Boolean)
                .join(" ") || tokenHintId
            }
          />
          {card.connection.message ? (
            <p
              id={`provider-token-message-${card.id}`}
              data-testid={`provider-signin-message-${card.id}`}
              className="mt-1.5 text-[13px] leading-5 text-(--fg)"
              role="status"
            >
              {card.connection.message}
            </p>
          ) : null}
          {tokenMissing ? (
            <p id={tokenErrorId} className="mt-1.5 text-[13px] text-(--destructive)">
              Paste the token first.
            </p>
          ) : null}
          <p id={tokenHintId} className={FIELD_HINT}>
            Run <code className="font-mono">claude setup-token</code> in a terminal and paste the
            token it prints. It is encrypted and never shown again.
          </p>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            if (needsToken && credential.trim() === "") {
              setTokenMissing(true);
              return;
            }
            finish();
          }}
          className={PRIMARY}
        >
          {actionLabel(busy, action, "verify", "Finish sign-in", "Checking…")}
        </button>
        {verificationUri && device ? (
          <a
            href={verificationUri}
            data-testid={`provider-open-${card.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className={SECONDARY}
            onClick={(event) => {
              event.preventDefault();
              window.open(verificationUri, "_blank", "noopener,noreferrer");
            }}
          >
            <NewTabLabel>Open device page</NewTabLabel>
            <ExternalLink aria-hidden="true" className="size-3.5" />
          </a>
        ) : null}
        {verificationUri && !device ? (
          <a
            href={verificationUri}
            data-testid={`provider-authorize-${card.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className={SECONDARY}
          >
            <NewTabLabel>
              {card.connection.signInKind === "chatgpt-pkce"
                ? "Open ChatGPT sign-in"
                : "Open sign-in"}
            </NewTabLabel>
            <ExternalLink aria-hidden="true" className="size-3.5" />
          </a>
        ) : null}
        <button
          type="button"
          disabled={busy}
          onClick={() => onDisconnect(card.id)}
          className={SECONDARY}
        >
          {actionLabel(busy, action, "disconnect", "Cancel sign-in", "Working…")}
        </button>
      </div>
    </div>
  );
}

function DisconnectedActions({
  card,
  busy,
  action,
  onConnectOauth,
  onConnectSetupToken,
  onConnectApiKey,
}: {
  card: AcpProviderCard;
  busy: boolean;
  action: CardAction | null;
  onConnectOauth: (id: string) => void;
  onConnectSetupToken: (id: string) => void;
  onConnectApiKey: (id: string, credential?: string) => void;
}): JSX.Element {
  const [secret, setSecret] = useState("");
  const [keyMissing, setKeyMissing] = useState(false);
  const [desktopError, setDesktopError] = useState<string | null>(null);
  const fieldId = useId();
  const pasteLabel = PASTE_KEY_LABEL[card.id];
  const claudeOnDesktop = desktopCanSignInClaude(
    typeof window === "undefined" ? undefined : window.shibaDesktop,
    card.id,
  );
  const keyHintId = `${fieldId}-hint`;
  const keyErrorId = `${fieldId}-error`;
  const keyPrimary = !card.capabilities.oauth;
  return (
    <div className="flex flex-col gap-4">
      {card.signInOff ? (
        <p className="text-[13px] text-(--muted-foreground-2)">
          {SIGN_IN_OFF_REASON[card.id] ?? "Sign-in with this plan is off. The person who runs this Shiba can turn it on."}
        </p>
      ) : card.capabilities.oauth || claudeOnDesktop || card.id === "claude" ? (
        <div className="flex flex-wrap items-center gap-2">
          {card.capabilities.oauth ? (
            <button
              type="button"
              data-testid={`provider-connect-oauth-${card.id}`}
              disabled={busy}
              onClick={() => onConnectOauth(card.id)}
              className={PRIMARY}
            >
              {actionLabel(
                busy,
                action,
                "oauth",
                card.id === "claude" ? "Review Claude connection options" : "Connect with sign-in",
                "Working…",
              )}
            </button>
          ) : null}
          {claudeOnDesktop ? (
            <button
              type="button"
              data-testid="provider-claude-login"
              disabled={busy}
              onClick={() => {
                setDesktopError(null);
                void window.shibaDesktop?.startClaudeLogin().then((result) => {
                  if (result.ok) onConnectOauth(card.id);
                  else setDesktopError(result.error);
                });
              }}
              className={SECONDARY}
            >
              {actionLabel(busy, action, "oauth", "Sign in with Claude Code", "Working…")}
            </button>
          ) : null}
          {card.id === "claude" ? (
            <button
              type="button"
              data-testid="provider-connect-setup-token-claude"
              disabled={busy}
              onClick={() => onConnectSetupToken(card.id)}
              className={SECONDARY}
            >
              {actionLabel(busy, action, "setup-token", "Paste a setup token", "Checking…")}
            </button>
          ) : null}
        </div>
      ) : null}
      {card.capabilities.apiKey && pasteLabel ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (secret.trim() === "") {
              setKeyMissing(true);
              return;
            }
            onConnectApiKey(card.id, secret.trim());
          }}
        >
          {card.capabilities.oauth ? (
            <p className="text-[13px] text-(--muted-foreground-2)">Or use an API key instead.</p>
          ) : null}
          <div>
            <label htmlFor={fieldId} className={FIELD_LABEL}>
              {pasteLabel}
            </label>
            <input
              id={fieldId}
              type="password"
              data-testid={`provider-key-${card.id}`}
              className={`${INPUT} font-mono`}
              value={secret}
              onChange={(event) => {
                setSecret(event.target.value);
                if (event.target.value.trim() !== "") setKeyMissing(false);
              }}
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
              aria-invalid={keyMissing || undefined}
              aria-describedby={keyMissing ? `${keyErrorId} ${keyHintId}` : keyHintId}
            />
            {keyMissing ? (
              <p id={keyErrorId} className="mt-1.5 text-[13px] text-(--destructive)">
                Paste your {pasteLabel} first.
              </p>
            ) : null}
            <p id={keyHintId} className={FIELD_HINT}>
              Stored encrypted for your account and never shown again.{" "}
              {card.capabilities.oauth ? null : (
                <a
                  href={card.docsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`text-(--text-link) underline underline-offset-2 ${FOCUS}`}
                >
                  <NewTabLabel>Get an API key</NewTabLabel>
                </a>
              )}
            </p>
          </div>
          <div>
            <button
              type="submit"
              data-testid={`provider-connect-key-${card.id}`}
              disabled={busy}
              className={keyPrimary ? PRIMARY : SECONDARY}
            >
              {actionLabel(busy, action, "api-key", "Connect with API key", "Connecting…")}
            </button>
          </div>
        </form>
      ) : null}
      {card.capabilities.apiKey && !pasteLabel ? (
        <div className="flex flex-col gap-1.5">
          <div>
            <button
              type="button"
              data-testid={`provider-connect-key-${card.id}`}
              disabled={busy}
              onClick={() => onConnectApiKey(card.id, undefined)}
              className={keyPrimary ? PRIMARY : SECONDARY}
            >
              {actionLabel(busy, action, "api-key", "Use API credential", "Working…")}
            </button>
          </div>
          <p className={FIELD_HINT}>Uses the API key your deployment already has for {card.label}.</p>
        </div>
      ) : null}
      {desktopError ? (
        <p className="text-[13px] text-(--destructive)" role="alert">
          {desktopError}
        </p>
      ) : null}
    </div>
  );
}

function TechnicalDetails({ card }: { card: AcpProviderCard }): JSX.Element {
  const route = describeProviderRoute(card);
  return (
    <details className="group text-[12px] text-(--muted-foreground-2)">
      <summary
        className={`inline-flex min-h-9 touch:min-h-11 cursor-pointer list-none items-center gap-1 rounded-md text-[13px] text-(--muted-foreground-2) hover:text-(--fg) [&::-webkit-details-marker]:hidden ${FOCUS}`}
      >
        <ChevronDown aria-hidden="true" className="size-3.5 -rotate-90 transition-transform group-open:rotate-0" />
        Technical details
      </summary>
      <div className="mt-2 flex flex-col gap-2 rounded-md bg-(--surface-subtle) p-3">
        <p className="leading-5">{card.blurb}</p>
        <dl
          data-testid={`provider-route-${card.id}`}
          className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 wrap-break-word"
        >
          <dt>Task harness</dt>
          <dd className="text-(--fg)">{route.harness}</dd>
          <dt>Runtime</dt>
          <dd className="text-(--fg)">{route.runtime}</dd>
          <dt>Account / billing</dt>
          <dd className="text-(--fg)">{route.account}</dd>
        </dl>
        <p className="leading-5">{route.note}</p>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 wrap-break-word font-mono">
          <dt>Registry protocol</dt>
          <dd className="text-(--fg)">{card.protocol.toUpperCase()}</dd>
          <dt>Registry adapter</dt>
          <dd className="text-(--fg)">{card.harness}</dd>
          <dt>Adapter default model</dt>
          <dd className="text-(--fg)">{card.defaultModel}</dd>
        </dl>
      </div>
    </details>
  );
}

function ProviderRow({
  card,
  flat = false,
  busy,
  action,
  error,
  onConnectOauth,
  onConnectSetupToken,
  onConnectApiKey,
  onVerify,
  onTest,
  onDisconnect,
  onDefault,
}: {
  card: AcpProviderCard;
  /** A line in a card of the page, and not a card of its own. */
  flat?: boolean;
  busy: boolean;
  action: CardAction | null;
  error: string | null;
  onConnectOauth: (id: string) => void;
  onConnectSetupToken: (id: string) => void;
  onConnectApiKey: (id: string, credential?: string) => void;
  onVerify: (id: string, body: Record<string, string>) => void;
  onTest: (id: string) => void;
  onDisconnect: (id: string) => void;
  onDefault: (id: string) => void;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const phase = providerPhaseLabel(card.connection);
  const waiting = card.connection.phase === "waiting";
  const connected = card.connection.phase === "connected";
  const expanded = waiting || open;
  const showRowMessage =
    card.connection.message !== null &&
    card.connection.message !== "" &&
    !(waiting && card.connection.signInKind === "claude-setup-token");
  const failedCheck = connected && card.connection.testOk === false;
  // Provider messages are server text; a long one is clamped with a way back to the full text.
  const [messageExpanded, setMessageExpanded] = useState(false);
  const longMessage = (card.connection.message?.length ?? 0) > LONG_MESSAGE_CHARS;

  async function disconnect(): Promise<void> {
    const ok = await confirmAction({
      title: `Disconnect ${card.label}?`,
      description:
        "Shiba removes the saved sign-in or key for this provider. Your AI employees are not deleted, and you can connect again at any time.",
      confirmLabel: `Disconnect ${card.label}`,
    });
    if (ok) onDisconnect(card.id);
  }

  return (
    <li
      data-testid={`provider-card-${card.id}`}
      aria-busy={busy}
      className={flat ? "min-w-0" : `${CARD} min-w-0`}
    >
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 py-3 ${flat ? "" : "px-4"}`}>
        <ProviderLogo id={card.id} label={card.label} />
        <div className={flat ? "flex min-w-24 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-3" : "flex min-w-32 flex-1 flex-col gap-1"}>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className={`text-sm font-medium text-(--fg) ${flat ? "" : "truncate"}`}>{card.label}</h3>
            {card.isDefault ? (
              <span className="shrink-0 rounded-md border border-[color-mix(in_oklch,var(--accent-border)_30%,transparent)] bg-(--primary-soft) px-1.5 py-0.5 text-[12px] font-medium text-(--text-link)">
                Default
              </span>
            ) : null}
          </div>
          <span data-testid={`provider-status-${card.id}`} className="w-fit">
            {card.signInOff && card.connection.phase === "disconnected"
              ? <ToneChip tone="neutral" label="Sign-in is off" />
              : <ToneChip tone={phase.tone} label={phase.label} />}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {connected ? (
            <button
              type="button"
              data-testid={`provider-test-${card.id}`}
              disabled={busy}
              onClick={() => onTest(card.id)}
              className={SECONDARY}
            >
              {actionLabel(busy, action, "test", "Check saved configuration", "Checking…")}
            </button>
          ) : waiting ? null : (
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={panelId}
              disabled={busy}
              onClick={() => {
                if (expanded) {
                  setOpen(false);
                  return;
                }
                setOpen(true);
                if (hasBrowserSignInPage(card)) onConnectOauth(card.id);
              }}
              className={SECONDARY}
            >
              {expanded ? "Close" : card.signInOff ? "Options" : "Connect"}
              <span className="sr-only"> {card.label}</span>
              {hasBrowserSignInPage(card) && !expanded ? (
                <ExternalLink aria-hidden="true" className="size-3.5" />
              ) : (
                <ChevronDown
                  aria-hidden="true"
                  className={`size-3.5 transition-transform ${expanded ? "rotate-180" : ""}`}
                />
              )}
            </button>
          )}
          <Menu>
            <MenuTrigger aria-label={`More actions for ${card.label}`} className={ICON_BUTTON}>
              <MoreHorizontal aria-hidden="true" className="size-4" />
            </MenuTrigger>
            <MenuContent align="end" className="w-56 max-w-[calc(100vw-2rem)]">
              {connected && !card.isDefault ? (
                <MenuItem
                  value="default"
                  data-testid={`provider-default-${card.id}`}
                  disabled={busy}
                  onSelect={() => onDefault(card.id)}
                >
                  Set as my default
                </MenuItem>
              ) : null}
              {waiting ? null : (
                <MenuItem value="details" onSelect={() => setOpen((value) => !value)}>
                  {expanded ? "Hide details" : connected ? "Show details" : "Show connection options"}
                </MenuItem>
              )}
              <MenuItem
                value="docs"
                onSelect={() => window.open(card.docsUrl, "_blank", "noopener,noreferrer")}
              >
                Provider docs
                <ExternalLink aria-hidden="true" className="ml-auto size-3.5" />
                <span className="sr-only"> (opens in a new tab)</span>
              </MenuItem>
              {connected ? (
                <>
                  <MenuSeparator />
                  <MenuItem
                    value="disconnect"
                    destructive
                    data-testid={`provider-disconnect-${card.id}`}
                    disabled={busy}
                    onSelect={() => void disconnect()}
                  >
                    Disconnect
                  </MenuItem>
                </>
              ) : null}
            </MenuContent>
          </Menu>
        </div>
        {showRowMessage ? (
          <div className="min-w-0 basis-full sm:pl-12">
            <p
              id={`${panelId}-message`}
              data-testid={`provider-signin-message-${card.id}`}
              className={`wrap-break-word text-[13px] leading-5 ${
                longMessage && !messageExpanded ? "line-clamp-3" : ""
              } ${
                failedCheck || card.connection.phase === "failed"
                  ? "text-(--destructive)"
                  : card.connection.phase === "disconnected"
                    ? "text-(--muted-foreground-2)"
                    : "text-(--fg)"
              }`}
            >
              {card.connection.message}
            </p>
            {longMessage ? (
              <button
                type="button"
                aria-expanded={messageExpanded}
                aria-controls={`${panelId}-message`}
                onClick={() => setMessageExpanded((value) => !value)}
                className={`mt-1 inline-flex min-h-9 touch:min-h-11 items-center rounded-md text-[13px] text-(--muted-foreground-2) hover:text-(--fg) ${FOCUS}`}
              >
                {messageExpanded ? "Show less" : "Show full message"}
              </button>
            ) : null}
          </div>
        ) : null}
        {error ? (
          <p
            data-testid="providers-action-error"
            role="alert"
            className="basis-full text-[13px] leading-5 text-(--destructive) sm:pl-12"
          >
            {error}
          </p>
        ) : null}
      </div>
      <div
        id={panelId}
        hidden={!expanded}
        className={`${expanded ? "flex" : "hidden"} flex-col gap-4 ${flat ? "pb-4 sm:pl-12" : "border-t border-(--border-1) px-4 py-4"}`}
      >
        {waiting ? (
          <WaitingSignIn
            card={card}
            busy={busy}
            action={action}
            onVerify={onVerify}
            onDisconnect={onDisconnect}
          />
        ) : connected ? null : (
          <>
            <OperatorSteps id={card.id} steps={card.connection.operatorSteps ?? []} />
            <DisconnectedActions
              card={card}
              busy={busy}
              action={action}
              onConnectOauth={onConnectOauth}
              onConnectSetupToken={onConnectSetupToken}
              onConnectApiKey={onConnectApiKey}
            />
          </>
        )}
        <TechnicalDetails card={card} />
      </div>
    </li>
  );
}

/** Every card is read field by field during render, so the whole list must be sound. */
function isProviderCard(value: unknown): value is AcpProviderCard {
  if (!value || typeof value !== "object") return false;
  const card = value as Partial<AcpProviderCard>;
  return (
    typeof card.id === "string" &&
    card.id.length > 0 &&
    typeof card.label === "string" &&
    typeof card.connection === "object" &&
    card.connection !== null &&
    typeof card.connection.phase === "string"
  );
}

async function postProvider(
  path: string,
  body: Record<string, unknown>,
): Promise<AcpProvidersSnapshot> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(payload.error ?? `Request failed (${response.status}).`);
  }
  const payload = (await response.json()) as AcpProvidersSnapshot;
  if (!Array.isArray(payload.providers) || !payload.providers.every(isProviderCard)) {
    throw new Error("Provider status was not returned.");
  }
  return payload;
}

/**
 * The one answer the page leads with: is a model connected, which one is the
 * default, and has its saved configuration been checked.
 */
function ModelStatus({
  snapshot,
  busy,
  action,
  onTest,
  onChoose,
}: {
  snapshot: AcpProvidersSnapshot;
  busy: boolean;
  action: CardAction | null;
  onTest: (id: string) => void;
  onChoose: () => void;
}): JSX.Element {
  const active = connectedTaskDefault(snapshot);
  const connected = snapshot.providers.filter((card) => card.connection.phase === "connected");
  if (active) {
    const phase = providerPhaseLabel(active.connection);
    return (
      <section
        aria-label="Active model"
        data-testid="providers-active-model"
        className={`${CARD} flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4`}
      >
        <ProviderLogo id={active.id} label={active.label} />
        <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
          <p className="text-[13px] text-(--muted-foreground-2)">Your default model</p>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-(--fg)">{active.label}</h2>
            <ToneChip tone={phase.tone} label={phase.label} />
          </div>
          <p className="text-[13px] leading-5 text-(--muted-foreground-2)">
            {active.connection.testOk === false
              ? "The last check failed. Review the message on its row below, then check again."
              : active.connection.testOk === true
                ? "AI employees use this model unless a task picks another."
                : "Connected but not checked yet. Run a check to confirm the saved setup."}
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => onTest(active.id)}
          className={active.connection.testOk === true ? SECONDARY : PRIMARY}
        >
          {actionLabel(busy, action, "test", "Check connection", "Checking…")}
        </button>
      </section>
    );
  }
  if (connected.length > 0) {
    return (
      <section
        aria-label="Active model"
        data-testid="providers-active-model"
        className={`${CARD} flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4`}
      >
        <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
          <h2 className="text-base font-semibold text-(--fg)">Choose a default model</h2>
          <p className="text-[13px] leading-5 text-(--muted-foreground-2)">
            {connected.length === 1
              ? `${connected[0]!.label} is connected but can't be the default for cloud tasks.`
              : `${connected.length} models are connected. Pick one as your default from its ⋯ menu.`}
          </p>
        </div>
        <button type="button" onClick={onChoose} className={SECONDARY}>
          Review models
        </button>
      </section>
    );
  }
  return (
    <section
      aria-label="Active model"
      data-testid="providers-active-model"
      className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-(--border-2) bg-(--card) px-5 py-6"
    >
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold text-(--fg)">No model connected</h2>
        <p className="max-w-xl text-[13px] leading-5 text-(--muted-foreground-2)">
          Your AI employees need a model before they can chat or do work. Sign in with an account
          you already pay for, or paste an API key.
        </p>
      </div>
      <button type="button" onClick={onChoose} className={PRIMARY}>
        Connect a model
      </button>
    </section>
  );
}

function SectionHeading({
  id,
  title,
  detail,
  headingRef,
}: {
  id?: string;
  title: string;
  detail?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
}): JSX.Element {
  return (
    <div>
      <h2 id={id} ref={headingRef} tabIndex={headingRef ? -1 : undefined} className={`${SECTION_TITLE} outline-hidden`}>
        {title}
      </h2>
      {detail ? <p className={SECTION_DETAIL}>{detail}</p> : null}
    </div>
  );
}

function AdapterBody({
  snapshot,
  loading,
  flat = false,
  busyId,
  busyAction = null,
  actionError,
  onConnectOauth,
  onConnectSetupToken,
  onConnectApiKey,
  onVerify,
  onTest,
  onDisconnect,
  onDefault,
}: {
  snapshot: AcpProvidersSnapshot | null;
  loading: boolean;
  flat?: boolean;
  busyId: string | null;
  busyAction?: CardAction | null;
  actionError: { id: string; message: string } | null;
  onConnectOauth: (id: string) => void;
  onConnectSetupToken: (id: string) => void;
  onConnectApiKey: (id: string, credential?: string) => void;
  onVerify: (id: string, body: Record<string, string>) => void;
  onTest: (id: string) => void;
  onDisconnect: (id: string) => void;
  onDefault: (id: string) => void;
}): JSX.Element {
  if (loading && snapshot === null) {
    return (
      <div data-testid="providers-loading" role="status" className="flex flex-col gap-2">
        <span className="sr-only">Loading providers…</span>
        {["a", "b", "c", "d"].map((key) => (
          <ProviderSkeleton key={key} />
        ))}
      </div>
    );
  }
  const providers = snapshot?.providers ?? [];
  if (providers.length === 0) {
    return (
      <EmptyState
        title="No model providers available"
        detail="This deployment doesn't offer any model providers yet. Ask your administrator to enable one."
      />
    );
  }
  return (
    <ul className={`flex min-w-0 flex-col ${flat ? "-my-3 divide-y divide-(--border-1)" : "gap-2"}`}>
      {providers.map((card) => (
        <ProviderRow
          key={card.id}
          card={card}
          flat={flat}
          busy={busyId === card.id}
          action={busyId === card.id ? busyAction : null}
          error={actionError?.id === card.id ? actionError.message : null}
          onConnectOauth={onConnectOauth}
          onConnectSetupToken={onConnectSetupToken}
          onConnectApiKey={onConnectApiKey}
          onVerify={onVerify}
          onTest={onTest}
          onDisconnect={onDisconnect}
          onDefault={onDefault}
        />
      ))}
    </ul>
  );
}

export function ProvidersBoard({
  snapshot,
  loading,
  error,
  busyId,
  busyAction = null,
  actionError,
  onRetry,
  onConnectOauth,
  onConnectSetupToken,
  onConnectApiKey,
  onVerify,
  onTest,
  onDisconnect,
  onDefault,
  onOpenSettings,
  onSignIn,
  scope = "personal",
  embedded = false,
  subscriptionsOnly = false,
}: {
  snapshot: AcpProvidersSnapshot | null;
  loading: boolean;
  error: string | null;
  busyId: string | null;
  busyAction?: CardAction | null;
  actionError: { id: string; message: string } | null;
  onRetry: () => void;
  onConnectOauth: (id: string) => void;
  onConnectSetupToken: (id: string) => void;
  onConnectApiKey: (id: string, credential?: string) => void;
  onVerify: (id: string, body: Record<string, string>) => void;
  onTest: (id: string) => void;
  onDisconnect: (id: string) => void;
  onDefault: (id: string) => void;
  onOpenSettings?: (section: "models") => void;
  /** Set only while the load failed because the session expired; adds a "Sign in again" action. */
  onSignIn?: () => void;
  scope?: Scope;
  embedded?: boolean;
  subscriptionsOnly?: boolean;
}): JSX.Element {
  const listHeading = useRef<HTMLHeadingElement>(null);
  const listHeadingId = useId();
  const configured =
    snapshot?.providers.filter((provider) => provider.connection.phase === "connected").length ?? 0;
  const total = snapshot?.providers.length ?? 0;
  const scopeCrumb = scope === "workspace" ? "Workspace" : "Personal";
  // A default id with no matching card (for example a provider the deployment no longer
  // offers) is not shown: a bare id beside "No model connected" contradicts the page.
  const defaultLabel = snapshot?.defaultProviderId
    ? (snapshot.providers.find((provider) => provider.id === snapshot.defaultProviderId)?.label ?? null)
    : null;
  const activeId = snapshot ? connectedTaskDefault(snapshot)?.id ?? null : null;

  function chooseModel(): void {
    const heading = listHeading.current;
    if (!heading) return;
    heading.scrollIntoView({ block: "start", behavior: "smooth" });
    heading.focus({ preventScroll: true });
  }

  if (subscriptionsOnly) {
    return (
      <section aria-labelledby={listHeadingId} className="min-w-0 rounded-xl border border-(--border-1) bg-(--card) p-4 shadow-card sm:p-5">
        <div className="mb-4 border-b border-(--border-1) pb-3">
          <h3 id={listHeadingId} className="text-sm font-semibold text-(--fg)">Your subscriptions</h3>
          <p className="mt-0.5 text-xs text-(--muted-foreground-1)">
            Sign in with a plan that you already pay for. It pays for the tasks that you start, and only you can use it. Chat with AI employees needs the AI key above.
          </p>
        </div>
        {error ? (
          <LoadErrorState message={error} onRetry={onRetry} {...(onSignIn ? { action: { label: "Sign in again", onClick: onSignIn } } : {})} />
        ) : null}
        {error && snapshot === null ? null : (
          <AdapterBody
            // The plans that a person can use here come first.
            snapshot={snapshot && { ...snapshot, providers: snapshot.providers.filter((card) => card.capabilities.oauth)
              .sort((a, b) => Number(a.signInOff ?? false) - Number(b.signInOff ?? false)) }}
            loading={loading}
            flat
            busyId={busyId}
            busyAction={busyAction}
            actionError={actionError}
            onConnectOauth={onConnectOauth}
            onConnectSetupToken={onConnectSetupToken}
            onConnectApiKey={onConnectApiKey}
            onVerify={onVerify}
            onTest={onTest}
            onDisconnect={onDisconnect}
            onDefault={onDefault}
          />
        )}
      </section>
    );
  }

  const body = (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 pb-10">
      {error ? (
        <LoadErrorState
          message={error}
          onRetry={onRetry}
          {...(onSignIn ? { action: { label: "Sign in again", onClick: onSignIn } } : {})}
        />
      ) : null}
      {actionError && !snapshot?.providers.some((card) => card.id === actionError.id) ? (
        <p data-testid="providers-action-error" role="alert" className="text-[13px] text-(--destructive)">
          {actionError.message}
        </p>
      ) : null}

      {error && snapshot === null ? null : (
        <>
          {snapshot && !loading ? (
            <ModelStatus
              snapshot={snapshot}
              busy={busyId !== null && busyId === activeId}
              action={busyId !== null && busyId === activeId ? busyAction : null}
              onTest={onTest}
              onChoose={chooseModel}
            />
          ) : null}
          <section aria-labelledby={listHeadingId} className="flex flex-col gap-3">
            <SectionHeading
              id={listHeadingId}
              headingRef={listHeading}
              title="Coding connections"
              detail="Sign in with an account or paste an API key. Your default is used for tasks unless a task or an admin picks another model."
            />
            <AdapterBody
              snapshot={snapshot}
              loading={loading}
              busyId={busyId}
              busyAction={busyAction}
              actionError={actionError}
              onConnectOauth={onConnectOauth}
              onConnectSetupToken={onConnectSetupToken}
              onConnectApiKey={onConnectApiKey}
              onVerify={onVerify}
              onTest={onTest}
              onDisconnect={onDisconnect}
              onDefault={onDefault}
            />
            {embedded ? (
              <p className="text-[12px] leading-5 text-(--muted-foreground-2)">
                Configured means setup is recorded, not that it has been checked or approved for
                work. Use <span className="font-medium text-(--fg)">Check saved configuration</span>{" "}
                before making a provider your default. Every task still requires approval before a
                sandbox starts.
              </p>
            ) : (
              <section aria-label="Connection stages" className="text-[12px] text-(--muted-foreground-2)">
                <details className="group">
                  <summary
                    className={`inline-flex min-h-9 touch:min-h-11 cursor-pointer list-none items-center gap-1 rounded-md text-[13px] text-(--muted-foreground-2) hover:text-(--fg) [&::-webkit-details-marker]:hidden ${FOCUS}`}
                  >
                    <ChevronDown aria-hidden="true" className="size-3.5 -rotate-90 transition-transform group-open:rotate-0" />
                    How connecting works
                  </summary>
                  <ol className="mt-2 list-decimal space-y-1 pl-5 leading-5">
                    <li>Start sign-in or enter the supported credential.</li>
                    <li>
                      For browser sign-in, finish on the provider’s page; the connection stays
                      waiting until then.
                    </li>
                    <li>
                      Shiba stores the connection. A configured badge means setup is recorded, not
                      that it works.
                    </li>
                    <li>Test the connection before choosing it as your default.</li>
                  </ol>
                  <p className="mt-2 leading-5">
                    Disconnecting removes the stored sign-in or credential for that provider. It
                    does not delete your agents.
                  </p>
                </details>
              </section>
            )}
          </section>
        </>
      )}

      {scope === "personal" ? <CustomEndpointsCard /> : null}

      {!embedded ? (
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <SectionHeading
              title="Model connections"
              detail="Named credentials a run can route through."
            />
            {onOpenSettings ? (
              <button type="button" onClick={() => onOpenSettings("models")} className={SECONDARY}>
                Model routing
              </button>
            ) : null}
          </div>
          <ConnectionsCard />
        </section>
      ) : null}
    </div>
  );

  if (embedded) {
    return <div data-testid="providers-page">{body}</div>;
  }

  return (
    <MainCard className="bg-(--card)">
      <div data-testid="providers-page" className="flex min-h-0 flex-1 flex-col">
        <h1 className="sr-only">Providers</h1>
        <ViewHeader
          workspace={scopeCrumb}
          section="Settings"
          view="Providers"
          count={snapshot ? `${configured} of ${total} configured` : undefined}
          actions={
            defaultLabel ? (
              <span
                data-testid="providers-org-default"
                className="min-w-0 wrap-break-word text-[12px] text-(--muted-foreground-2)"
              >
                My default · {defaultLabel}
              </span>
            ) : null
          }
        />
        <div className="shiba-providers-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-6 lg:px-8">
          {body}
        </div>
      </div>
    </MainCard>
  );
}

export interface ProvidersViewProps {
  embedded?: boolean;
  /** Shows one card with the providers that a person can sign in to with a plan. */
  subscriptionsOnly?: boolean;
  scope?: Scope;
  /**
   * A connection, key, verification, or default-route change landed. Readiness
   * lives outside this view, so the owner re-asks instead of keeping a stale
   * answer for the rest of the session.
   */
  onProviderStateChanged?: () => void;
  onOpenSettings?: (section: "models") => void;
  /**
   * Starts a fresh sign-in. Pass it only when the server's auth mode can sign
   * someone in; a 401 then offers "Sign in again" beside Retry.
   */
  onSignIn?: () => void;
}

export function ProvidersView({
  scope = "personal",
  embedded = false,
  subscriptionsOnly = false,
  onProviderStateChanged,
  onOpenSettings,
  onSignIn,
}: ProvidersViewProps = {}): JSX.Element {
  const [snapshot, setSnapshot] = useState<AcpProvidersSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [actionError, setActionError] = useState<{ id: string; message: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<CardAction | null>(null);
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);

  useEffect(() => {
    const ticket = ++generation.current;
    setLoading(true);
    setBusyId(null);
    setBusyAction(null);
    const reload = attempt;
    void fetch("/api/providers", { cache: reload === 0 ? "default" : "no-store" })
      .then(async (response) => {
        if (!response.ok) {
          if (ticket === generation.current) setSessionExpired(response.status === 401);
          throw new Error(providersLoadErrorMessage(response.status));
        }
        const body = (await response.json()) as AcpProvidersSnapshot;
        // A body without a usable provider list would reach ProvidersBoard and
        // throw during render, taking the whole app tree down; fail into the
        // retry UI instead. Cards are checked field by field because the UI
        // reads connection.phase off every one of them.
        if (!body || !Array.isArray(body.providers) || !body.providers.every(isProviderCard)) {
          throw new Error("Provider status returned an invalid response.");
        }
        if (ticket !== generation.current) return;
        setSnapshot(body);
        setError(null);
        setSessionExpired(false);
      })
      .catch((err: unknown) => {
        if (ticket !== generation.current) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (ticket === generation.current) setLoading(false);
      });
  }, [attempt]);

  const run = useCallback(
    async (id: string, action: CardAction, work: () => Promise<AcpProvidersSnapshot>) => {
      const ticket = ++generation.current;
      setBusyId(id);
      setBusyAction(action);
      setActionError(null);
      try {
        const next = await work();
        if (ticket !== generation.current) return;
        setSnapshot(next);
        onProviderStateChanged?.();
      } catch (err) {
        if (ticket !== generation.current) return;
        setActionError({ id, message: err instanceof Error ? err.message : String(err) });
      } finally {
        if (ticket === generation.current) {
          setBusyId(null);
          setBusyAction(null);
        }
      }
    },
    [onProviderStateChanged],
  );

  return (
    <ProvidersBoard
      snapshot={snapshot}
      loading={loading}
      error={error}
      busyId={busyId}
      busyAction={busyAction}
      actionError={actionError}
      onRetry={() => setAttempt((n) => n + 1)}
      onConnectOauth={(id) => {
        const popup = snapshot?.providers.some((card) => card.id === id && hasBrowserSignInPage(card))
          ? openProviderSignInPopup()
          : null;
        void run(id, "oauth", async () => {
          try {
            const next = await postProvider(`/api/providers/${id}/connect`, { mode: "oauth" });
            finishProviderSignInPopup(
              popup,
              next.providers.find((card) => card.id === id)?.connection.verificationUri,
            );
            return next;
          } catch (error) {
            popup?.close();
            throw error;
          }
        });
      }}
      onConnectSetupToken={(id) =>
        void run(id, "setup-token", () =>
          postProvider(`/api/providers/${id}/connect`, { mode: "setup-token" }),
        )
      }
      onConnectApiKey={(id, credential) =>
        void run(id, "api-key", () =>
          postProvider(
            `/api/providers/${id}/connect`,
            credential ? { mode: "api-key", credential } : { mode: "api-key" },
          ),
        )
      }
      onVerify={(id, body) =>
        void run(id, "verify", () => postProvider(`/api/providers/${id}/verify`, body))
      }
      onTest={(id) => void run(id, "test", () => postProvider(`/api/providers/${id}/test`, {}))}
      onDisconnect={(id) =>
        void run(id, "disconnect", () => postProvider(`/api/providers/${id}/disconnect`, {}))
      }
      onDefault={(id) =>
        void run(id, "default", () => postProvider(`/api/providers/${id}/default`, {}))
      }
      onOpenSettings={onOpenSettings}
      onSignIn={error && sessionExpired ? onSignIn : undefined}
      scope={scope}
      embedded={embedded}
      subscriptionsOnly={subscriptionsOnly}
    />
  );
}
