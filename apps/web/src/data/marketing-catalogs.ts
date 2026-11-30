export type MarketingItem = {
  slug: string;
  name: string;
  eyebrow: string;
  summary: string;
  outcome: string;
  cadence: string;
  points: string[];
  boundary: string;
};

export const FEATURES: MarketingItem[] = [
  {
    slug: 'approval-gates', name: 'Approval gates', eyebrow: 'Control plane',
    summary: 'Every proposed run stops for a human decision before the sandbox starts.', outcome: 'Review before execution', cadence: 'Every run',
    points: ['Read the repository, workspace, and requested actions before approving.', 'Reject unclear work without creating a sandbox or spending model usage.', 'Keep publishing and sending as separate human decisions.'],
    boundary: 'A schedule, chat request, or integration never becomes blanket approval.',
  },
  {
    slug: 'self-hosted-control', name: 'Self-hosted control', eyebrow: 'Ownership',
    summary: 'Run the workspace in infrastructure you control instead of renting access to a closed account.', outcome: 'Your servers and data', cadence: 'Always on',
    points: ['Deploy on Cloudflare or infrastructure you operate.', 'Inspect the AGPL-3.0 source before trusting the system.', 'Keep credentials, artifacts, and workspace state in your installation.'],
    boundary: 'Self-hosting also means you own setup, access, operation, and model cost.',
  },
  {
    slug: 'employee-templates', name: 'Employee templates', eyebrow: 'Team system',
    summary: 'Start with built-in engineering, marketing, research, and operations employees, then shape custom roles.', outcome: 'A team from day one', cadence: 'Per brief',
    points: ['Give each employee a concrete responsibility and expected output.', 'Customize instructions for the roles your team repeats.', 'Use robot identities to make responsibility visible and memorable.'],
    boundary: 'A template is a working brief, not connected access or permission to act.',
  },
  {
    slug: 'private-workspaces', name: 'Private workspaces', eyebrow: 'Context',
    summary: 'Use repositories for coding work and configured private workspaces for file-based deliverables.', outcome: 'Work in the right place', cadence: 'Per task',
    points: ['Coding tasks use the GitHub repository you approve.', 'Document work can use private artifact storage when configured.', 'Review returned files before publishing or sending them.'],
    boundary: 'Workspace access is configured per installation and is not automatic.',
  },
  {
    slug: 'reviewable-runs', name: 'Reviewable runs', eyebrow: 'Audit trail',
    summary: 'Runs report what happened, which checks ran, and where human review is still needed.', outcome: 'Evidence, not vibes', cadence: 'Every result',
    points: ['Inspect changed files, generated artifacts, and reported checks.', 'Continue the conversation without losing task context.', 'Treat unfinished or uncertain output as review work, not fact.'],
    boundary: 'A completed run still needs human judgment before use.',
  },
  {
    slug: 'integration-catalog', name: 'Integration catalog', eyebrow: 'Tools',
    summary: 'Plan app connections, MCP presets, reusable skills, and automation around your workspace.', outcome: 'Tools with boundaries', cadence: 'As configured',
    points: ['Browse app entries, MCP server presets, and workflow templates.', 'Connect only the tools your installation needs.', 'Verify access in your own deployment before relying on it.'],
    boundary: 'Catalog entries are not proof of connected accounts or live vendor access.',
  },
];

export const INDUSTRIES: MarketingItem[] = [
  {
    slug: 'b2b-saas', name: 'B2B SaaS', eyebrow: 'Product teams',
    summary: 'Turn product context into engineering changes, launch briefs, research, and operating handoffs.', outcome: 'Ship with review', cadence: 'Weekly loops',
    points: ['Prepare small repository changes behind approval.', 'Draft launch and lifecycle material from supplied positioning.', 'Turn customer evidence into research your team can inspect.'],
    boundary: 'Shiba does not publish, message customers, or change production systems without separate human action.',
  },
  {
    slug: 'agencies', name: 'Agencies', eyebrow: 'Client work',
    summary: 'Use repeatable employee briefs for client research, reporting, campaign drafts, and delivery operations.', outcome: 'Consistent client output', cadence: 'Per account',
    points: ['Standardize research and reporting briefs across client accounts.', 'Prepare campaign drafts for strategists to review.', 'Create handoff checklists and operating notes from repeated delivery work.'],
    boundary: 'Client accounts, credentials, publishing, and sending stay outside the template itself.',
  },
  {
    slug: 'startups', name: 'Startups', eyebrow: 'Lean teams',
    summary: 'Give a small team extra leverage across engineering, marketing, research, and operations without losing control.', outcome: 'More leverage per person', cadence: 'Daily',
    points: ['Brief one concrete task at a time and review the returned work.', 'Use built-in employees for the first useful loops.', 'Self-host when ownership and cost control matter.'],
    boundary: 'The software does not remove the need for setup, review, or operational responsibility.',
  },
  {
    slug: 'engineering-teams', name: 'Engineering teams', eyebrow: 'Developer workflows',
    summary: 'Delegate focused repository work with explicit approval, inspectable changes, and reviewable check output.', outcome: 'Reviewable code help', cadence: 'Per pull request',
    points: ['Use GitHub repositories as the coding workspace.', 'Inspect diffs and checks before merging.', 'Keep the GitHub token scoped to the approved repository path.'],
    boundary: 'A run does not merge, release, deploy, or bypass branch protection by itself.',
  },
  {
    slug: 'operations-teams', name: 'Operations teams', eyebrow: 'Repeatable work',
    summary: 'Convert repeated processes into checklists, handoffs, readiness notes, and recovery runbooks.', outcome: 'Cleaner handoffs', cadence: 'Recurring',
    points: ['Document recurring operational work in a form people can follow.', 'Prepare readiness and recovery notes for review.', 'Keep sensitive operational decisions visible.'],
    boundary: 'Runbooks are drafts until the accountable operator reviews them.',
  },
  {
    slug: 'solo-founders', name: 'Solo founders', eyebrow: 'One-person company',
    summary: 'Use a small AI workforce for product, marketing, research, and operating work while keeping the final say.', outcome: 'A team-shaped workflow', cadence: 'Daily',
    points: ['Start with low-risk tasks you can verify quickly.', 'Use one employee for one clear responsibility.', 'Keep approval and publishing decisions explicit.'],
    boundary: 'Shiba helps prepare work; the founder still owns judgment and external action.',
  },
];

export const RESEARCH_GUIDES: MarketingItem[] = [
  {
    slug: 'approval-first-ai', name: 'Approval-first AI operations', eyebrow: 'Research note',
    summary: 'Why execution boundaries matter when AI employees prepare code, messages, campaigns, or operating decisions.', outcome: 'Human control model', cadence: 'Foundational',
    points: ['Separate drafting from execution.', 'Make approval scope visible before work starts.', 'Treat reverse actions and publishing as distinct decisions.'],
    boundary: 'Research notes explain design tradeoffs; they are not compliance certification.',
  },
  {
    slug: 'self-hosted-agent-architecture', name: 'Self-hosted agent architecture', eyebrow: 'Research note',
    summary: 'How ownership changes when the workspace, credentials, artifacts, and agent execution live in your own installation.', outcome: 'Ownership model', cadence: 'Foundational',
    points: ['Inspect the source and deployment boundary.', 'Understand where credentials and artifacts live.', 'Compare operational responsibility with hosted convenience.'],
    boundary: 'Self-hosting shifts responsibility to your team; it does not remove it.',
  },
  {
    slug: 'human-review-economics', name: 'The economics of human review', eyebrow: 'Research note',
    summary: 'A practical frame for deciding when autonomous drafting is useful and when review cost exceeds the value of the output.', outcome: 'Task selection model', cadence: 'Decision guide',
    points: ['Start with low-risk, verifiable tasks.', 'Measure review effort against output quality.', 'Tighten instructions where work repeats.'],
    boundary: 'The guide is a decision framework, not a benchmark claim.',
  },
  {
    slug: 'ai-employee-briefs', name: 'Writing employee briefs', eyebrow: 'Research note',
    summary: 'How to turn a vague role into a concrete responsibility with context, output shape, review criteria, and boundaries.', outcome: 'Better task briefs', cadence: 'Practical guide',
    points: ['Name the artifact first.', 'Define the context the employee may use.', 'State what requires approval or human follow-up.'],
    boundary: 'A better brief improves reviewability; it does not authorize external action.',
  },
];
