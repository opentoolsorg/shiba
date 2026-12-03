const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_ID = /^[A-Za-z0-9._~:-]{1,191}$/;

function approvalWorkTarget(id: string): string {
  return `/work/?view=board&task=${encodeURIComponent(id)}&taskKind=approval&tab=approval`;
}

/** Resolve the public pre-native `/links/{entity}/{id}` contract into an authenticated dashboard surface. */
export function universalLinkTarget(pathname: string): string | null {
  const match = pathname.match(/^\/links\/(approvals|threads|computers)\/([^/]+)\/?$/);
  if (!match) return null;
  let id = "";
  try {
    id = decodeURIComponent(match[2]!);
  } catch {
    return null;
  }
  if (!SAFE_ID.test(id)) return null;
  if (match[1] === "threads") {
    return THREAD_ID.test(id) ? `/threads/?session=${encodeURIComponent(id)}` : "/threads/";
  }
  if (match[1] === "approvals") return approvalWorkTarget(id);
  return "/settings/?tab=remote";
}
