import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { computerClickInputSchema } from "@shiba/shared";
import { resolveComputerTarget } from "../src/computer.js";
import type { ExecResult, SandboxOps } from "../src/runtime.js";
import { runScreenAction, ScreenActionError, screenActionArgv } from "../src/screen-control.js";

function fakeOps(stdout: string): SandboxOps {
  return {
    exec: vi.fn(async (): Promise<ExecResult> => ({ stdout, stderr: "", exitCode: 0 })),
    gitCheckout: async () => {},
    writeFile: async () => {},
    readFile: async () => ({ kind: "utf8", content: "" }),
  };
}

describe("computer target resolution", () => {
  it("maps the default/cloud target to the cloud sandbox placement and refuses local explicitly", () => {
    expect(resolveComputerTarget(undefined)).toEqual({ ok: true, placement: "cloud-sandbox" });
    expect(resolveComputerTarget("cloud")).toEqual({ ok: true, placement: "cloud-sandbox" });
    expect(resolveComputerTarget("local")).toMatchObject({ ok: false, status: 409, code: "computer_target_unsupported" });
    expect(resolveComputerTarget("elsewhere")).toMatchObject({ ok: false, status: 400, code: "computer_target_invalid" });
  });
});

describe("cua-style computer actions", () => {
  it("accepts either a window element token or a coordinate pair for click", () => {
    expect(computerClickInputSchema.safeParse({ runId: "r", elementToken: "window:123" }).success).toBe(true);
    expect(computerClickInputSchema.safeParse({ runId: "r", x: 1, y: 2 }).success).toBe(true);
    expect(computerClickInputSchema.safeParse({ runId: "r" }).success).toBe(false);
    expect(computerClickInputSchema.safeParse({ runId: "r", x: 1, y: 2, elementToken: "window:123" }).success).toBe(false);
    expect(screenActionArgv({ type: "click", elementToken: "window:123", clicks: 2, button: "right" })).toEqual([
      ["computer", "click", "window:123", "2", "3"],
    ]);
  });

  it("validates the expanded action vocabulary into bounded argv", () => {
    expect(screenActionArgv({ type: "drag", x1: 1, y1: 2, x2: 30, y2: 40 })).toEqual([
      ["xdotool", "mousemove", "1", "2", "mousedown", "1", "mousemove", "30", "40", "mouseup", "1"],
    ]);
    expect(screenActionArgv({ type: "hotkey", keys: "ctrl+shift+t" })).toEqual([["xdotool", "key", "ctrl+shift+t"]]);
    expect(screenActionArgv({ type: "zoom" })).toEqual([
      ["scrot", "-u", "-o", "/tmp/shiba-screen.png"],
      ["base64", "-w0", "/tmp/shiba-screen.png"],
    ]);
    expect(screenActionArgv({ type: "list_windows" })).toEqual([["computer", "windows"]]);
    expect(screenActionArgv({ type: "accessibility_tree" })).toEqual([["computer", "tree"]]);
    expect(screenActionArgv({ type: "launch_app", app: "browser" })).toEqual([["computer", "launch", "browser"]]);
    expect(screenActionArgv({ type: "focus_window", window: "Editor" })).toEqual([["computer", "focus", "Editor"]]);
  });

  it("rejects malformed element, drag, hotkey, and window input before argv", () => {
    for (const action of [
      { type: "click", elementToken: "window:01" },
      { type: "click", elementToken: "window:1", x: 1, y: 1 },
      { type: "click" },
      { type: "drag", x1: 0, y1: 0, x2: 1280, y2: 0 },
      { type: "hotkey", keys: "ctrl+c Return" },
      { type: "launch_app", app: "terminal" },
      { type: "focus_window", window: "bad\nwindow" },
    ]) {
      expect(() => screenActionArgv(action as never)).toThrow(ScreenActionError);
    }
  });

  it("parses JSON action output and preserves a typed driver refusal", async () => {
    const refusal = JSON.stringify({ ok: false, error: "No matching window." });
    await expect(runScreenAction(fakeOps(refusal), { type: "focus_window", window: "missing" }, "agent"))
      .resolves.toEqual({ ok: false, data: { ok: false, error: "No matching window." } });
    const inventory = JSON.stringify({ windows: [] });
    await expect(runScreenAction(fakeOps(inventory), { type: "list_windows" }, "agent"))
      .resolves.toEqual({ ok: true, data: { windows: [] } });
  });
});

describe("in-sandbox computer driver validation", () => {
  const driver = fileURLToPath(new URL("../scripts/run-computer.py", import.meta.url));
  const evaluate = (source: string) => {
    const loader = `
import importlib.util, json, sys, types
pil = types.ModuleType('PIL')
image = types.ModuleType('PIL.Image')
draw = types.ModuleType('PIL.ImageDraw')
pil.Image = image
pil.ImageDraw = draw
sys.modules['PIL'] = pil
sys.modules['PIL.Image'] = image
sys.modules['PIL.ImageDraw'] = draw
spec = importlib.util.spec_from_file_location('driver', ${JSON.stringify(driver)})
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
${source}
`;
    const run = spawnSync("python3", ["-c", loader], { encoding: "utf8" });
    expect(run.status, run.stderr).toBe(0);
    return JSON.parse(run.stdout) as unknown;
  };

  it("round-trips only the approved drag, hotkey, and element-click argv shapes", () => {
    const result = evaluate(`
out = {
  'element': mod.tool_argv('click', {'elementToken':'window:123','clicks':2,'button':'right'}),
  'drag': mod.action_argv(mod.tool_argv('drag', {'x1':1,'y1':2,'x2':30,'y2':40})),
  'hotkey': mod.action_argv(mod.tool_argv('hotkey', {'keys':'ctrl+shift+t'})),
  'tree': mod.action_argv(mod.tool_argv('accessibility_tree', {})),
}
for bad in (
    lambda: mod.tool_argv('click', {'elementToken':'window:01'}),
    lambda: mod.tool_argv('click', {'x':1}),
    lambda: mod.tool_argv('focus_window', {'window':'bad\\nwindow'}),
    lambda: mod.action_argv([['computer','exec','id']]),
):
    try:
        bad()
    except mod.ComputerError:
        pass
    else:
        raise AssertionError('invalid computer argv accepted')
print(json.dumps(out))
`) as Record<string, unknown>;
    expect(result.element).toEqual([["computer", "click", "window:123", "2", "3"]]);
    expect(result.drag).toEqual(["input", [[
      "xdotool", "mousemove", "1", "2", "mousedown", "1", "mousemove", "30", "40", "mouseup", "1",
    ]]]);
    expect(result.hotkey).toEqual(["input", [["xdotool", "key", "ctrl+shift+t"]]]);
    expect(result.tree).toEqual(["query", "tree"]);
  });

  it("excludes the X11 root window before applying the window inventory limit", () => {
    const result = evaluate(`
def xq(argv, timeout=5):
    key = ' '.join(argv)
    return {
      'xwininfo -root -int': 'xwininfo: Window id: 123 (the root window) "shiba"\\n',
      'xdotool search --onlyvisible --name ': '123\\n456\\n',
      'xdotool getactivewindow': '456\\n',
      'xdotool getwindowname 456': 'Browser\\n',
      'xdotool getwindowpid 456': '789\\n',
      'xdotool getwindowgeometry --shell 456': 'X=10\\nY=20\\nWIDTH=300\\nHEIGHT=200\\n',
    }.get(key, '')
mod.x_query = xq
mod.WINDOW_LIMIT = 1
tree = mod.accessibility_tree()
assert len(tree['windows']) == 1
assert tree['windows'][0]['id'] == 456
assert all(element['elementToken'] != 'window:123' for element in tree['elements'])
print(json.dumps({'ok': True}))
`);
    expect(result).toEqual({ ok: true });
  });

  it("builds honest window-level accessibility elements and focuses them before clicking", () => {
    const result = evaluate(`
def xq(argv, timeout=5):
    key = ' '.join(argv)
    return {
      'xdotool search --onlyvisible --name ': '123\\n',
      'xdotool getactivewindow': '123\\n',
      'xdotool getwindowname 123': 'Browser\\n',
      'xdotool getwindowpid 123': '456\\n',
      'xdotool getwindowgeometry --shell 123': 'X=10\\nY=20\\nWIDTH=300\\nHEIGHT=200\\n',
    }.get(key, '')
mod.x_query = xq
calls = []
def xc(argv, **kwargs):
    calls.append(argv)
    return 0
mod.x_command = xc
tree = mod.accessibility_tree()
click = mod.click_element('window:123', '1', '1')
assert tree['elements'][0]['elementToken'] == 'window:123'
assert tree['elements'][0]['frame'] == {'x': 10, 'y': 20, 'width': 300, 'height': 200}
assert 'AT-SPI controls' in tree['approximation']
assert click == {'ok': True, 'elementToken': 'window:123', 'x': 160, 'y': 120}
assert calls == [
  ['xdotool', 'windowactivate', '123'],
  ['xdotool', 'windowraise', '123'],
  ['xdotool', 'mousemove', '160', '120'],
  ['xdotool', 'click', '1'],
]
print(json.dumps({'ok': True}))
`);
    expect(result).toEqual({ ok: true });
  });

  it("does not click a window element that cannot become active", () => {
    const result = evaluate(`
def xq(argv, timeout=5):
    key = ' '.join(argv)
    return {
      'xdotool search --onlyvisible --name ': '123\\n',
      'xdotool getactivewindow': '999\\n',
      'xdotool getwindowname 123': 'Browser\\n',
      'xdotool getwindowpid 123': '456\\n',
      'xdotool getwindowgeometry --shell 123': 'X=10\\nY=20\\nWIDTH=300\\nHEIGHT=200\\n',
    }.get(key, '')
mod.x_query = xq
calls = []
def xc(argv, **kwargs):
    calls.append(argv)
    return 0
mod.x_command = xc
click = mod.click_element('window:123', '1', '1')
assert click['ok'] is False
assert 'could not be focused' in click['error']
assert calls == [['xdotool', 'windowactivate', '123'], ['xdotool', 'windowraise', '123']]
print(json.dumps({'ok': True}))
`);
    expect(result).toEqual({ ok: true });
  });
});
