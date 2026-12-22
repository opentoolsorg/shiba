// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useVoiceInput } from "./useVoiceInput";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function microphone() {
  const track = { stop: vi.fn() };
  let allow = () => {};
  const ready = new Promise<void>((resolve) => { allow = resolve; });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: () => ready.then(() => ({ getTracks: () => [track] })) } });
  vi.stubGlobal("MediaRecorder", class {
    mimeType = "audio/webm";
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    start() {}
    stop() {
      this.ondataavailable?.({ data: new Blob(["sound"]) });
      this.onstop?.();
    }
  });
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  return { track, allow, fetchMock };
}

it.each(["while it records", "before the microphone opens"])("releases the microphone when the screen goes away %s", async (when) => {
  const { track, allow, fetchMock } = microphone();
  const { result, unmount } = renderHook(() => useVoiceInput({ onTranscript: () => {} }));
  act(() => result.current.toggle());
  if (when === "while it records") {
    await act(async () => allow());
    expect(result.current.recording).toBe(true);
    unmount();
  } else {
    unmount();
    await act(async () => allow());
  }
  expect(track.stop).toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});
