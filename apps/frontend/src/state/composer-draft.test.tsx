// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useComposerDraft } from "./composer-draft";

it("merges work edits and resets only the per-send inputs", () => {
  const { result } = renderHook(useComposerDraft);
  const attachment = { name: "brief.md", sha256: "a".repeat(64), size: 12 };

  act(() => {
    result.current.update({ runTarget: "local", baseBranch: "release" });
    result.current.update({ envVars: [{ name: "REPORT_TOPIC", value: "launch" }], attachments: [attachment] });
    result.current.update((draft) => ({ selectedSkillIds: [...draft.selectedSkillIds, "first"] }));
    result.current.update((draft) => ({ selectedSkillIds: [...draft.selectedSkillIds, "second"] }));
  });
  const selected = result.current.draft;
  expect(selected).toMatchObject({
    runTarget: "local",
    baseBranch: "release",
    envVars: [{ name: "REPORT_TOPIC", value: "launch" }],
    attachments: [attachment],
    selectedSkillIds: ["first", "second"],
  });

  act(() => result.current.reset());
  expect(result.current.draft).toEqual({ ...selected, envVars: [], attachments: [] });
});
