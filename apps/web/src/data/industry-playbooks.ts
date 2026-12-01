export type IndustryPlaybookCard = {
  title: string;
  description: string;
  art: 'briefing' | 'project' | 'invoice' | 'records' | 'finance' | 'growth';
  caption: string;
  logos: Array<{ src: string; label: string; x: number; y: number; delay?: number }>;
};

export type IndustryPlaybook = {
  eyebrow: string;
  title: string;
  lead: string;
  cards: IndustryPlaybookCard[];
};

const logo = (src: string, label: string, x: number, y: number, delay = 0) => ({ src, label, x, y, delay });

export const INDUSTRY_PLAYBOOKS: Record<string, IndustryPlaybook> = {
  freelancers: {
    eyebrow: 'First hires',
    title: 'The back office a one-person business can review.',
    lead: 'Start with small employee systems that prepare the work around client delivery: pipeline, planning, invoicing, follow-up, and tax evidence. Shiba prepares the artifact; the final send, publish, payment, and filing decisions stay human.',
    cards: [
      {
        title: 'Start with a leadership briefing',
        description: 'Turn inbox, calendar, and client notes into a two-minute morning brief with what needs you, what can wait, and what requires approval.',
        art: 'briefing', caption: 'Operations employee · connected context',
        logos: [
          logo('/integration-logos/google-gmail.svg', 'Gmail', 11, 16),
          logo('/integration-logos/google-calendar.svg', 'Google Calendar', 78, 18, 140),
          logo('/integration-logos/slack-icon.svg', 'Slack', 77, 72, 260),
        ],
      },
      {
        title: 'Keep the pipeline moving',
        description: 'Prepare a bounded outreach list, draft personalized follow-ups from supplied positioning, and return a review queue before anything is sent.',
        art: 'growth', caption: 'Growth employee · review before sending',
        logos: [
          logo('/integration-logos/linkedin-icon.svg', 'LinkedIn', 12, 20),
          logo('/integration-logos/google-gmail.svg', 'Gmail', 76, 16, 120),
          logo('/integration-logos/googlesheets.svg', 'Google Sheets', 78, 72, 240),
        ],
      },
      {
        title: 'Turn a client thread into a plan',
        description: 'Convert a scoped client request into owners, dates, risks, and a weekly status recap your client-facing reviewer can inspect.',
        art: 'project', caption: 'Operations employee · client delivery plan',
        logos: [
          logo('/integration-logos/slack-icon.svg', 'Slack', 10, 18),
          logo('/integration-logos/discord-icon.svg', 'Discord', 78, 20, 160),
          logo('/integration-logos/linear-icon.svg', 'Linear', 77, 72, 280),
        ],
      },
      {
        title: 'Prepare invoices with payment links',
        description: 'Turn approved billable hours, orders, and quotes into invoice drafts and reconciliation notes. Sending and payment collection stay separate.',
        art: 'invoice', caption: 'Finance employee · drafted not sent',
        logos: [
          logo('/integration-logos/stripe.svg', 'Stripe', 12, 18),
          logo('/integration-logos/quickbooks.svg', 'QuickBooks', 77, 18, 120),
          logo('/integration-logos/googlesheets.svg', 'Google Sheets', 78, 72, 240),
        ],
      },
      {
        title: 'Build the receivables follow-up queue',
        description: 'See what is late, prepare a polite reminder for each invoice, and keep the decision to send or escalate with the owner.',
        art: 'finance', caption: 'Finance employee · human approval queue',
        logos: [
          logo('/integration-logos/google-gmail.svg', 'Gmail', 11, 18),
          logo('/integration-logos/stripe.svg', 'Stripe', 78, 18, 120),
          logo('/integration-logos/quickbooks.svg', 'QuickBooks', 78, 72, 260),
        ],
      },
      {
        title: 'Assemble tax evidence, not tax advice',
        description: 'Collect supplied books, receipts, and deductible-expense notes into a reviewable evidence packet for your accountant or tax workflow.',
        art: 'records', caption: 'Finance employee · evidence packet',
        logos: [
          logo('/integration-logos/google-drive.svg', 'Google Drive', 11, 18),
          logo('/integration-logos/quickbooks.svg', 'QuickBooks', 78, 18, 140),
          logo('/integration-logos/googlesheets.svg', 'Google Sheets', 78, 72, 260),
        ],
      },
    ],
  },
};

export const industryArt = {
  briefing: '/assets/marketing/industry-cards/agent-network-briefing.webp',
  project: '/assets/marketing/industry-cards/agent-network-project.webp',
  invoice: '/assets/marketing/industry-cards/agent-network-invoice.webp',
  records: '/assets/marketing/industry-cards/agent-network-records.webp',
  finance: '/assets/marketing/industry-cards/agent-network-finance.webp',
  growth: '/assets/marketing/industry-cards/agent-network-growth.webp',
} as const;
