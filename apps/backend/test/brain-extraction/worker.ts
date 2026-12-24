/** Local Worker for the extraction test: runs the product's own extraction on one text. */
import { extractSourceClaims } from "../../src/brain/brain-extract.js";

export default {
  async fetch(request: Request, env: { AI: Ai }): Promise<Response> {
    if (request.method !== "POST") return new Response("ready");
    const { label, text, model } = (await request.json()) as {
      label: string;
      text: string;
      model?: string;
    };
    try {
      const extractionEnv = { AI: env.AI, ORCHESTRATOR_MODEL: model ?? "" };
      return Response.json({ claims: await extractSourceClaims(extractionEnv, "file", label, text) });
    } catch (error) {
      return Response.json({ error: String(error) });
    }
  },
};
