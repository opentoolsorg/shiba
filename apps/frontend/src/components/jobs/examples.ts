/** Invented input for a person who tries a job for the first time and has nothing at hand. */

export const EXAMPLE_CALL = {
  title: "Example: website call with Harbour Cafe",
  transcript: `Dana (Harbour Cafe): Thanks for the call. The new website has to be live before we open the second cafe on March 3.
Sam (agency): That works. I will send the first page designs by Friday.
Dana: Good. We decided to keep the old logo, so please do not change it.
Sam: Understood. Can you send us the photos of the new cafe?
Dana: Yes, I will send twelve photos by Wednesday. I am not sure about online orders yet. Do we need them at the start?
Sam: I will write down what online orders cost, so you can decide next week.
Dana: Great. The budget stays at 6,000 dollars.`,
};

export const EXAMPLE_BRIEF =
  "For people who live near Harbour Cafe. The second cafe opens on March 3 at 12 Mill Street, from 7:00 to 17:00. The first 50 guests get a free coffee. Ask readers to come on the first day. Friendly and short.";

export const EXAMPLE_MEETING = {
  invite: `Harbour Cafe: website review
Thursday, 10:00 to 10:30
Dana Reed (owner, Harbour Cafe), Sam Ortiz (agency)`,
  notes: `Last call: Dana keeps the old logo. The website has to be live before the second cafe opens on March 3.
Dana promised twelve photos by Wednesday. They have not come yet.
Sam sent the first page designs on Friday. Dana did not answer yet.
Open: do they need online orders at the start?`,
};

export interface ExampleFile { name: string; text: () => string }

const csv = (rows: (string | number)[][]) => rows.map((row) => row.join(",")).join("\n");

export const EXAMPLE_QUESTION = "Who is late, and how much do they owe?";
export const EXAMPLE_INVOICES: ExampleFile = {
  name: "example-invoices.csv",
  text: () => csv([
    ["Client", "Invoice", "Amount USD", "Due date", "Status"],
    ["Harbour Cafe", "INV-101", 1200, "2026-01-10", "Paid"],
    ["Mill Street Dental", "INV-102", 850, "2026-01-15", "Overdue"],
    ["Northside Gym", "INV-103", 2400, "2026-01-20", "Overdue"],
    ["Harbour Cafe", "INV-104", 600, "2026-02-10", "Open"],
    ["Mill Street Dental", "INV-105", 850, "2026-02-15", "Open"],
    ["Green Garden Shop", "INV-106", 1750, "2026-01-28", "Overdue"],
  ]),
};

/** Sixty days for three campaigns, so every period of the form has days to compare with. */
export const EXAMPLE_ADS: ExampleFile = {
  name: "example-ads.csv",
  text: () => {
    const campaigns = [["Second cafe opening", 40, 9], ["Lunch menu", 25, 4], ["Gift cards", 15, 1]] as const;
    const rows: (string | number)[][] = [["Day", "Campaign", "Cost (USD)", "Impressions", "Clicks", "Conversions"]];
    for (let index = 0; index < 60; index += 1) {
      const day = new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10);
      // The last week differs, so the report has something to say.
      const last = index >= 53;
      for (const [name, cost, results] of campaigns) {
        const spend = cost + (index % 5) + (last && name === "Lunch menu" ? 20 : 0);
        rows.push([day, name, spend, spend * 45, spend * 2, Math.max(0, results + (index % 3) - (last && name === "Lunch menu" ? 3 : 0))]);
      }
    }
    return csv(rows);
  },
};
