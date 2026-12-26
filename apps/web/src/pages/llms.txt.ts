import { getCollection } from "astro:content";
import { CATEGORY_LABEL, getPublishedPosts } from "../lib/journal";

const SITE = "https://tryshiba.dev";

export async function GET() {
	const docs = (await getCollection("docs")).filter((d) => d.id.startsWith("docs/"));
	const links = docs
		.map((d) => `- [${d.data.title}](${SITE}/${d.id}/)${d.data.description ? `: ${d.data.description}` : ""}`)
		.join("\n");
	const posts = await getPublishedPosts();
	const postLinks = posts
		.map(
			(p) =>
				`- [${p.data.title}](${SITE}/blog/${p.id}/) (${CATEGORY_LABEL[p.data.category]}): ${p.data.description}`,
		)
		.join("\n");

	const body = `# Shiba

> AI employees for the work behind your company. Give an employee a role and a task, provide context, approve workspace execution, and review the result.

- Audience: teams working across engineering, design, marketing, sales, operations, finance, research, and revenue planning.
- Example outputs: a code change, design specification, campaign draft, account brief, operating checklist, pipeline summary, or draft budget using supplied figures.
- Roles: use built-in employee templates or custom instructions. Roles and skills guide work; they do not grant connected service access. The dashboard manages employee profiles under Agents.
- Execution: artifact workspaces create reviewable files without a repository. Repository tasks use GitHub. Employee tools and supplied context use linked briefs or explicitly granted app resources. Workspace runs require exact-request human approval; pull request publication requires a separate approval of the completed changes.
- Goals: employee goals connect outcome, materials, required files, immutable plans, approval, and review evidence. Team workspace-file execution uses a dedicated shared-room handoff with only the requesting person and pinned employee; team repository execution is not implemented.
- Finance and revenue: draft analysis from supplied information, not bookkeeping sync, payroll, payments, autonomous CRM updates, or guaranteed financial outcomes.
- Ownership and costs: free, open-source software (AGPL-3.0-only). A paid commercial license is a second option by signed agreement; its price is not set. Hosting and model usage are paid to the configured providers. Managed Shiba Cloud plans are planned and not on sale yet.
- Connections: model accounts, app accounts, and employee tool permissions are separate. App catalog listings and MCP presets are not proof of connected accounts or live vendor acceptance.
- Files: named deliverables have captured versions, saved review decisions, and a separate revision-approval workflow. Cloud artifact ZIP links expire after seven days and grant download access to anyone with the complete link.
- Context: the memory source library is owner-private, supports text/Markdown uploads and local keyword recall, and uses bounded project snapshots frozen at approval. It does not fetch saved reference URLs or automatically share a private library with a team.
- Skills: current instruction skills and versioned run-attached skills are account- or workspace-scoped. Run-attached drafts need explicit review and activation; legacy browser-local notes can be imported as drafts.
- Status: under active development. Supported connections still need validation in the installation; see ${SITE}/docs/readiness/ for current verification limits.
- Maintainer: Prince Pal (https://github.com/princepal9120)

## Links

- Website: ${SITE}/
- Docs: ${SITE}/docs/overview/
- GitHub source (AGPL-3.0-only): https://github.com/opentoolsorg/shiba
- How it works (one job, from ask to done): ${SITE}/how-it-works/
- Company brain (company facts with their sources, off by default, early access): ${SITE}/company-brain/
- Custom agents (a Shiba engineer sets up an agent for one job; small teams can use a plan): ${SITE}/custom-agents/
- Connectors (chat, email and apps, each with its real state): ${SITE}/connectors/
- Why self-host AI employees: ${SITE}/why-shiba/
- Shiba for teams (your own Cloudflare account and model keys, approvals and receipts, ways to run it): ${SITE}/for-teams/
- Shiba compared with Viktor (hosting, keys, approval, records, license and upkeep): ${SITE}/compare/viktor/
- Agents (each job and employee template in one list, and ready teams by kind of business; jobs are in early access): ${SITE}/agents/
- Features (approval gates, self-hosted control, private workspaces, reviewable runs): ${SITE}/features/
- Use cases by kind of business: ${SITE}/industries/
- Research notes: ${SITE}/research/
- Security overview: ${SITE}/security/
- Licensing: ${SITE}/licensing/
- Pricing (free to self-host; the Shiba Cloud plans from $49 a month are planned, not on sale yet; plans from $199 have help from a forward deployed engineer): ${SITE}/pricing/
- Book a demo: ${SITE}/demo/
- About the project: ${SITE}/about/
- Marketplace (employee templates, plugins, skills, integrations, MCP presets and extensions, each with its status and setup steps): ${SITE}/marketplace/
- How work moves through Shiba: ${SITE}/network/
- Blog (product notes and practical guides): ${SITE}/blog/
- Join waitlist & contribute: ${SITE}/waitlist/
- Privacy notice: ${SITE}/privacy/
- Terms of use: ${SITE}/terms/

## Installation and security

- Edge Orchestrator: Cloudflare Workers + Agents SDK (TypeScript) routing requests at the edge.
- Sandbox containers: Cloudflare Sandbox SDK + Containers provide isolated Linux containers per task.
- Credentials: Supported provider-backed execution uses Worker-side egress authorization. Review the authentication-mode limits in ${SITE}/docs/configuration/ and ${SITE}/docs/security/ before choosing a connection.
- State & Memory: Cloudflare Durable Objects + SQLite for approval queues, logs, and owner-private source storage/search. Uploaded source versions and artifacts use private storage. Other memory adapters may use Vectorize; that is separate from the source library’s local keyword recall.
- Access: Configured Cloudflare Access or built-in Better Auth sessions establish identity; workspace membership, deployment administration, employee capabilities, resource grants, and action approvals remain separate.

## Documentation

${links}
${
	posts.length > 0
		? `
## Blog

Product notes and practical guides. Articles link to current documentation and distinguish implemented behavior from live verification.

${postLinks}
`
		: ""
}
`;

	return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
