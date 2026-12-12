export interface LandingSurface {
  id: 'slack' | 'discord' | 'teams';
  label: string;
  icon: string;
  initial: string;
  main: string;
  mainText: string;
  mainMuted: string;
  mainLine: string;
  mainCard: string;
  composer: string;
  accent: string;
  sidebar: string;
  sidebarText: string;
  sidebarMuted: string;
  workspace: string;
  channels: string[];
  title: string;
  presence: string;
  user: string;
  time: string;
  prompt: string;
  employee: string;
  command: string;
  task: string;
  detail: string;
  scope: string[];
  approval: string;
  guardrail: string;
  execution: string;
  result: string;
  input: string;
}

export const LANDING_SURFACES: LandingSurface[] = [
  {
    id: 'slack',
    label: 'Slack',
    icon: '/assets/channels/slack.svg',
    initial: 'S',
    main: '#ffffff', mainText: '#1d1c1d', mainMuted: '#616061', mainLine: '#e8e8e8', mainCard: '#f8f8f8', composer: '#ffffff',
    accent: '#4A154B',
    sidebar: '#3F0E40',
    sidebarText: '#F4EAF4',
    sidebarMuted: '#C7A9C8',
    workspace: 'OpenTools workspace',
    channels: ['eng-updates', 'launch-room', 'shiba-runs'],
    title: '# eng-updates',
    presence: 'Shiba app connected',
    user: 'Prince Pal',
    time: '9:41 AM',
    prompt: '@shiba improve first-run setup and open a PR',
    employee: 'Engineering employee',
    command: 'plan created · repository scoped to opentoolsorg/shiba',
    task: 'Improve first-run setup',
    detail: 'Clarify the setup checklist, fill empty states, and validate the install path.',
    scope: ['apps/web', 'docs/self-hosting', 'one branch'],
    approval: 'Approval request created in Shiba',
    guardrail: 'No sandbox starts until you approve in the Shiba app.',
    execution: 'Approved in Shiba · sandbox running checks',
    result: 'PR returned for human review · publish stays manual',
    input: 'Message #eng-updates',
  },
  {
    id: 'discord',
    label: 'Discord',
    icon: '/assets/channels/discord.svg',
    initial: 'D',
    main: '#313338', mainText: '#dbdee1', mainMuted: '#949ba4', mainLine: '#26272d', mainCard: '#2b2d31', composer: '#383a40',
    accent: '#5865F2',
    sidebar: '#1E1F22',
    sidebarText: '#F2F3F5',
    sidebarMuted: '#949BA4',
    workspace: 'Founder HQ',
    channels: ['product', 'marketing', 'agent-logs'],
    title: '# product',
    presence: 'Shiba bot online',
    user: 'princepal',
    time: 'Today at 9:41',
    prompt: '/shiba brief the onboarding audit',
    employee: 'Research employee',
    command: 'brief accepted · private workspace selected',
    task: 'Onboarding audit brief',
    detail: 'Compare the first-run journey, collect friction points, and return a concise brief.',
    scope: ['private workspace', 'read-only research', 'no publish'],
    approval: 'Review request waiting in Shiba',
    guardrail: 'The bot can prepare work. Only your approval starts execution.',
    execution: 'Approved in Shiba · research run started',
    result: 'Brief returned with evidence and open questions',
    input: 'Message #product',
  },
  {
    id: 'teams',
    label: 'Teams',
    icon: '/assets/channels/teams.svg',
    initial: 'T',
    main: '#ffffff', mainText: '#242424', mainMuted: '#616161', mainLine: '#e0e0e0', mainCard: '#f5f5f5', composer: '#ffffff',
    accent: '#6264A7',
    sidebar: '#252338',
    sidebarText: '#EFEDFA',
    sidebarMuted: '#A9A5C7',
    workspace: 'Marketing team',
    channels: ['General', 'Launch', 'Approvals'],
    title: 'Marketing · General',
    presence: 'Shiba app connected',
    user: 'Prince Pal',
    time: '9:41 AM',
    prompt: '@shiba prepare the Tuesday launch update',
    employee: 'Marketing employee',
    command: 'draft prepared · approval gate locked',
    task: 'Tuesday launch update',
    detail: 'Summarize shipped work, draft the announcement, and keep publishing manual.',
    scope: ['campaign draft', 'no external send', 'human publish'],
    approval: 'Approval card delivered to Shiba',
    guardrail: 'Teams shows the work card. Approval and execution stay inside Shiba.',
    execution: 'Approved in Shiba · draft generated',
    result: 'Ready for review · nothing was sent',
    input: 'Type a new message',
  },
];
