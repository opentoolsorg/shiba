import { expect, it } from "vitest";
import { tidyCampaignLinks } from "./campaign-links";

it("makes tags the same, keeps the rest of the link and names the tags that are missing", () => {
  expect(tidyCampaignLinks(`
https://shop.test/sale?ref=A%20b&UTM_Source=Face Book&utm_medium=Paid_Social&utm_campaign=Diwali  Sale#top
shop.test/a?utm_source=google&utm_campaign={campaignid}&utm_source=Bing
not a link`)).toEqual([
    {
      original: "https://shop.test/sale?ref=A%20b&UTM_Source=Face Book&utm_medium=Paid_Social&utm_campaign=Diwali  Sale#top",
      tidy: "https://shop.test/sale?ref=A%20b&utm_source=face-book&utm_medium=paid-social&utm_campaign=diwali-sale#top",
      missing: [],
    },
    {
      original: "shop.test/a?utm_source=google&utm_campaign={campaignid}&utm_source=Bing",
      tidy: "https://shop.test/a?utm_source=google&utm_campaign={campaignid}",
      missing: ["utm_medium"],
    },
    { original: "not a link", tidy: null, missing: [] },
  ]);
});
