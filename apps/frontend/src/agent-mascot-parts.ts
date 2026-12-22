import type { AgentMascotAcc, AgentMascotEyes, AgentMascotShape } from "@shiba/shared";
import { CREW_COLORS, CREW_WEAR, type CrewPart } from "@shiba/shared/crew-art";

/**
 * What each saved part of a look draws, and the words for it in the pickers.
 * The ids are older than the crew art, so a label says what a person sees.
 * All shapes are in the 200 x 200 box of the crew head, and the parent group
 * draws an ink line around them.
 */
export interface MascotPart {
  label: string;
  /** Drawn behind the head: things around the neck. */
  behind?: readonly CrewPart[];
  parts: readonly CrewPart[];
}

const { cream: CREAM, gold: GOLD, red: RED, scarf: BLUE } = CREW_COLORS;
const NAVY = "#35507a";

/** Things to wear. The first five are on the website too; the others are in the same style. */
export const MASCOT_WEAR: Record<AgentMascotAcc, MascotPart> = {
  none: { label: "Nothing", parts: [] },
  megaphone: { label: "Red beret", parts: CREW_WEAR.beret },
  coffee: { label: "Green cap", parts: CREW_WEAR.cap },
  wrench: { label: "Blue beanie", parts: CREW_WEAR.beanie },
  headset: { label: "Headset", parts: CREW_WEAR.headset },
  loupe: { label: "Gold lens", parts: CREW_WEAR.lens },
  pen: {
    label: "Pencil",
    parts: [
      ["path", { d: "M131 59L128 45L159 5L170 13L139 54Z", fill: GOLD }],
      ["path", { d: "M131 59L128 45L139 54Z", fill: CREAM }],
      ["path", { d: "M159 5L164-2Q168-6 173-2T176 6L170 13Z", fill: "#ef8f8a" }],
    ],
  },
  clipboard: {
    label: "Captain cap",
    parts: [
      ["path", { d: "M46 34C30 22 40 4 64 1C88-2 112-2 136 1C160 4 170 22 154 34C122 24 78 24 46 34Z", fill: CREAM }],
      ["path", { d: "M48 48C45 42 44 36 46 31C80 21 120 21 154 31C156 36 155 42 152 48C122 37 78 37 48 48Z", fill: NAVY }],
      ["path", { d: "M58 45C74 32 126 32 142 45C126 54 74 54 58 45Z", fill: "#24385a" }],
      ["circle", { cx: "100", cy: "22", r: "9", fill: GOLD }],
    ],
  },
  compass: {
    label: "Goggles",
    parts: [
      ["path", { d: "M43 50C41 42 43 36 47 32C80 14 120 14 153 32C157 36 159 42 157 50C122 32 78 32 43 50Z", fill: "#8a5a3c" }],
      ["circle", { cx: "78", cy: "29", r: "18", fill: GOLD }],
      ["circle", { cx: "122", cy: "29", r: "18", fill: GOLD }],
      ["circle", { cx: "78", cy: "29", r: "10.500", fill: "#8fd3ee", "stroke-width": "3" }],
      ["circle", { cx: "122", cy: "29", r: "10.500", fill: "#8fd3ee", "stroke-width": "3" }],
    ],
  },
  chart: {
    label: "Top hat",
    parts: [
      ["path", { d: "M68 34L63-8Q100-18 137-8L132 34Q100 42 68 34Z", fill: "#7a4f8c" }],
      ["path", { d: "M67 26L65.500 13Q100 21 134.500 13L133 26Q100 34 67 26Z", fill: GOLD }],
      ["path", { d: "M40 35C56 44 144 44 160 35C160 50 128 52 100 52S40 50 40 35Z", fill: "#7a4f8c" }],
    ],
  },
  list: {
    label: "Graduation cap",
    parts: [
      ["path", { d: "M54 47C52 30 58 20 64 16H136C142 20 148 30 146 47C122 35 78 35 54 47Z", fill: "#6d2f45" }],
      ["path", { d: "M100-12L166 9L100 31L34 9Z", fill: "#93405d" }],
      ["path", { d: "M100 9L154 14V33", fill: "none", stroke: GOLD }],
      ["path", { d: "M149 32H159L161 47H147Z", fill: GOLD, "stroke-width": "3" }],
    ],
  },
  bag: {
    label: "Bowler hat",
    parts: [
      ["path", { d: "M58 38C54 4 76-7 100-7S146 4 142 38Q100 48 58 38Z", fill: "#7d5a44" }],
      ["path", { d: "M57.500 33C57 29 57 26 58 21Q100 32 142 21C143 26 143 29 142.500 33Q100 44 57.500 33Z", fill: CREAM }],
      ["path", { d: "M36 32C52 42 148 42 164 32C163 48 134 51 100 51S37 48 36 32Z", fill: "#7d5a44" }],
    ],
  },
  check: {
    label: "Hard hat",
    parts: [
      ["path", { d: "M49 42C50 12 74 1 100 1S150 12 151 42C122 32 78 32 49 42Z", fill: "#ffd23f" }],
      ["path", { d: "M87 34C85 18 86 4 89-5H111C114 4 115 18 113 34Z", fill: "#ffe58a" }],
      ["path", { d: "M36 50C38 38 62 31 100 31S162 38 164 50C128 40 72 40 36 50Z", fill: "#ffd23f" }],
    ],
  },
};

const BOW = "M50 27C40 14 26 12 23 20C20 28 24 40 30 41C38 42 46 36 50 31C56 38 66 43 72 39C77 34 76 22 70 18C63 15 55 21 50 27Z";
const petal = (cx: string, cy: string): CrewPart => ["circle", { cx, cy, r: "8", fill: "#fff", "stroke-width": "3" }];

/** Small marks. They stay away from the hats, so a mark and a hat show together. */
export const MASCOT_MARKS: Record<AgentMascotShape, MascotPart> = {
  pointed: { label: "Plain", parts: [] },
  round: {
    label: "Bell collar",
    behind: [["path", { d: "M54 108Q100 140 146 108L142 126Q100 158 58 126Z", fill: RED }]],
    parts: [
      ["circle", { cx: "100", cy: "139", r: "10", fill: GOLD }],
      ["path", { d: "M100 140V147", fill: "none", "stroke-width": "3" }],
    ],
  },
  bean: {
    label: "Bow tie",
    parts: [
      ["path", { d: "M100 138L74 126C69 132 69 144 74 150L100 138L126 126C131 132 131 144 126 150Z", fill: "#8458b3" }],
      ["rect", { x: "93", y: "131", width: "14", height: "14", rx: "5", fill: "#a57bd0" }],
    ],
  },
  cloud: { label: "Pink bow", parts: [["path", { d: BOW, fill: "#ff9ec7" }], ["circle", { cx: "50", cy: "29", r: "6", fill: "#ffc4dd", "stroke-width": "3" }]] },
  hex: { label: "Ear tag", parts: [["path", { d: "M40 12L50 17V28L40 33L30 28V17Z", fill: GOLD }]] },
  squircle: {
    label: "Blue scarf",
    behind: [["path", { d: "M50 106Q100 136 150 106L147 127Q124 141 108 149Q100 153 92 149Q76 141 53 127Z", fill: BLUE }]],
    parts: [],
  },
  pebble: {
    label: "Freckles",
    parts: ([["47", "105"], ["57", "101"], ["57", "112"], ["153", "105"], ["143", "101"], ["143", "112"]] as const)
      .map(([cx, cy]): CrewPart => ["circle", { cx, cy, r: "3.600", fill: "#c4673f", stroke: "none" }]),
  },
  egg: {
    label: "Flower",
    parts: [
      petal("46", "17"), petal("57", "25"), petal("53", "38"), petal("39", "38"), petal("35", "25"),
      ["circle", { cx: "46", cy: "29", r: "7", fill: GOLD, "stroke-width": "3" }],
    ],
  },
  capsule: { label: "Two-tone ears", parts: [] },
};

export const MASCOT_EYE_LABELS: Record<AgentMascotEyes, string> = {
  pill: "Calm", big: "Big eyes", happy: "Happy", wink: "Wink", surprised: "Surprised",
  squint: "Focused", sleepy: "Sleepy", heart: "Hearts", star: "Stars", code: "Code",
};
