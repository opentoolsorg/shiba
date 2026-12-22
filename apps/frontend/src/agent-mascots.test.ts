import { describe, expect, it } from "vitest";
import {
  AGENT_MASCOT_ROLE_LOOKS,
  AGENT_TEMPLATES,
  CUSTOM_AGENT_MASCOT_PRESETS,
  CUSTOM_AGENT_ROLE_TEMPLATE_IDS,
  defaultLookFor,
  mascotLookForPreset,
  normalizeAgentMascotLook,
  randomMascotLook,
  resolveAgentMascotLook,
  SHIBA_MASCOT_LOOK,
} from "@shiba/shared";
import { COATS, CREW_WEAR, crew, type Coat, type CrewPart } from "@shiba/shared/crew-art";
import { MASCOT_WEAR } from "./agent-mascot-parts";
import type { EmployeeRole } from "./employee-templates";
import { agentMascotPreset, avatarStatusFromTask, mascotExpression } from "./agent-mascots";

const key = (look: { shape: string; color: string; eyes: string; acc: string }) => `${look.shape}|${look.color}|${look.eyes}|${look.acc}`;

describe("agent mascot looks", () => {
  it("normalizes a complete look and coerces invalid parts", () => {
    expect(normalizeAgentMascotLook({ shape: "hex", color: "#C4A574", eyes: "star", acc: "pen" })).toEqual({
      shape: "hex", color: "#c4a574", eyes: "star", acc: "pen",
    });
    expect(normalizeAgentMascotLook({ shape: "nope", color: "crimson", eyes: "happy", acc: "mug" })).toEqual({
      shape: "round", color: "#f4e2c4", eyes: "happy", acc: "none",
    });
    expect(normalizeAgentMascotLook({ color: "red" })?.color).toBe("#a65a3a");
    expect(normalizeAgentMascotLook({ color: "#112233" })).toEqual({
      shape: "round", color: "#112233", eyes: "pill", acc: "none",
    });
    expect(normalizeAgentMascotLook(null)).toBeUndefined();
    expect(normalizeAgentMascotLook("hero")).toBeUndefined();
    expect(normalizeAgentMascotLook({ shape: "javascript:alert(1)" })).toBeUndefined();
    expect(normalizeAgentMascotLook({ shape: "pebble", color: "#7ec8e3", eyes: "happy", acc: "none" })?.shape).toBe("pebble");
    expect(normalizeAgentMascotLook({ color: "sky" })?.color).toBe("#7ec8e3");
  });

  it("shuffles and seeds friendly random looks", () => {
    const a = randomMascotLook("seed-a");
    const b = randomMascotLook("seed-b");
    expect(a).toEqual(randomMascotLook("seed-a"));
    expect(a).not.toEqual(b);
    expect(a.shape).toBeTruthy();
    expect(a.color).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("gives every catalog template and employee role a distinct default", () => {
    const templates = AGENT_TEMPLATES.map((template) => key(defaultLookFor(template.id)));
    expect(new Set(templates).size).toBe(AGENT_TEMPLATES.length);
    const roles = CUSTOM_AGENT_ROLE_TEMPLATE_IDS.map((role) => key(defaultLookFor(`role-${role}`, role)));
    expect(new Set(roles).size).toBe(CUSTOM_AGENT_ROLE_TEMPLATE_IDS.length);
    expect(new Set([...templates, ...roles]).size).toBe(templates.length + roles.length);
    expect(defaultLookFor("coding-coworker")).toEqual(mascotLookForPreset("hero"));
    expect(defaultLookFor("pr-reviewer")).toEqual(mascotLookForPreset("sunglasses"));
    expect(defaultLookFor("shiba")).toEqual(SHIBA_MASCOT_LOOK);
    expect([...templates, ...roles]).not.toContain(key(SHIBA_MASCOT_LOOK));
    expect(defaultLookFor("custom-123", "design")).toEqual(AGENT_MASCOT_ROLE_LOOKS.design!);
  });

  it("maps sticker presets onto unique looks and hashes unknown ids stably", () => {
    const presets = CUSTOM_AGENT_MASCOT_PRESETS.map((preset) => key(mascotLookForPreset(preset)));
    expect(new Set(presets).size).toBe(CUSTOM_AGENT_MASCOT_PRESETS.length);
    const first = defaultLookFor("zzz-unknown");
    const second = defaultLookFor("yyy-unknown");
    expect(first).toEqual(defaultLookFor("zzz-unknown"));
    expect(key(first)).not.toBe(key(second));
    expect(resolveAgentMascotLook({ id: "coding-coworker", preset: "sleeping" })).toEqual(mascotLookForPreset("sleeping"));
    expect(resolveAgentMascotLook({
      id: "coding-coworker",
      preset: "sleeping",
      look: { shape: "bean", color: "#6e8b6a", eyes: "wink", acc: "coffee" },
    })).toEqual({ shape: "bean", color: "#6e8b6a", eyes: "wink", acc: "coffee" });
    expect(resolveAgentMascotLook({ id: "renamed-slug", role: "custom", fallbackId: "custom-123" })).toEqual(defaultLookFor("custom-123"));
  });

  it("hashes names and roles inherited from Object.prototype", () => {
    for (const name of ["constructor", "toString", "hasOwnProperty", "__proto__"]) {
      const look = defaultLookFor(name);
      expect(look).toEqual(resolveAgentMascotLook({ id: name }));
      expect(look.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(defaultLookFor(name, name)).toEqual(look);
      expect(resolveAgentMascotLook({ id: name, role: name })).toEqual(look);
    }
  });
  it("does not treat inherited preset names as known templates", () => {
    expect(CUSTOM_AGENT_MASCOT_PRESETS).toContain(agentMascotPreset("constructor"));
    expect(CUSTOM_AGENT_MASCOT_PRESETS).toContain(agentMascotPreset("unknown", "toString" as EmployeeRole));
  });

  it("dresses a role like the same job on the website", () => {
    const wears = { marketing: "beret", operations: "cap", engineering: "beanie", support: "headset", research: "lens", sales: null } as const satisfies Record<Exclude<Coat, "main">, keyof typeof CREW_WEAR | null>;
    for (const [role, wear] of Object.entries(wears) as [keyof typeof wears, keyof typeof CREW_WEAR | null][]) {
      const look = AGENT_MASCOT_ROLE_LOOKS[role]!;
      expect(look.color, role).toBe(COATS[role]);
      expect(look.eyes, role).toBe("pill");
      expect(MASCOT_WEAR[look.acc].parts, role).toEqual(wear ? CREW_WEAR[wear] : []);
      // The website draws the same things for this job, and nothing else.
      const drawing = crew({ coat: role });
      for (const [name, parts] of Object.entries<readonly CrewPart[]>(CREW_WEAR)) {
        expect(drawing.includes(parts[0]![1].d ?? 'stroke="#ffcf6b"'), `${role} ${name}`).toBe(name === wear);
      }
    }
  });

  it("gives employees with no role and no chosen look their own faces, never the face of Shiba", () => {
    const looks = Array.from({ length: 200 }, (_, index) => defaultLookFor(`3f1c-${index}-employee`));
    expect(new Set(looks.map(key)).size).toBeGreaterThan(190);
    expect(looks.some((look) => look.color === COATS.main)).toBe(false);
  });

  it("draws every role with one silhouette and its own coat", () => {
    const layers = Object.values(AGENT_MASCOT_ROLE_LOOKS);
    expect(layers.length).toBe(CUSTOM_AGENT_ROLE_TEMPLATE_IDS.length + 1);
    expect(new Set(layers.map((look) => look.shape))).toEqual(new Set(["pointed"]));
    expect(new Set(layers.map((look) => look.color)).size).toBe(layers.length);
    expect(AGENT_TEMPLATES.every((template) => defaultLookFor(template.id).shape)).toBe(true);
  });

  it("maps run status onto a live expression", () => {
    expect(mascotExpression(undefined, "happy")).toBe("happy");
    expect(mascotExpression("idle", "happy")).toBe("happy");
    expect(mascotExpression("working", "happy")).toBe("code");
    expect(mascotExpression("waiting", "happy")).toBe("sleepy");
    expect(mascotExpression("needs-approval", "happy")).toBe("surprised");
    expect(mascotExpression("failed", "happy")).toBe("squint");
    expect(mascotExpression("asleep", "pill")).toBe("sleepy");
  });
});

describe("task avatar status", () => {
  it("does not misrepresent review as an approval requirement", () => {
    expect(avatarStatusFromTask("in-review")).toBe("waiting");
    expect(avatarStatusFromTask("needs-approval")).toBe("needs-approval");
    expect(avatarStatusFromTask("waiting-approval")).toBe("needs-approval");
  });
});
