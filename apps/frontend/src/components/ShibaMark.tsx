import { memo, useId, useMemo, type JSX } from "react";
import { SHIBA_MASCOT_LOOK, type AgentMascotLook } from "@shiba/shared";
import { COATS, CREW_COLORS, CREW_PATHS, crew, type CrewState } from "@shiba/shared/crew-art";

/** The look of the built-in Shiba employee: the same orange face as the product mark. */
export const SHIBA_BRAND_LOOK: AgentMascotLook = SHIBA_MASCOT_LOOK;

const { ink: INK, cream: CREAM, led: LED, visor: VISOR } = CREW_COLORS;

/**
 * The orange face of the Shiba crew, simple enough for small sizes. It is the drawing in
 * `apps/web/public/shiba-mark.svg`. For 24 px and less it is the one in `favicon.svg` there.
 */
const FaceMark = memo(function FaceMark({ small }: { small: boolean }): JSX.Element {
  const clip = `mark${useId().replace(/\W/g, "")}`;
  const line = small ? 7 : 5;
  return (
    <svg viewBox="20 -13 160 160" className="size-full" data-brand-mark="shiba-crew" data-detail={small ? "small" : "full"} aria-hidden="true" focusable="false">
      <defs><clipPath id={clip}><path d={CREW_PATHS.head} /></clipPath></defs>
      {[undefined, "matrix(-1 0 0 1 200 0)"].map((transform) => (
        <g key={transform ?? "left"} transform={transform}>
          <path d={CREW_PATHS.ear} fill={COATS.main} stroke={INK} strokeWidth={line} strokeLinejoin="round" />
          <path d={CREW_PATHS.earInner} fill={CREAM} />
        </g>
      ))}
      <path d={CREW_PATHS.head} fill={COATS.main} />
      <path clipPath={`url(#${clip})`} d={CREW_PATHS.cheeks} fill={CREAM} />
      <path d={CREW_PATHS.head} fill="none" stroke={INK} strokeWidth={line} strokeLinejoin="round" />
      {small ? null : (
        <g fill={CREAM}>
          <ellipse cx="74" cy="43" rx="9" ry="5" transform="rotate(-10 74 43)" />
          <ellipse cx="126" cy="43" rx="9" ry="5" transform="rotate(10 126 43)" />
        </g>
      )}
      <path d={CREW_PATHS.visor} fill={VISOR} stroke={INK} strokeWidth="3.600" />
      <g fill={LED}>
        {small
          ? <><rect x="60" y="58" width="22" height="31" rx="11" /><rect x="118" y="58" width="22" height="31" rx="11" /></>
          : <><rect x="63" y="60" width="17" height="27" rx="8.500" /><rect x="120" y="60" width="17" height="27" rx="8.500" /></>}
      </g>
      {small
        ? <path d="M86 98C86 93 92 91 100 91S114 93 114 98C114 105 106 110 100 110S86 105 86 98Z" fill={INK} />
        : <><path d="M89 97C89 93 94 91.500 100 91.500S111 93 111 97C111 102.500 104.500 106 100 106S89 102.500 89 97Z" fill={INK} /><path d={CREW_PATHS.mouth} fill="none" stroke={INK} strokeWidth="3.600" strokeLinecap="round" /></>}
    </svg>
  );
});

/** The product mark. Decorative wherever it sits beside the word Shiba. Set `small` for 24 px and less. */
export function ShibaMark({ className = "size-14", decorative = false, small = false, label = "Shiba" }: { className?: string; decorative?: boolean; small?: boolean; label?: string }): JSX.Element {
  const classes = `${className} inline-flex shrink-0`;
  if (decorative) return <span aria-hidden="true" className={classes}><FaceMark small={small} /></span>;
  return <span role="img" aria-label={label} className={classes}><FaceMark small={small} /></span>;
}

/** Shiba with its full body, for a page that has nothing else to look at. The words beside it carry the meaning. */
export function ShibaFigure({ state = "idle", className = "size-32" }: { state?: Exclude<CrewState, "love">; className?: string }): JSX.Element {
  const drawing = useMemo(() => crew({ state }), [state]);
  return (
    // biome-ignore lint/security/noDangerouslySetInnerHtml: The drawing has constants only, no text from a person.
    <span aria-hidden="true" data-shiba-figure={state} className={`shiba-figure ${className} inline-flex shrink-0`} dangerouslySetInnerHTML={{ __html: drawing }} />
  );
}
