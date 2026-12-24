import "@testing-library/jest-dom/vitest";
import { configure } from "@testing-library/react";
import { afterEach } from "vitest";
import { forgetAnswers } from "./last-answers";
import { clearSharedGets } from "./live-status";

// Browser-inspector rendering made the app shell heavier; CI workers can need
// more than the one-second default even though local workers resolve quickly.
configure({ asyncUtilTimeout: 5_000 });

// A shared read stays joinable for a moment after it answers; a test that stubs
// fetch must never join the previous test's response or see its pages.
afterEach(() => {
  clearSharedGets();
  forgetAnswers();
});
