import type { Env } from "./env.js";
import { deleteEmployeeFiles, employeeFileBytes, EmployeeFilesError, type EmployeeFilesRef, listEmployeeFiles, loadEmployeeFiles } from "./employee-files.js";
import { resolveRequestIdentity } from "./request-auth.js";

const NO_STORE = { "Cache-Control": "private, no-store" };
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: NO_STORE });

/**
 * The signed-in person's own saved files with one employee. The caller must already
 * have checked that the employee is in this account and that a DELETE is same-origin.
 */
export async function handleEmployeeFiles(request: Request, env: Env, employee: Omit<EmployeeFilesRef, "ownerId">): Promise<Response> {
  const { userId } = request.headers.has("authorization") ? { userId: null } : await resolveRequestIdentity(request, env);
  if (!userId) return json({ error: "A signed-in human is required." }, 401);
  const ref = { ...employee, ownerId: userId };
  const path = new URL(request.url).searchParams.get("path") ?? undefined;
  try {
    if (request.method === "DELETE") {
      await deleteEmployeeFiles(env, ref, path);
      return json({ ok: true });
    }
    if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
    if (path === undefined) return json(await listEmployeeFiles(env, ref));
    const file = (await loadEmployeeFiles(env, ref))?.find((item) => item.path === path);
    if (!file) return json({ error: "File not found." }, 404);
    // An employee wrote this file, maybe from a web page. It is only ever downloaded, never opened here.
    return new Response(employeeFileBytes(file), {
      headers: {
        ...NO_STORE,
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${file.path.split("/").pop()}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof EmployeeFilesError) return json({ error: error.message }, 409);
    throw error;
  }
}
