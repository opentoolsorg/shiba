import "@testing-library/jest-dom/vitest";
import { configure } from "@testing-library/react";

// Browser-inspector rendering made the app shell heavier; CI workers can need
// more than the one-second default even though local workers resolve quickly.
configure({ asyncUtilTimeout: 5_000 });
