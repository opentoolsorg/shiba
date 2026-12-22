import { createElement, useId, type JSX } from "react";
import type { AgentMascotEyes, AgentMascotLook } from "@shiba/shared";
import { CREW_COLORS, CREW_PATHS, type CrewPart } from "@shiba/shared/crew-art";
import { MASCOT_MARKS, MASCOT_WEAR } from "../agent-mascot-parts";

const { ink: INK, cream: CREAM, led: LED, visor: VISOR, gold: GOLD, blush: BLUSH, heart: HEART } = CREW_COLORS;
const MIRROR = "matrix(-1 0 0 1 200 0)";

function mix(hex: string, target: number, amount: number): string {
  const value = Number.parseInt(hex.slice(1), 16);
  const channel = (shift: number) => {
    const from = (value >> shift) & 255;
    return Math.round(from + (target - from) * amount).toString(16).padStart(2, "0");
  };
  return `#${channel(16)}${channel(8)}${channel(0)}`;
}

function brightness(hex: string): number {
  const value = Number.parseInt(hex.slice(1), 16);
  return (0.299 * ((value >> 16) & 255) + 0.587 * ((value >> 8) & 255) + 0.114 * (value & 255)) / 255;
}

/** The shared art has the attribute names of SVG text. React wants `strokeWidth` for `stroke-width`. */
function Parts({ parts }: { parts: readonly CrewPart[] }): JSX.Element {
  return <>{parts.map(([tag, attributes], index) => createElement(tag, {
    // biome-ignore lint/suspicious/noArrayIndexKey: The parts are constants and never change their order.
    key: index,
    ...Object.fromEntries(Object.entries(attributes).map(([name, value]) => [name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase()), value])),
  }))}</>;
}

/** One eye with its center at 0,0. `side` is -1 for the left eye and 1 for the right eye. */
function Eye({ kind, side, small }: { kind: AgentMascotEyes; side: 1 | -1; small: boolean }): JSX.Element {
  const line = { fill: "none", stroke: LED, strokeWidth: 6.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  switch (kind) {
    case "big":
      return <><circle r="13.500" fill={LED} /><circle cx={-2 * side} cy="-1" r="7.500" fill={VISOR} /><circle cx={3 - 2 * side} cy="-4.500" r="3" fill={LED} /></>;
    case "happy":
      return <path {...line} d="M-11 7Q0-12 11 7" />;
    case "wink":
      return side === 1 ? <path {...line} d="M-10 3Q0-7 10 3" /> : <Eye kind="pill" side={side} small={small} />;
    case "surprised":
      return <><circle {...line} r="10.500" strokeWidth="5" /><circle r="3.500" fill={LED} /></>;
    case "squint":
      return <rect x="-12" y="-4" width="24" height="8" rx="4" fill={LED} />;
    case "sleepy":
      return <path {...line} d="M-11-3Q0 12 11-3" />;
    case "heart":
      return <path d={CREW_PATHS.heart} fill={HEART} transform="translate(0 2) scale(1.2)" />;
    case "star":
      return <path d="M0-14L4.100-4.900L14-4L6.500 2.500L8.700 12.200L0 7L-8.700 12.200L-6.500 2.500L-14-4L-4.100-4.900Z" fill={GOLD} />;
    case "code":
      return <path {...line} d={`M${-6 * side}-10L${6 * side} 0L${-6 * side} 10`} />;
    default:
      return small
        ? <rect x="-8.500" y="-12" width="17" height="24" rx="8.500" fill={LED} />
        : <><rect x="-7" y="-12" width="14" height="24" rx="7" fill={LED} /><circle cx="3" cy="-6" r="2.600" fill={VISOR} /></>;
  }
}

/**
 * An AI employee: the head of the Shiba crew, the same character as on the
 * website. The shapes come from `packages/shared/src/crew-art.ts`. A saved look
 * keeps its four parts: `color` is the coat, `eyes` are on the visor, `acc` is
 * a thing to wear and `shape` is a small mark (`agent-mascot-parts.ts`).
 */
export function AgentMascot({ look, expression, live = false, label, small = false }: {
  look: AgentMascotLook;
  expression?: AgentMascotEyes;
  live?: boolean;
  label?: string;
  /** For 24 px and less: a thicker line, larger eyes and fewer details. */
  small?: boolean;
}): JSX.Element {
  const clip = `mascot${useId().replace(/\W/g, "")}`;
  const eyes = expression ?? look.eyes;
  const coat = look.color;
  const light = brightness(coat);
  const dark = light < 0.42;
  const line = small ? 6 : 4;
  const mark = MASCOT_MARKS[look.shape];
  const wear = MASCOT_WEAR[look.acc];
  const ears = [undefined, MIRROR] as const;
  const worn = { stroke: INK, strokeWidth: 4, strokeLinejoin: "round" as const, strokeLinecap: "round" as const };
  return (
    <svg
      viewBox="16 -18 168 168"
      className="shiba-agent-mascot size-full overflow-visible"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-shape={look.shape}
      data-color={coat}
      data-eyes={look.eyes}
      data-expression={eyes}
      data-acc={look.acc}
      data-live={live ? "true" : "false"}
      data-renderer="crew"
    >
      <defs><clipPath id={clip}><path d={CREW_PATHS.head} /></clipPath></defs>
      {dark ? (
        // A dark coat with an ink line is not visible on a dark card. This light rim goes around it.
        <g data-part="rim" fill="none" stroke={CREAM} strokeOpacity="0.6" strokeWidth={line + 6} strokeLinejoin="round">
          {ears.map((transform) => <path key={transform ?? "left"} transform={transform} d={CREW_PATHS.ear} />)}
          <path d={CREW_PATHS.head} />
        </g>
      ) : null}
      {mark.behind ? <g data-part="neck" {...worn}><Parts parts={mark.behind} /></g> : null}
      <g data-part="ears">
        {ears.map((transform) => (
          <g key={transform ?? "left"} transform={transform}>
            <path d={CREW_PATHS.ear} fill={look.shape === "capsule" ? mix(coat, dark ? 255 : 0, 0.5) : coat} stroke={INK} strokeWidth={line} strokeLinejoin="round" />
            <path d={CREW_PATHS.earInner} fill={CREAM} />
            {small ? null : <path d={CREW_PATHS.earBlush} fill="#e8a58f" opacity="0.75" />}
          </g>
        ))}
      </g>
      <g data-part="head">
        <path d={CREW_PATHS.head} fill={coat} />
        <g clipPath={`url(#${clip})`}>
          {/* A cream coat needs an edge around the cream cheeks. */}
          <path d={CREW_PATHS.cheeks} fill={light > 0.82 ? "#fffdf8" : CREAM} stroke={light > 0.82 ? mix(coat, 0, 0.18) : undefined} strokeWidth="3" />
          {small ? null : <ellipse cx="86" cy="58" rx="84" ry="82" fill="none" stroke={INK} strokeWidth="24" opacity="0.13" />}
          {small ? null : <ellipse cx="74" cy="33" rx="27" ry="8" fill="#fff" opacity="0.22" transform="rotate(-16 74 33)" />}
        </g>
        <path d={CREW_PATHS.head} fill="none" stroke={INK} strokeWidth={line} strokeLinejoin="round" />
        {small ? null : (
          <g fill={light > 0.82 ? mix(coat, 0, 0.18) : CREAM}>
            <ellipse cx="74" cy="43" rx="9" ry="5" transform="rotate(-10 74 43)" />
            <ellipse cx="126" cy="43" rx="9" ry="5" transform="rotate(10 126 43)" />
          </g>
        )}
      </g>
      <g data-part="visor">
        <path d={CREW_PATHS.visor} fill={VISOR} stroke={dark ? mix(coat, 255, 0.38) : INK} strokeWidth="3.600" />
        {small ? null : <path d={CREW_PATHS.visorShine} fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" opacity="0.28" />}
      </g>
      <g className="shiba-mascot-gaze" data-part="eyes">
        <g className="shiba-mascot-blink">
          {([-1, 1] as const).map((side) => (
            <g key={side} data-eye={side === 1 ? "right" : "left"} transform={`translate(${100 + 29 * side} 74)${small ? " scale(1.300)" : ""}`}>
              <Eye kind={eyes} side={side} small={small} />
            </g>
          ))}
        </g>
      </g>
      <g data-part="muzzle">
        {small ? null : <g fill={BLUSH} opacity="0.7"><ellipse cx="50" cy="105" rx="8.500" ry="5" /><ellipse cx="150" cy="105" rx="8.500" ry="5" /></g>}
        {small ? null : <ellipse cx="100" cy="107" rx="27" ry="17.500" fill="#fffaf2" />}
        {small ? null : <path d={CREW_PATHS.mouth} fill="none" stroke={INK} strokeWidth="3.200" strokeLinecap="round" />}
        <path d={CREW_PATHS.nose} fill={INK} transform={small ? "translate(-40 -33) scale(1.400)" : undefined} />
        {small ? null : <ellipse cx="96.500" cy="95.500" rx="3.200" ry="1.600" fill="#fff" opacity="0.55" />}
      </g>
      {wear.parts.length > 0 ? <g data-part="accessory" {...worn}><Parts parts={wear.parts} /></g> : null}
      {mark.parts.length > 0 ? <g data-part="mark" {...worn}><Parts parts={mark.parts} /></g> : null}
    </svg>
  );
}
