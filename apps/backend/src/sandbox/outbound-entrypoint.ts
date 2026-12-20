import { resolveSandboxDurableObjectId } from "@shiba/shared";
import { WorkerEntrypoint } from "cloudflare:workers";
import type { Env } from "../env.js";
import type { ModelFunding } from "../model-funding.js";
import { log } from "../obs/log.js";
import { redactSecrets } from "../security.js";
import { dispatchOutboundRequest } from "./outbound-dispatch.js";
import type { Sandbox } from "../adapters/sandbox/cloudflare/durable-object.js";

export interface SandboxOutboundProps {
  sandboxId: string;
}

/**
 * Per-sandbox outbound interceptor (Sandbox SDK 1.0). Registered on the
 * container after start(); credentials stay in the Worker via egress.ts.
 */
export class SandboxOutbound extends WorkerEntrypoint<Env, SandboxOutboundProps> {
  override async fetch(request: Request): Promise<Response> {
    const id = resolveSandboxDurableObjectId(this.env.Sandbox, this.ctx.props.sandboxId);
    const stub = this.env.Sandbox.get(id) as DurableObjectStub<Sandbox>;
    const config = await stub.getOutboundConfig();
    // A call goes out only once it is recorded. Without the record, a key
    // removed later could misbill the run either way, so the call is refused.
    const recordModelFunding = async (funding: ModelFunding): Promise<void> => {
      try {
        await stub.recordModelFunding(funding);
      } catch (error) {
        log.error("Model funding record failed", redactSecrets(String(error)));
        throw error;
      }
    };
    return dispatchOutboundRequest(request, this.env, config, recordModelFunding);
  }
}
