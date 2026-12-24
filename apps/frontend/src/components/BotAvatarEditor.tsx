import { useId, useState, type JSX } from "react";
import {
  AGENT_AVATAR_COATS,
  AGENT_AVATAR_VARIANTS,
  AGENT_MASCOT_FURS,
  avatarLook,
  normalizeAgentAvatar,
  shuffledAvatar,
  type AgentAvatarChoice,
  type AgentAvatarCoat,
  type AgentMascotLook,
} from "@shiba/shared";
import { MASCOT_MARKS, MASCOT_WEAR } from "../agent-mascot-parts";
import { AgentMascot } from "./AgentMascot";
import { Dialog, DialogBackdrop, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/Dialog";
import { Tabs, TabsList, TabsPanel, TabsTab } from "./ui/Tabs";

/** What the look wears, for example "Gold lens, pink bow". */
function lookWords(look: AgentMascotLook): string {
  const words = [look.acc === "none" ? "" : MASCOT_WEAR[look.acc].label, look.shape === "pointed" ? "" : MASCOT_MARKS[look.shape].label].filter(Boolean);
  const text = words.join(", ").toLowerCase();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "No extras";
}

const coatLabel = (color: string): string => AGENT_MASCOT_FURS.find((coat) => coat.hex === color)?.label ?? "Olive";

function luminance(color: string): number {
  const value = Number.parseInt(color.slice(1), 16);
  const channel = (raw: number) => {
    const unit = raw / 255;
    return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel((value >> 16) & 255) + 0.7152 * channel((value >> 8) & 255) + 0.0722 * channel(value & 255);
}

const contrast = (a: string, b: string) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
};

/** Readable text on a coat: whichever of the ink and paper colours contrasts more. */
export function textOnCoat(color: string): string {
  return contrast(color, "#222320") >= contrast(color, "#fafafa") ? "#222320" : "#fafafa";
}

function deepen(color: string, amount: number): string {
  const value = Number.parseInt(color.slice(1), 16);
  const channel = (raw: number) => Math.round(raw * (1 - amount)).toString(16).padStart(2, "0");
  return `#${channel((value >> 16) & 255)}${channel((value >> 8) & 255)}${channel(value & 255)}`;
}

/**
 * The name pill's tone: the coat itself when its text clears 4.5:1, otherwise
 * the same hue deepened just enough. A mid-tone coat such as dusk cannot carry
 * 12px text at any text colour, and a washed-out pill would hide the name.
 */
export function pillTone(color: string): { background: string; color: string } {
  for (let step = 0; step <= 10; step += 1) {
    const background = deepen(color, step * 0.06);
    const text = textOnCoat(background);
    if (contrast(background, text) >= 4.5) return { background, color: text };
  }
  return { background: "#222320", color: "#fafafa" };
}

const TABS = [
  { id: "looks", label: "Looks" },
  { id: "wear", label: "Hats and extras" },
  { id: "upload", label: "Upload" },
] as const;
type TabId = (typeof TABS)[number]["id"];

const FOCUS_RING = "focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";
const QUIET = `inline-flex min-h-11 items-center justify-center rounded-full border border-(--border-1) bg-(--card) px-3 text-xs font-medium text-(--fg) hover:bg-(--secondary) disabled:opacity-40 ${FOCUS_RING}`;
const PRIMARY = `inline-flex min-h-11 items-center justify-center bg-(--primary) px-3.5 text-xs font-semibold text-(--primary-text) hover:bg-(--button-primary-hover) disabled:opacity-40 ${FOCUS_RING}`;

export interface BotAvatarEditorProps {
  name: string;
  current?: AgentAvatarChoice;
  /** True while the parent is saving; the controls lock. */
  busy?: boolean;
  error?: string | null;
  onSave: (choice: AgentAvatarChoice) => void;
  onCancel: () => void;
}

/**
 * Bot avatar editor: gallery, things to wear, coats, shuffle and a live preview.
 * The avatar itself is parameterised SVG, so every choice is a variant id and a
 * coat — no image files, no uploaded markup.
 */
export function BotAvatarEditor({ name, current, busy = false, error = null, onSave, onCancel }: BotAvatarEditorProps): JSX.Element {
  const base = useId();
  const [draft, setDraft] = useState<AgentAvatarChoice>(() => normalizeAgentAvatar(current) ?? { kind: "variant", variant: "classic", color: "#c4a574" });
  const [tab, setTab] = useState<TabId>("looks");
  const [shuffleSeed, setShuffleSeed] = useState(0);
  const variantChoice = draft.kind === "variant" ? draft : undefined;
  const look = avatarLook(variantChoice);
  const preview = look ?? avatarLook({ kind: "variant", variant: "classic", color: "#c4a574" })!;
  const coat = variantChoice?.color ?? "#c4a574";
  const pill = pillTone(coat);
  const wearVariants = AGENT_AVATAR_VARIANTS.filter((variant) => variant.acc !== "none");

  const pickVariant = (id: string) => setDraft({ kind: "variant", variant: id as AgentAvatarCoat extends never ? never : (typeof AGENT_AVATAR_VARIANTS)[number]["id"], color: coat });
  const pickCoat = (color: AgentAvatarCoat) => setDraft({ kind: "variant", variant: variantChoice?.variant ?? "classic", color });

  return (
    <Dialog defaultOpen onOpenChange={(next) => { if (!next) onCancel(); }} dismissible={!busy}>
      <DialogBackdrop className="bg-(--overlay)" />
      <DialogContent className="max-h-[92dvh] overflow-y-auto shadow-sheet">
        <DialogHeader className="px-4 py-3">
          <div className="min-w-0">
            <DialogTitle className="text-balance text-[15px] leading-tight">Edit avatar</DialogTitle>
            <DialogDescription className="mt-1 text-pretty text-[12px] leading-snug wrap-anywhere">Choose how {name || "this employee"} looks everywhere it appears.</DialogDescription>
          </div>
          <DialogClose className={QUIET} disabled={busy}>Cancel</DialogClose>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-4 px-4 py-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
            <div className="size-16 shrink-0">
              <AgentMascot look={preview} expression={preview.eyes} label={`${name || "Employee"} avatar preview`} />
            </div>
            <div className="min-w-0 flex-1">
              <span className="inline-flex max-w-full items-center px-3 py-1.5 text-xs font-semibold" style={{ background: pill.background, color: pill.color }}>
                <span className="truncate">{name || "Untitled employee"}</span>
              </span>
              <p className="mt-2 text-[12px] leading-relaxed text-(--muted-foreground-2)">
                {variantChoice ? lookWords(preview) : "Uploaded portrait"}
                {" · "}
                {coatLabel(coat)} coat
              </p>
            </div>
          </div>

          <Tabs value={tab} onValueChange={(next) => { if (next) setTab(next as TabId); }}>
          <TabsList aria-label="Avatar sources" className="gap-1 pb-1">
            {TABS.map((entry) => (
              <TabsTab key={entry.id} value={entry.id} className={`min-h-11 px-3 text-xs font-medium data-selected:bg-(--secondary) ${FOCUS_RING}`}>
                {entry.label}
              </TabsTab>
            ))}
          </TabsList>

          <TabsPanel value="looks" id={`${base}-looks`} aria-label="Looks" className="grid grid-cols-4 gap-2 sm:grid-cols-6">
              {AGENT_AVATAR_VARIANTS.map((variant) => {
                const selected = variantChoice?.variant === variant.id;
                return (
                  <button
                    key={variant.id}
                    type="button"
                    aria-pressed={selected}
                    title={variant.label}
                    onClick={() => pickVariant(variant.id)}
                    className={`flex min-h-11 items-center justify-center rounded-(--radius-control) border p-1 ${selected ? "border-(--accent-border) bg-(--secondary)" : "border-(--border-1) bg-(--card) hover:bg-(--secondary)"} ${FOCUS_RING}`}
                  >
                    <span className="flex size-9 items-center justify-center">
                      <AgentMascot look={{ shape: variant.shape, color: coat, eyes: variant.eyes, acc: variant.acc }} live={false} />
                    </span>
                    <span className="sr-only">{variant.label}</span>
                  </button>
                );
              })}
          </TabsPanel>

          <TabsPanel value="wear" id={`${base}-wear`} aria-label="Hats and extras" className="grid grid-cols-4 gap-2 sm:grid-cols-6">
              {wearVariants.map((variant) => {
                const selected = variantChoice?.variant === variant.id;
                return (
                  <button
                    key={variant.id}
                    type="button"
                    aria-pressed={selected}
                    title={MASCOT_WEAR[variant.acc].label}
                    onClick={() => pickVariant(variant.id)}
                    className={`flex min-h-11 flex-col items-center justify-center gap-1 rounded-(--radius-control) border p-1 ${selected ? "border-(--accent-border) bg-(--secondary)" : "border-(--border-1) bg-(--card) hover:bg-(--secondary)"} ${FOCUS_RING}`}
                  >
                    <span className="flex size-9 items-center justify-center">
                      <AgentMascot look={{ shape: variant.shape, color: coat, eyes: variant.eyes, acc: variant.acc }} live={false} />
                    </span>
                    <span className="text-[12px] text-(--muted-foreground-2)">{MASCOT_WEAR[variant.acc].label}</span>
                  </button>
                );
              })}
          </TabsPanel>

          <TabsPanel value="upload" id={`${base}-upload`} aria-label="Upload" className="rounded-lg border border-dashed border-(--border-1) px-3 py-4 text-[12px] leading-relaxed text-(--muted-foreground-2)">
              <p className="font-medium text-(--fg)">Uploaded portraits are not available yet.</p>
              <p className="mt-1">A portrait has to be re-encoded and checked before an employee can wear it, and that service is not switched on in this workspace. Use a look and a coat instead — they render everywhere without a network request.</p>
          </TabsPanel>
          </Tabs>

          <div>
            <p className="mb-1.5 text-[12px] font-medium text-(--muted-foreground-2)">Coat</p>
            <div role="group" aria-label="Coat" className="flex flex-wrap gap-1.5">
              {AGENT_AVATAR_COATS.map((color) => {
                const selected = coat === color;
                return (
                  <button
                    key={color}
                    type="button"
                    aria-pressed={selected}
                    aria-label={coatLabel(color)}
                    title={coatLabel(color)}
                    onClick={() => pickCoat(color)}
                    className={`flex size-11 items-center justify-center rounded-(--radius-control) border ${selected ? "border-(--accent-border) bg-(--secondary)" : "border-transparent hover:border-(--border-1)"} ${FOCUS_RING}`}
                  >
                    <span className="size-[26px] rounded-full border border-(--border-1)" style={{ background: color }} />
                  </button>
                );
              })}
            </div>
          </div>

          {error ? <p role="alert" className="text-[12px] text-(--destructive)">{error}</p> : null}
        </DialogBody>

        <DialogFooter className="sticky bottom-0 justify-between bg-(--card) px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            className={QUIET}
            disabled={busy}
            onClick={() => {
              const seed = `${shuffleSeed}-${name}`;
              setShuffleSeed((value) => value + 1);
              setDraft(shuffledAvatar(seed, draft));
            }}
          >
            Shuffle
          </button>
          <div className="flex items-center gap-2">
            <DialogClose className={QUIET} disabled={busy}>Cancel</DialogClose>
            <button type="button" className={PRIMARY} disabled={busy} onClick={() => onSave(draft)}>{busy ? "Saving…" : "Save avatar"}</button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
