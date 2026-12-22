/**
 * The Shiba crew: one original character, drawn as SVG parts so CSS can move each part.
 * This is the only copy of the art. The website draws all of it with `crew()`
 * (`apps/web/src/lib/crew.ts`). The dashboard draws the same head for AI employees
 * (`apps/frontend/src/components/AgentMascot.tsx`) and uses `crew()` for the full body.
 */
export type Coat = "main" | "marketing" | "operations" | "research" | "engineering" | "sales" | "support";
export type CrewState = "idle" | "thinking" | "asking" | "done" | "love";

/** The colors that every member of the crew shares. */
export const CREW_COLORS = {
  ink: "#2a1a1c", cream: "#fff3e2", led: "#fffaf0", scarf: "#2f6fed", visor: "#17131a",
  gold: "#ffcf6b", red: "#c8413b", signal: "#e2574c", blush: "#f59a86", heart: "#ff8f9c",
} as const;
const { ink: INK, cream: CREAM, led: LED, scarf: SCARF } = CREW_COLORS;

export const COATS: Record<Coat, string> = {
  main: "#f58549", marketing: "#f2b33d", operations: "#9cbc5b", research: "#b59ad8",
  engineering: "#7fa9d6", sales: "#ef8f8a", support: "#5dbfae",
};

const GLYPHS: Record<Coat, string> = {
  main: '<path d="M89 147l8 8 14-17"/>',
  marketing: '<path d="M89 143h6l13-7v20l-13-7h-6z"/>',
  operations: '<path d="M88 140l3 3 5-6M88 152l3 3 5-6M101 141h11M101 153h11"/>',
  research: '<circle cx="98" cy="144" r="7"/><path d="M103 149l7 7"/>',
  engineering: '<path d="M94 138l-8 8 8 8M106 138l8 8-8 8"/>',
  sales: '<path d="M88 141h24v14H88zM95 141v-4h10v4"/>',
  support: '<path d="M88 138h24v13h-12l-6 6v-6h-6z"/>',
};

/** The shapes of the head, in the 200 x 200 box that `crew()` draws in. */
export const CREW_PATHS = {
  head: "M100 19C127 19 149 30 158 51C164 64 166 77 165 88L174 97L163 101L165 112L152 112C141 126 121 132 100 132S59 126 48 112L35 112L37 101L26 97L35 88C34 77 36 64 42 51C51 30 73 19 100 19Z",
  ear: "M43 60C33 34 34 8 45 1C54-3 76 14 88 31Z",
  earInner: "M52 42C46 26 47 13 51 12C57 12 68 22 74 31Z",
  earBlush: "M52 42C48 31 47.500 21 49 16C54 22 58 28 62 36Z",
  cheeks: "M20 80C44 76 54 94 68 101C82 90 118 90 132 101C146 94 156 76 180 80V140H20Z",
  visor: "M60 53H140C155 53 161 62 159 76C157 92 146 99 132 97C120 95 113 90 100 90S80 95 68 97C54 99 43 92 41 76C39 62 45 53 60 53Z",
  visorShine: "M54 66C58 60 66 59 82 59",
  mouth: "M100 104V109.500C97 115 90 115 87 111M100 109.500C103 115 110 115 113 111",
  nose: "M90 97C90 93.500 94 92 100 92S110 93.500 110 97C110 102 104 105.500 100 105.500S90 102 90 97Z",
  heart: "M0 9C-13 0-11-11-4-11C-1-11 0-8 0-6C0-8 1-11 4-11C11-11 13 0 0 9Z",
} as const;

/** One SVG element: its tag and its attributes, in the order that `crew()` writes them. */
export type CrewPart = readonly [tag: "path" | "circle" | "rect" | "ellipse", attributes: Readonly<Record<string, string>>];

/** Things to wear. All of them have an ink line of 4 around them, except the lens. */
export const CREW_WEAR = {
  beret: [
    ["path", { d: "M44 42C36 20 66 4 98 8C130 10 148 22 146 34C122 26 74 28 44 42Z", fill: "#c8413b" }],
    ["path", { d: "M92 8q2-9 9-9", fill: "none" }],
  ],
  cap: [
    ["path", { d: "M48 44C50 14 74 4 100 4S150 14 152 44C122 32 78 32 48 44Z", fill: "#3f6b4f" }],
    ["path", { d: "M50 43C34 42 22 47 14 57C36 62 62 54 82 36.500Z", fill: "#31543e" }],
    ["circle", { cx: "100", cy: "4", r: "4", fill: "#31543e" }],
  ],
  beanie: [
    ["path", { d: "M46 47C44 14 72 1 100 1S156 14 154 47C122 34 78 34 46 47Z", fill: "#35507a" }],
    ["path", { d: "M43 50C41 40 44 35 50 33C82 21 118 21 150 33C156 35 159 40 157 50C122 36 78 36 43 50Z", fill: "#4a6a9c" }],
    ["circle", { cx: "100", cy: "-3", r: "9", fill: "#fff3e2" }],
  ],
  headset: [
    ["path", { d: "M36 74C30 -4 170 -4 164 74", fill: "none", "stroke-width": "15" }],
    ["path", { d: "M36 74C30 -4 170 -4 164 74", fill: "none", stroke: "#fff3e2", "stroke-width": "8" }],
    ["rect", { x: "25", y: "62", width: "19", height: "33", rx: "9", fill: "#e2574c" }],
    ["rect", { x: "156", y: "62", width: "19", height: "33", rx: "9", fill: "#e2574c" }],
    ["path", { d: "M34 95C36 116 52 122 68 121", fill: "none", "stroke-width": "4" }],
    ["rect", { x: "65", y: "115", width: "15", height: "11", rx: "5.500", fill: "#e2574c" }],
  ],
  lens: [
    ["circle", { cx: "129", cy: "74", r: "21", fill: "none", stroke: "#2a1a1c", "stroke-width": "9" }],
    ["circle", { cx: "129", cy: "74", r: "21", fill: "none", stroke: "#ffcf6b", "stroke-width": "4.500" }],
    ["path", { d: "M148 86C160 100 160 116 150 128", fill: "none", stroke: "#ffcf6b", "stroke-width": "3" }],
  ],
} as const satisfies Record<string, readonly CrewPart[]>;

const svgText = (parts: readonly CrewPart[]) => parts
  .map(([tag, attributes]) => `<${tag} ${Object.entries(attributes).map(([name, value]) => `${name}="${value}"`).join(" ")}/>`)
  .join("");

// One thing to wear for each job, so nobody has to read the colour.
const WEAR: Partial<Record<Coat, string>> = {
  marketing: svgText(CREW_WEAR.beret),
  operations: svgText(CREW_WEAR.cap),
  engineering: svgText(CREW_WEAR.beanie),
  support: svgText(CREW_WEAR.headset),
};
const LENS = svgText(CREW_WEAR.lens);
const HEART = (x: number, y: number, s: number) => `<path transform="translate(${x} ${y}) scale(${s})" d="${CREW_PATHS.heart}"/>`;

let crewCount = 0;
function limb(d: string, coat: string, px: number, py: number): string {
  return `<path d="${d}" stroke="${INK}" stroke-width="27"/><path d="${d}" stroke="${coat}" stroke-width="20"/>`
    + `<circle cx="${px}" cy="${py}" r="9.600" fill="${CREAM}" stroke="none"/><path d="M${px - 3.500} ${py + 8}v-4M${px + 3.500} ${py + 8}v-4" stroke="${INK}" stroke-width="1.800" opacity=".5"/>`;
}

export interface CrewOptions {
	coat?: Coat;
	state?: CrewState;
	/** Accessible name. Without one the drawing is hidden from assistive technology. */
	label?: string;
	/** Crop to the face, for small sizes. */
	head?: boolean;
}

export function crew({ coat = "main", state = "idle", label = "", head = false }: CrewOptions = {}): string {
  const c = COATS[coat], id = `shiba${++crewCount}`;
  const BODY = "M72 124H128C141 141 149 163 147 184C146 200 137 207 124 207H76C63 207 54 200 53 184C51 163 59 141 72 124Z";
  const ear = `<path d="${CREW_PATHS.ear}" fill="${c}" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/><path d="${CREW_PATHS.earInner}" fill="${CREAM}"/><path d="${CREW_PATHS.earBlush}" fill="#e8a58f" opacity=".75"/>`;
  const shade = `fill="none" stroke="${INK}" opacity=".13"`;
  return `<svg class="crew${head ? " face" : ""}" data-state="${state}" style="--p:-${(crewCount * 1.37 % 6).toFixed(2)}s${head ? ";overflow:hidden" : ""}" viewBox="${head ? "6 -18 188 188" : "-26 -26 256 256"}" ${label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"'}>
<defs><clipPath id="${id}h"><path d="${CREW_PATHS.head}"/></clipPath><clipPath id="${id}b"><path d="${BODY}"/></clipPath></defs>
<ellipse class="shade" cx="102" cy="214" rx="66" ry="7" fill="#070506" opacity=".42"/>
<g class="hop">
  <g class="tail" fill="none" stroke-linecap="round">
    <path d="M134 188C184 194 208 160 196 130C186 106 152 112 158 138" stroke="${INK}" stroke-width="36"/>
    <path d="M134 188C184 194 208 160 196 130C186 106 152 112 158 138" stroke="${c}" stroke-width="28"/>
    <path d="M192 137C188 116 160 118 164 137" stroke="${CREAM}" stroke-width="13"/>
    <circle class="halo" cx="163" cy="141" r="17" stroke="none"/><circle class="lamp" cx="163" cy="141" r="9" stroke="${INK}" stroke-width="3.600"/>
  </g>
  <g class="body">
    <path d="${BODY}" fill="${c}"/>
    <g clip-path="url(#${id}b)"><path d="M74 124H126C133 146 133 164 124 177L113 172L107 184L100 175L93 184L87 172L76 177C67 164 67 146 74 124Z" fill="${CREAM}"/><ellipse cx="88" cy="156" rx="58" ry="54" stroke-width="22" ${shade}/></g>
    <path d="${BODY}" fill="none" stroke="${INK}" stroke-width="4"/>
  </g>
  <g class="foot l"><path d="M57 208C55 195 65 190 76 190S96 195 95 208C94 215 58 215 57 208Z" fill="${CREAM}" stroke="${INK}" stroke-width="4"/><path d="M69 211v-7M76 211v-7M83 211v-7" stroke="${INK}" stroke-width="2.600" stroke-linecap="round" opacity=".5"/></g>
  <g class="foot r"><path d="M105 208C104 195 113 190 124 190S145 195 143 208C142 215 106 215 105 208Z" fill="${CREAM}" stroke="${INK}" stroke-width="4"/><path d="M117 211v-7M124 211v-7M131 211v-7" stroke="${INK}" stroke-width="2.600" stroke-linecap="round" opacity=".5"/></g>
  <g fill="none" stroke-linecap="round">
    <g class="arm rest">${limb("M62 148Q48 158 48 174", c, 48, 176)}</g>
    <g class="arm rest two">${limb("M138 148Q152 158 152 174", c, 152, 176)}</g>
    <g class="arm hold">${limb("M138 148Q152 158 152 174", c, 152, 176)}</g>
    <g class="arm think">${limb("M62 148Q48 158 48 174", c, 48, 176)}</g>
    <g class="arm love">${limb("M62 148Q50 156 74 164", c, 78, 164)}${limb("M138 148Q150 156 126 164", c, 122, 164)}</g>
  </g>
  <g class="neck" stroke="${INK}" stroke-width="4" stroke-linejoin="round"><path d="M57 119Q100 142 143 119L138 133Q121 142 105 164Q100 170 95 164Q79 142 62 133Z" fill="${SCARF}"/><path d="M62 126Q100 146 138 126" fill="none" stroke="#fff" stroke-width="2.600" opacity=".35"/></g>
  <g fill="none" stroke="${CREAM}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">${GLYPHS[coat]}</g>
  <g class="head">
    <g class="ear l">${ear}</g><g transform="matrix(-1 0 0 1 200 0)"><g class="ear r">${ear}</g></g>
    <path d="${CREW_PATHS.head}" fill="${c}"/>
    <g clip-path="url(#${id}h)">
      <path d="${CREW_PATHS.cheeks}" fill="${CREAM}"/>
      <ellipse cx="86" cy="58" rx="84" ry="82" stroke-width="24" ${shade}/>
      <ellipse cx="74" cy="33" rx="27" ry="8" fill="#fff" opacity=".22" transform="rotate(-16 74 33)"/>
    </g>
    <path d="${CREW_PATHS.head}" fill="none" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
    <g class="brows" fill="${CREAM}"><ellipse cx="74" cy="43" rx="9" ry="5" transform="rotate(-10 74 43)"/><ellipse cx="126" cy="43" rx="9" ry="5" transform="rotate(10 126 43)"/></g>
    <path d="${CREW_PATHS.visor}" fill="#17131a" stroke="${INK}" stroke-width="3.600"/>
    <path d="${CREW_PATHS.visorShine}" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".28"/>
    <path d="M148 84C144 90 138 91 132 90" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".12"/>
    <g class="look">
      <g class="eyes e-idle" fill="${LED}"><rect x="65" y="62" width="14" height="24" rx="7"/><rect x="121" y="62" width="14" height="24" rx="7"/><g fill="#17131a"><circle cx="75" cy="68" r="2.600"/><circle cx="131" cy="68" r="2.600"/></g></g>
      <g class="eyes e-thinking" fill="${LED}"><circle cx="72" cy="75" r="5.500"/><circle cx="100" cy="72" r="5.500"/><circle cx="128" cy="75" r="5.500"/></g>
      <g class="eyes e-asking" fill="${LED}"><circle cx="71" cy="74" r="13"/><circle cx="129" cy="74" r="13"/><g fill="#17131a"><circle cx="73" cy="73" r="7.500"/><circle cx="127" cy="73" r="7.500"/></g><circle cx="76" cy="69.500" r="3"/><circle cx="130" cy="69.500" r="3"/><circle cx="70" cy="77" r="1.500"/><circle cx="124" cy="77" r="1.500"/></g>
      <g class="eyes e-done" fill="none" stroke="${LED}" stroke-width="6.500" stroke-linecap="round"><path d="M60 81Q71 62 82 81"/><path d="M118 81Q129 62 140 81"/></g>
      <g class="eyes e-love" fill="#ff8f9c">${HEART(71, 76, 1.15)}${HEART(129, 76, 1.15)}</g>
    </g>
    <g fill="#f59a86" opacity=".7"><ellipse cx="50" cy="105" rx="8.500" ry="5"/><ellipse cx="150" cy="105" rx="8.500" ry="5"/></g>
    <ellipse cx="100" cy="107" rx="27" ry="17.500" fill="#fffaf2"/>
    <g fill="none" stroke="${INK}" stroke-width="3.200" stroke-linecap="round"><g class="m-soft"><path d="${CREW_PATHS.mouth}"/></g><g class="m-small"><ellipse cx="100" cy="113" rx="4" ry="3.400" fill="${INK}"/></g></g>
    <g class="m-open"><path d="M86 108.500H114C113 121 107 126 100 126S87 121 86 108.500Z" fill="#7a2a2c" stroke="${INK}" stroke-width="3.200" stroke-linejoin="round"/><path d="M92 120C95 115.500 105 115.500 108 120C105.500 124 94.500 124 92 120Z" fill="#f58d86"/></g>
    <path d="${CREW_PATHS.nose}" fill="${INK}"/><ellipse cx="96.500" cy="95.500" rx="3.200" ry="1.600" fill="#fff" opacity=".55"/>
    <g class="wear" stroke="${INK}" stroke-width="4" stroke-linejoin="round" stroke-linecap="round">${WEAR[coat] || ""}</g>${coat === "research" ? LENS : ""}
  </g>
  <g fill="none" stroke-linecap="round">
    <g class="arm hold front">${limb("M61 150Q38 158 24 142", c, 22, 139)}</g>
    <g class="arm think front">${limb("M139 150Q146 134 128 126", c, 125, 125)}</g>
  </g>
  <g class="card ask"><g transform="rotate(-8 14 104)"><rect x="-22" y="72" width="72" height="56" rx="8" fill="#fff" stroke="${INK}" stroke-width="4"/><path d="M-11 86h40M-11 96h28" stroke="#cbbfb4" stroke-width="4.600" stroke-linecap="round"/><rect class="go" x="-11" y="106" width="28" height="12" rx="6"/><rect x="22" y="106" width="17" height="12" rx="6" fill="#eadfd4"/></g></g>
  <g class="card ok"><g transform="rotate(-8 14 104)"><rect x="-22" y="72" width="72" height="56" rx="8" fill="#fff" stroke="${INK}" stroke-width="4"/><circle cx="14" cy="100" r="18" fill="#1f9d6b"/><path d="M6 100l6 7 11-14" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></g></g>
  <g class="hearts" fill="#ff8f9c" stroke="${INK}" stroke-width="1.600"><g>${HEART(16, 30, 1.1)}</g><g>${HEART(186, 18, 1.35)}</g><g>${HEART(100, -12, .9)}</g></g>
</g></svg>`;
}
