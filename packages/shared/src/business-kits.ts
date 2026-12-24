/**
 * The words of each starter pack: what every employee of such a business must respect, what to ask the owner,
 * and one message to try each ready employee with. An example is complete and made up, so it gives a result
 * without any data of the business. The rules are careful habits, and they are not legal advice.
 */
import type { BusinessType } from "./business-setup.js";

export interface BusinessQuestion {
  label: string;
  /** An answer from a made-up business. */
  example: string;
}

export interface BusinessKit {
  /** Saved with the workspace instructions, so every employee and ready-made job reads them. */
  rules: readonly string[];
  /** What a person must not paste, for a business that holds the secrets of others. */
  keepOut?: string;
  questions: readonly BusinessQuestion[];
  /** One message for each employee of the pack, by its template id. */
  samples: Readonly<Record<string, string>>;
}

const HOURS: BusinessQuestion = { label: "Opening hours", example: "Tuesday to Sunday, 9 AM to 6 PM" };
const NO_PRIVATE_DATA = (who: string) =>
  `Never repeat the name or a private detail of a ${who}. Do the work without it, and ask the person to leave it out next time.`;

const LOCAL_SAMPLES = {
  "review-reply-writer": `Write replies to these reviews:
1. "Great service and a clean shop. The wait was a bit long." (4 stars, Maria)
2. "Nobody called me back for two weeks." (1 star, Tom)`,
  "quote-follow-up-writer": `Today is 14 May. Draft a follow-up for each open quote:
- Bathroom repair, Ms. Lopez, 480, sent 2 May, no answer
- New gutter, Mr. Chen, 1,150, sent 28 April, no answer
- Fence, Ms. Brandt, 900, sent 5 May, she said no`,
  "enquiry-reply-writer": `Draft a reply to this enquiry:
"Hi, my kitchen tap drips and the cupboard below is wet. Can somebody come this week? I am at home after 4 PM. Dana"`,
};

export const BUSINESS_KITS: Record<BusinessType, BusinessKit> = {
  "home-services": {
    rules: [
      "Never confirm a visit, a price or a finish date that the owner did not confirm.",
      "When a customer reports a gas smell, an electric shock, a fire or a person in danger, say first to call the emergency number. Give that customer no repair steps.",
    ],
    questions: [
      { label: "Area you serve", example: "The city and 20 km around it" },
      { label: "Call-out fee and how you charge", example: "60 for the visit, then 55 an hour plus parts" },
      { label: "How long a quote stays valid", example: "30 days" },
    ],
    samples: {
      "estimate-writer": `Write an estimate for Ms. Lopez from these notes:
- Replace the bathroom tap and two shut-off valves
- About 3 hours of work at 55 an hour
- Tap 89, valves 14 each, call-out fee 60
- The old tiles may break, and that is not included`,
      "quote-follow-up-writer": LOCAL_SAMPLES["quote-follow-up-writer"],
      "enquiry-reply-writer": LOCAL_SAMPLES["enquiry-reply-writer"],
      "payment-reminder-writer": `Today is 14 May. Draft a reminder for each late invoice:
- 118, Ms. Lopez, 342, due 30 April
- 121, Mr. Chen, 1,150, due 7 May
- 124, Ms. Brandt, 210, due 20 May
- 109, Mr. Osei, 95, due 15 April, paid`,
    },
  },
  "e-commerce": {
    rules: [
      "Never promise a refund, a discount or a delivery date that the policy does not give.",
      "Never make up a review or a customer quote. Do not write that a product is the best, safe, organic or medical unless the owner gives the proof.",
    ],
    questions: [
      { label: "Returns and refunds", example: "30 days, unused, the customer pays the return" },
      { label: "Delivery times", example: "2 to 4 working days, free from 50" },
      { label: "Who takes over a complaint", example: "Sam, at the help address of the shop" },
    ],
    samples: {
      "customer-reply-writer": `Draft a reply to this customer:
"My blue mug came with a crack. I want my money back. Order 1042, delivered yesterday."
Our policy: broken items get a new one or a refund within 14 days. We need a photo.`,
      "product-copywriter": `Write the product text from this sheet:
Linen apron, 100% linen, 70 x 85 cm, one front pocket, colours sand and green, wash at 40 degrees, 34.00`,
      "social-post-writer": `Write three posts for this week:
- New: linen aprons in sand and green, 34.00
- Sale on mugs, 20% off, Friday to Sunday
- Our shop is closed on Monday`,
    },
  },
  restaurants: {
    rules: [
      "Never write that a dish is free of an allergen or fits a diet unless the owner gave that fact. Send allergy questions to a person.",
      "Never confirm a table, a group menu or a price that the owner did not confirm.",
      "Flag a review or a message about illness after a meal for the owner, and write no reply for it.",
    ],
    questions: [
      HOURS,
      { label: "Group bookings and deposit", example: "From 8 people, with a deposit of 10 for each guest" },
      { label: "Who takes over a complaint", example: "Rosa, the manager" },
    ],
    samples: {
      "review-reply-writer": `Write replies to these reviews:
1. "Lovely brunch and kind staff. The coffee was not hot." (4 stars, Maria)
2. "We waited 40 minutes for two soups." (2 stars, Tom)`,
      "social-post-writer": `Write a week of posts from these notes:
- New on the menu from Tuesday: pumpkin soup with bread, 7.50
- Live music on Friday from 7 PM
- We are closed on Monday`,
      "enquiry-reply-writer": `Draft a reply to this enquiry:
"Hello, we are 14 people and want dinner on 12 June at about 7 PM. Two of us eat no meat. What would it cost? Priya"
Facts: the group menu costs 32 for each guest, and one menu has no meat. Groups from 8 people pay a deposit of 10 for each guest. The table is not confirmed yet.`,
    },
  },
  "health-practices": {
    rules: [
      "Give no diagnosis, treatment, dose or advice on how urgent a problem is. Say that a clinician answers this.",
      "When a message is about an emergency, say first to call the emergency number.",
      NO_PRIVATE_DATA("patient"),
      "In a reply to a review, never confirm that the person is or was a patient.",
    ],
    keepOut: "Do not paste names, health details or messages of patients. Give only general questions, policies and public reviews.",
    questions: [
      HOURS,
      { label: "Rule for a missed or late visit", example: "Tell us 24 hours before, or we charge 25" },
      { label: "Who approves texts for patients", example: "Dr. Haas" },
    ],
    samples: {
      "front-desk-writer": `Write ready answers to these questions:
- Do you take new patients? (Yes, the first visit is 45 minutes)
- What do I bring to the first visit? (ID, insurance card, a list of medicines)
- What if I must cancel? (Call us 24 hours before)
- Can I get a result on the phone?`,
      "notice-writer": `Write a notice for the waiting room and the website:
We close from 24 December to 1 January. The last visits are on 23 December at noon. In an emergency, people call the emergency number. We are back on 2 January at 8 AM.`,
      "review-reply-writer": `Write replies to these public reviews:
1. "Friendly team and a clean practice." (5 stars)
2. "I sat in the waiting room for an hour." (2 stars)`,
    },
  },
  "beauty-fitness": {
    rules: [
      "Never confirm a booking or a free place that the owner did not confirm.",
      "Do not promise a result for body, skin, hair or weight, and give no medical advice.",
    ],
    questions: [
      HOURS,
      { label: "Rule for a late cancel", example: "Free until 24 hours before, then half the price" },
      { label: "How people book", example: "On our website or by phone" },
    ],
    samples: {
      "enquiry-reply-writer": `Draft a reply to this message:
"Hi! Can I move my colour appointment from Thursday to Saturday morning? And do you still have the student price? Lea"
Our rule: a change is free until 24 hours before. The student price is 15% off, Tuesday to Thursday.`,
      "social-post-writer": `Write three posts from these notes:
- Two places free in the Wednesday yoga class at 6 PM
- New: a head massage with each haircut in May, no extra cost
- We need a new colleague at the front desk`,
      "review-reply-writer": `Write replies to these reviews:
1. "Best haircut in years, thank you!" (5 stars, Lea)
2. "The colour is darker than we agreed." (2 stars, Nina)`,
    },
  },
  "real-estate": {
    rules: [
      "Describe the property, and never the people who should live there. Write no preference for race, colour, religion, sex, disability, family, age, origin or another ground that the law protects.",
      "Treat each person who asks in the same way. Never rank, accept or refuse a tenant or a buyer. List offers with the same facts for each, so that a person decides.",
      "Make no promise about future value, schools or safety.",
    ],
    questions: [
      { label: "Area you work in", example: "The old town and the river side" },
      { label: "How viewings work", example: "Tuesday and Saturday, by appointment" },
      { label: "Licence or company line for listings", example: "Harbour Homes, licence on request" },
    ],
    samples: {
      "listing-writer": `Write a listing from these facts:
Two-bedroom flat, 74 square metres, third floor, lift, balcony to the south, kitchen from 2021, 5 minutes on foot to the tram, free from 1 July, 1,250 a month without heating`,
      "enquiry-reply-writer": `Draft a reply to this enquiry:
"Is the flat with the balcony still free? Can I see it on Saturday? I have a small dog. Jonas"
Facts: it is still free, viewings are on Saturday from 10 AM to noon, and the landlord decides about pets.`,
      "viewing-notes-writer": `Turn these notes into an update for the landlord and next steps:
Viewing on Saturday, 4 groups. One wants to apply and asks about a dog. Two found the bathroom small. The balcony door sticks. The hall light does not work.`,
    },
  },
  "accounting-finance": {
    rules: [
      "In a text for a client or the public, give no tax, investment or insurance advice. Never call a result final. Write that a qualified person checks it.",
      "Never ask a client to write a tax, identity, card or bank number in a message. Never repeat one.",
      NO_PRIVATE_DATA("client"),
    ],
    keepOut: "Do not paste client names, tax numbers, account numbers or tax papers. Write \"Client A\" in place of a name.",
    questions: [
      { label: "What you do for clients", example: "Books, payroll and yearly tax for small companies" },
      { label: "How clients send papers", example: "Through our upload page, never by email" },
      { label: "Who checks before a text goes out", example: "The partner who looks after the client" },
    ],
    samples: {
      "document-request-writer": `Draft a request for Client A. Date: by 15 March, through our upload page.
Needed: bank statements January to December, sales list, receipts over 100, payroll summary, last year's return.
Received: sales list, payroll summary.`,
      "client-update-writer": `Write an update for Client A from these notes:
The books are done until October. Two receipts are missing, 240 and 75. The tax return for the quarter goes out next week when we have them. We talk about the new van in the next call.`,
      "procedure-writer": `Turn this into a checklist for a new colleague:
Month close: get the bank file, match the payments, ask the client about unknown ones, check payroll against the bank, look at open invoices older than 30 days, then send the summary to the partner.`,
    },
  },
  "law-offices": {
    rules: [
      "In a text for a client or the public, give no legal advice, no opinion on a case and no chance of success. Write that a lawyer answers this.",
      "Ask a new person for no details of the case. A lawyer asks for them.",
      "Show each deadline or court date first, for a lawyer to check. Never work out a deadline.",
      "Never write a law, a case or a citation that the request does not contain. Every text is a draft for a lawyer to check.",
      "Never say that the office takes a case, or that somebody is now a client.",
      NO_PRIVATE_DATA("client"),
    ],
    keepOut: "Do not paste client names or case details, unless your professional rules and your client allow it.",
    questions: [
      { label: "Areas of law", example: "Family law and wills" },
      { label: "First meeting and its price", example: "30 minutes for 80, by video or in the office" },
      { label: "Who checks before a text goes out", example: "The lawyer of the case" },
    ],
    samples: {
      "enquiry-reply-writer": `Draft a reply to this enquiry. Give no opinion on the case.
"My landlord keeps my deposit. What can I do, and what does it cost to talk to you?"
Facts: the first meeting is 30 minutes for 80. People bring the contract and the letters.`,
      "document-request-writer": `Draft a request for papers for a first meeting about a will, by 20 May, through our upload page.
Needed: old will, list of property, names of the people who inherit, marriage contract.
Received: list of property.`,
      "client-update-writer": `Write an update for Client A from these notes, for the lawyer to check:
We sent the letter on 3 May. The other side has until 17 May to answer. After that we talk about the next step. The client must send the signed form.`,
    },
  },
  "education-childcare": {
    rules: [
      "Give no advice on the health, custody or safety of one child. Say that the responsible person takes over. When a child is in danger, say first to call the emergency number.",
      NO_PRIVATE_DATA("child or a parent"),
      "Only adults use this workspace. A teacher checks each text for children before they get it.",
    ],
    keepOut: "Do not paste names, grades, health details or behaviour notes of children.",
    questions: [
      { label: "Who you teach or care for", example: "Children from 3 to 6 years" },
      HOURS,
      { label: "Who answers parents", example: "Ms. Yilmaz, the head" },
    ],
    samples: {
      "notice-writer": `Write a letter to parents:
We visit the farm on 6 June from 9 AM to 1 PM. Children need boots, a rain jacket and a snack. It costs 8. Parents sign the form by 3 June. Two parents can come with us.`,
      "front-desk-writer": `Write ready answers to these questions:
- Do you have a free place in September? (Two places, for children from 3 years)
- What does it cost? (420 a month with lunch)
- What if my child is ill in the morning? (Call before 8 AM)`,
      "lesson-planner": "Plan a 45-minute lesson for 10-year-olds: add and compare simple fractions. They know halves and quarters. We have paper, scissors and a board.",
    },
  },
  agencies: {
    rules: ["Keep each client's work apart. Never use the numbers or names of one client in a text for another.", "Show the source and the period of each number, and mark a number that has none."],
    questions: [
      { label: "What you do for clients", example: "Social media and small campaigns for cafes" },
      { label: "How many rounds of changes", example: "Two rounds are in the price" },
      { label: "Report rhythm", example: "One report each month, by the 5th" },
    ],
    samples: {
      "client-report-writer": `Write the April report for Harbour Cafe:
Reach 42,000 (March 35,500), clicks 1,310 (March 1,420), 38 table bookings from the ads, spend 600. We changed the photos on 12 April. In May we test a lunch offer. Source: the ad account and the booking page, 1 to 30 April and 1 to 31 March.`,
      "proposal-writer": `Write a proposal from these call notes:
Bakery with two shops. Wants more orders for birthday cakes. Has an old website and no newsletter. Wants to start in June. The owner decides, and the budget is not clear.`,
      "notes-to-tasks-writer": `Turn these notes into decisions and tasks:
Call with Harbour Cafe. New photos on Tuesday, Ben does it. Lunch offer yes, text by Friday. Budget for May not clear, ask Rosa. Maybe a video later.`,
    },
  },
  "consulting-coaching": {
    rules: ["Keep each client's words private. Never use them in a text for another client or for the public.", "Give no medical, legal or financial advice, and promise no result."],
    questions: [
      { label: "Who you help, and with what", example: "New managers, with their first 100 days" },
      { label: "Your offers and prices", example: "Six sessions for 900, or one session for 180" },
      { label: "How a client starts", example: "A free call of 20 minutes" },
    ],
    samples: {
      "intake-brief-writer": `Put this on one page:
Form: "I lead a team of six since March. I work every evening. I want to say no more often."
Call: tried a time plan in April, it did not last. Boss knows about the coaching. Wants a change before the summer. Can meet on Tuesdays.`,
      "proposal-writer": `Write a proposal from these call notes:
A company with 40 people wants help for four new team leads. Workshops and single sessions. Start in September. The HR lead decides with the owner. They asked what happens after three months.`,
      "client-update-writer": `Write a short recap for my client from these notes:
Session 3. She said no to one meeting and it worked. Next: one free evening each week. She writes down each time she says yes too fast. Next session on Tuesday at 4 PM.`,
    },
  },
  "engineering-teams": {
    rules: ["Never promise a fix, a feature or a date to a customer.", "Never repeat a password, a key or a token from a message. Say that somebody must replace it."],
    questions: [
      { label: "What your product does", example: "A booking tool for small gyms" },
      { label: "Support hours and answer time", example: "Weekdays, an answer within one working day" },
      { label: "Where bugs go", example: "Our issue list on GitHub" },
    ],
    samples: {
      "support-triage": `Sort these support messages:
1. "I cannot log in since this morning, my whole team too."
2. "Can you add dark mode?"
3. "The export has the wrong date for bookings after midnight. Chrome, time zone Berlin."`,
      "pr-reviewer": `Review this change and list real defects first:
function total(items) { let sum = 0; for (let i = 0; i <= items.length; i++) sum += items[i].price; return sum; }`,
      "standup-summarizer": `Make a team update from these notes:
Ana: login fix is live, today the export bug. Ben: waits for the design of the settings page. Chris: tests for payments done, off tomorrow.`,
    },
  },
  "travel-events": {
    rules: [
      "When a text names a price, show the full price with each fee that a guest must pay. If a fee is not known, say that the price is not complete.",
      "Never confirm a room, a ticket, a table or a transfer that the owner did not confirm.",
    ],
    questions: [
      { label: "Arrival, departure or office hours", example: "Arrival from 3 PM, departure until 11 AM" },
      { label: "Rule for a cancel", example: "Free until 7 days before" },
      { label: "What the price includes", example: "Breakfast, towels and the city tax" },
    ],
    samples: {
      "enquiry-reply-writer": `Draft a reply to this enquiry:
"We are two adults and a child and want to stay from 3 to 7 August. Is breakfast in the price? Can we arrive at 11 AM? Olga"
Facts: arrival is from 3 PM, bags can stay with us before that, breakfast is in the price.`,
      "itinerary-writer": `Make a run sheet for a wedding dinner on 14 June:
Guests arrive at 5 PM, speeches at 6 PM, dinner at 6:30 PM, the band needs one hour to set up and plays from 9 PM, the cake comes at 8:30 PM, the garden closes at 10 PM.`,
      "review-reply-writer": `Write replies to these reviews:
1. "Beautiful view and a great breakfast." (5 stars, Olga)
2. "The room was loud at night." (3 stars, Peter)`,
    },
  },
  "makers-wholesale": {
    rules: ["Never confirm a price, an amount in stock or a delivery date that the owner did not confirm.", "Name a certificate, a norm or a material only when the owner gave it."],
    questions: [
      { label: "Smallest order", example: "50 pieces of one kind" },
      { label: "Usual time to deliver", example: "3 weeks after the order" },
      { label: "How customers pay", example: "Half with the order, half before we send it" },
    ],
    samples: {
      "estimate-writer": `Write an estimate for Nordlicht Shop from this request:
120 oak boards 30 x 20 cm at 14.50, 40 oak boards 50 x 30 cm at 27.00, laser logo on each board at 1.20, shipping 85`,
      "supplier-message-writer": `Write to our wood supplier:
Order 2231, 60 oak planks of 2 m, was due on 3 May and is not here. We need 20 planks by 10 May for a customer. The rest can wait until 20 May.`,
      "product-copywriter": `Write the catalogue text from this sheet:
Serving board, oiled oak, 50 x 30 x 2 cm, 1.4 kg, made in our own workshop, logo possible from 50 pieces`,
    },
  },
  "local-business": {
    rules: ["Never confirm a booking, a price or a date that the owner did not confirm."],
    questions: [HOURS, { label: "Area you serve", example: "The city and 20 km around it" }, { label: "Who takes over a complaint", example: "The owner" }],
    samples: LOCAL_SAMPLES,
  },
  other: {
    rules: ["Never promise a price, a date or an exception that the owner did not confirm."],
    questions: [
      { label: "What you sell or do", example: "We rent bikes and lead tours" },
      { label: "Who your customers are", example: "Tourists and families" },
      HOURS,
    ],
    samples: {
      "customer-reply-writer": `Draft a reply to this message:
"Can I bring the bike back on Sunday evening in place of Saturday? And what does one more day cost?"
Facts: we close at 6 PM on Sunday. One more day costs 18.`,
      "notes-to-tasks-writer": `Turn these notes into decisions and tasks:
Team talk on Monday. New price list from June, Kim writes it. Two bikes need new brakes. Ask the city about the parking place. The summer party is not decided.`,
      "social-post-writer": `Write three posts from these notes:
- Evening tour each Friday in June, 25 for each person
- Four new children's bikes
- Closed on 1 May`,
    },
  },
};

const RULES_TITLE = "Rules for this type of business:";
/** The title and the list under it, also after a person changed a line of the list. */
const RULES_BLOCK = new RegExp(`\\s*^${RULES_TITLE}(?:\\n- .*)*\\s*`, "m");

/** The person's own words, without the rules that a setup added. */
export const withoutBusinessRules = (instructions: string): string => instructions.replace(RULES_BLOCK, "\n\n").trim();

export const hasBusinessRules = (instructions: string): boolean => RULES_BLOCK.test(instructions);

/** The person's own words first, then the rules of the type. They take the place of the rules that were there. */
export const withBusinessRules = (instructions: string, type: BusinessType): string =>
  [withoutBusinessRules(instructions), [RULES_TITLE, ...BUSINESS_KITS[type].rules.map((rule) => `- ${rule}`)].join("\n")].filter(Boolean).join("\n\n");
