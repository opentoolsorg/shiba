/**
 * One finished answer for each type of business, to the example message of its first employee in business-kits.ts.
 * A person wrote them, so they show a good draft before a team has an AI key. Each one uses only the facts of its
 * message and the rules of its type. When you change a message there, read its answer here again.
 */
import type { BusinessType } from "@shiba/shared";

export const EXAMPLE_ANSWERS: Record<BusinessType, { employee: string; answer: string }> = {
  "home-services": {
    employee: "estimate-writer",
    answer: `Estimate for Ms. Lopez
Replace the bathroom tap and two shut-off valves

- Work: about 3 hours x 55 = 165
- Tap: 1 x 89 = 89
- Shut-off valves: 2 x 14 = 28
- Call-out fee: 1 x 60 = 60
Sum: 342
[check: tax]

Included: the work, the tap, the two valves and the call-out fee.
Not included: old tiles that break during the work.
Please decide: the old tiles may break. Is that all right for you before we start?
This estimate is valid until [add: date].

For you to check
- The notes say "about 3 hours". If the work takes longer, the sum changes.
- The notes name no currency, and they do not say if tax is included.`,
  },
  "e-commerce": {
    employee: "customer-reply-writer",
    answer: `Hello,

Thank you for your message. I am sorry that your blue mug came with a crack.

Our policy for broken items is a new one or a refund within 14 days. You asked for your money back. For this, please send us a photo of the crack, with your order number 1042. If you prefer a new mug, tell us in the same message.

Kind regards
[add: your name]

For you to check
- The customer asked for the money, so the reply puts the refund first.
- "Within 14 days" can mean two things: the time to report the damage, or the time to pay. I kept the words of the policy.
- [check: is the blue mug in stock, if the customer wants a new one?]`,
  },
  restaurants: {
    employee: "review-reply-writer",
    answer: `1. Reply to Maria (4 stars)
Thank you, Maria. We are glad that you enjoyed the brunch and met kind staff. Thank you also for the note about the coffee. A good brunch needs a hot cup.

2. Reply to Tom (2 stars)
Thank you for your review, Tom. Forty minutes is a long wait for two soups. If you want to tell us more, please write to us at [add: email address or phone number].

For you to check
- I do not know the reason for the wait, so reply 2 gives none.
- Both replies offer nothing. If you want to offer something to Tom, tell me what.
- No review is about illness after a meal.`,
  },
  "health-practices": {
    employee: "front-desk-writer",
    answer: `1. New patients
Question: Do you take new patients?
Answer: Yes, we take new patients. The first visit is 45 minutes. To book it, contact us at [add: phone number or booking page].

2. First visit
Question: What do I bring to the first visit?
Answer: Please bring your ID and your insurance card. Please also bring a list of your medicines.

3. Cancel a visit
Question: What if I must cancel?
Answer: Please call us 24 hours before your visit. Our number is [add: phone number].

4. Results
Question: Can I get a result on the phone?
Answer: [add: yes or no, and how a patient gets a result]. A clinician answers questions about what a result means.

For you to check
- The notes give no rule for results on the phone. The person who approves texts for patients must decide it.
- The notes do not say what happens after a late cancel. So answer 3 names no fee.`,
  },
  "beauty-fitness": {
    employee: "enquiry-reply-writer",
    answer: `Hi Lea,

Thank you for your message. A change is free until 24 hours before your appointment. For Saturday morning: [check: is a place free for a colour appointment, and at what time?]

Yes, we still have the student price. It is 15% off from Tuesday to Thursday. So it fits Thursday, but not Saturday.

Do you still want to change to Saturday, without the student price? If yes, what time in the morning is good for you?

Kind regards
[add: your name]

For you to check
- The reply confirms no new appointment. Thursday stays until you change it.
- [check: did Lea write more than 24 hours before the appointment on Thursday?]`,
  },
  "real-estate": {
    employee: "listing-writer",
    answer: `Title
Two-bedroom flat with a south balcony, 74 square metres

Text
This two-bedroom flat has 74 square metres. It is on the third floor, and the building has a lift. The balcony faces south, and the kitchen is from 2021. The tram is 5 minutes away on foot. The flat is free from 1 July. The rent is 1,250 a month without heating. To see the flat, contact [add: name and phone number or email].

Details
- Size: 74 square metres, two bedrooms
- Floor: third, with a lift
- Balcony: to the south
- Kitchen: from 2021
- Tram: 5 minutes on foot
- Free from: 1 July
- Rent: 1,250 a month without heating
- Heating: [add: cost for each month]
- Deposit: [add: amount]
- Area: [add: street or part of the city]

Short post
Two bedrooms, 74 square metres and a balcony to the south. Free from 1 July, 1,250 a month without heating. Write to us to see it.

For you to check
- The facts name no currency.
- The text describes the flat, and not the people who should live there.`,
  },
  "accounting-finance": {
    employee: "document-request-writer",
    answer: `Still missing
- Bank statements, January to December
- Receipts over 100
- Last year's return
Already here: sales list and payroll summary.

Message to Client A
Hello,

Thank you for the sales list and the payroll summary. Please send us these papers by 15 March:
- Bank statements from January to December
- Receipts over 100
- Last year's return

Please use our upload page: [add: link]. Please do not write an account number or a tax number in a message.

Kind regards
[add: your name]

For you to check
- The request does not name the year of the bank statements. [add: year]
- The request gives no reason for each paper, so the message gives none.
- A qualified person must check this text before it goes out.`,
  },
  "law-offices": {
    employee: "enquiry-reply-writer",
    answer: `Hello,

Thank you for your message. A lawyer must answer your question about the deposit, so I give no opinion here. You can talk to a lawyer in a first meeting.

The first meeting is 30 minutes and costs 80. Please bring the contract and the letters. Please send us no details of the case before the meeting.

Do you want a first meeting? If yes, which days are good for you?

This message is not legal advice. It does not mean that our office takes the case.

Kind regards
[add: name of the office]

For the lawyer to check
- The enquiry names no deadline and no court date. A lawyer must ask about them.
- [check: free times for a first meeting]
- The facts name no currency, and they do not say if tax is included.`,
  },
  "education-childcare": {
    employee: "notice-writer",
    answer: `Farm visit on 6 June: please sign the form by 3 June

Dear parents,

We visit the farm on 6 June, from 9 AM to 1 PM. We meet at [add: place].

What you need to do:
- Sign the form by 3 June.
- Pay 8 [check: for each child?]. [add: how to pay, and by when]
- Give your child boots, a rain jacket and a snack for the day.

Two parents can come with us. If you want to come, tell [add: name].

Do you have a question? Ask [add: name and phone number].

Kind regards
[add: name]

For the responsible person to check
- "We visit the farm on 6 June, from 9 AM to 1 PM."
- "Sign the form by 3 June."
- The notes do not say what happens when a form is not signed.`,
  },
  agencies: {
    employee: "client-report-writer",
    answer: `Harbour Cafe: report for April

In short
The ads reached more people than in March, but fewer people clicked. 38 table bookings came from the ads.

The numbers, 1 to 30 April
- Reach: 42,000. March: 35,500. That is 6,500 more, or 18% up.
- Clicks: 1,310. March: 1,420. That is 110 fewer, or 8% down.
- Table bookings from the ads: 38. March: [add: number]
- Spend: 600. March: [add: number]
- Spend for each booking: 15.79 (600 divided by 38)
Source: the ad account and the booking page, 1 to 30 April and 1 to 31 March.

What went well
Reach went up by 18%, and the ads brought 38 table bookings.

What did not go well
Clicks went down by 8%.

What we changed
We changed the photos on 12 April. These numbers do not show what the new photos did.

What happens next
In May we test a lunch offer.

For you to check
- The notes give no reason for the fewer clicks, so the report gives none.
- March has one day more than April.
- [check: which number comes from the ad account, and which from the booking page?]
- The notes name no currency for the spend.`,
  },
  "consulting-coaching": {
    employee: "intake-brief-writer",
    answer: `New client: [add: name]

Who: leads a team of six since March.
Goal, in the client's words: "I want to say no more often."
Now: "I work every evening."
Tried before: a time plan in April. It did not last.
When: wants a change before the summer. Can meet on Tuesdays.
Who decides: [add: who says yes and who pays]. The boss knows about the coaching.

Questions for the next call
1. Who decides about the coaching, and who pays for it?
2. Which date do you mean by "before the summer"?
3. What time on Tuesdays is good for you?
4. Why did the time plan in April not last?

For you to check
- The notes do not say what the boss may hear about the sessions. Ask the client before you tell the boss anything.`,
  },
  "engineering-teams": {
    employee: "support-triage",
    answer: `1. First: login does not work (message 1)
Kind: problem
Who has it: the customer and the whole team, since this morning. They cannot use the product.
Priority: high, because a whole team is blocked. I am sure about this.
Missing: the text of the error, the account, the browser, and how they log in.
Next: check if other customers have the same problem.

2. Then: wrong date in the export (message 3)
Kind: bug, not tested yet
Who has it: a customer with bookings after midnight. The export shows the wrong date.
Where: Chrome, time zone Berlin.
Priority: medium, because the data is wrong, but the message names no blocked work. I am fairly sure.
Steps to try: set the time zone to Berlin and make a booking after midnight. Then export it and compare the dates.
Missing: one example with the right date and the date in the export.

3. Later: dark mode (message 2)
Kind: wish for a new feature
Priority: low, because nothing is broken. I am sure about this.
Missing: why the customer needs it.

For you to check
- Nobody got a reply yet. Do not promise a fix or a date.
- [add: links to the issues, if they are in your list already]`,
  },
  "travel-events": {
    employee: "enquiry-reply-writer",
    answer: `Hello Olga,

Thank you for your message. Yes, breakfast is in the price.

Arrival is from 3 PM. If you come at 11 AM, your bags can stay with us until then.

For two adults and a child from 3 to 7 August: [check: is a room free, and what is the full price with each fee?]

How old is your child? And which beds do you need?

Kind regards
[add: your name]

For you to check
- The reply confirms no room and names no price.
- When you add the price, include each fee that the guests must pay. If you do not know a fee, write that the price is not complete.`,
  },
  "makers-wholesale": {
    employee: "estimate-writer",
    answer: `Estimate for Nordlicht Shop

- Oak boards 30 x 20 cm: 120 x 14.50 = 1,740.00
- Oak boards 50 x 30 cm: 40 x 27.00 = 1,080.00
- Laser logo: 160 x 1.20 = 192.00 (120 + 40 boards)
- Shipping: 85.00
Sum: 3,097.00
[check: tax]

Included: 160 boards, a logo on each board, and shipping.
Not included: [add: what costs extra, if there is something]
Please decide: which logo do you want, and where on the board?
Delivery: [add: date]

For you to check
- The request gives no delivery date, so the estimate promises none.
- [check: are 160 boards in stock?]
- The request names no currency.`,
  },
  "local-business": {
    employee: "review-reply-writer",
    answer: `1. Reply to Maria (4 stars)
Thank you, Maria. We are glad that you liked the service and the clean shop. Thank you also for telling us about the wait.

2. Reply to Tom (1 star)
Thank you for telling us, Tom. Two weeks is a long time to wait for a call. Please contact us at [add: phone number or email address], so that we can talk about your request.

For you to check
- I do not know why nobody called Tom, so reply 2 gives no reason.
- [check: what did Tom ask for?] Find this out before you post the reply.`,
  },
  other: {
    employee: "customer-reply-writer",
    answer: `Hello,

Thank you for your message. One more day costs 18.

On Sunday we close at 6 PM, so please bring the bike back before then. [check: is this bike free until Sunday evening?]

Do you want to keep the bike until Sunday? Please wait for our yes before you do.

Kind regards
[add: your name]

For you to check
- The facts do not say if another customer booked this bike for Sunday. The reply confirms nothing yet.
- The facts name no currency.`,
  },
};
