import { expect, it } from "vitest";
import { quoteFinder } from "../src/jobs/quotes.js";

const find = quoteFinder(
  "We will send options by May 10. We did not agree to lower the price of hosting.\nLee: “Fine,  I'll check it” today.\n来週の火曜日までに見積もりをお送りします。",
);

it.each([
  ["we will send options by may 10", "We will send options by May 10."],
  ["send options by May 1", null],
  // The complete sentence shows that nobody agreed.
  ["agree to lower the price", "We did not agree to lower the price of hosting."],
  ['"Fine, I\u2019ll check it"', "Lee: “Fine,  I'll check it” today."],
  [
    "by May 10. We did not agree",
    "We will send options by May 10. We did not agree to lower the price of hosting.",
  ],
  ["火曜日までに見積もりをお送り", "来週の火曜日までに見積もりをお送りします。"],
  ["May 10", null],
  [null, null],
])("finds a quote only as complete words, and returns its sentence: %s", (quote, line) => {
  expect(find(quote)).toBe(line);
});
