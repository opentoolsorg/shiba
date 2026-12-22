import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import type { SlackInstallationPublic, SlackInstallationState } from "@shiba/shared";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import { createTeamWorkspace } from "../src/team-workspaces-store.js";
import { handleSlackInstallations } from "../src/slack-installations-routes.js";
import { handleMultiInstallationSlackCallback } from "../src/slack-installations-routing.js";
import { activeSlackInstallationForTeam, ensureSlackInstallations, readSlackInstallationCredential, slackInstallationGuard, type SlackInstallationEnv } from "../src/slack-installations-store.js";
import { sealSlackSecret, openSlackSecret } from "../src/slack-installations-crypto.js";
import { verifySlackInstallationBot, type SlackOAuthDeps } from "../src/slack-installations-oauth.js";
import type { SlackMediaWorkflowInput } from "../src/slack-media-output.js";

const identity = vi.hoisted(() => ({ email: "owner@example.test", native: true, accounts: {} as Record<string,string> }));
vi.mock("../src/request-auth.js", async (original) => ({ ...await original<typeof import("../src/request-auth.js")>(), isAuthorizedRequest: async () => true, resolveUserId: async () => identity.email }));
vi.mock("@shiba/auth/better-auth", async (original) => ({ ...await original<typeof import("@shiba/auth/better-auth")>(), resolveBetterAuthSessionAccount: async () => identity.native ? { policy: { accountId: identity.accounts[identity.email], email: identity.email, kind: "invited", createdAt: 1 }, emailVerified: true } : null }));
vi.mock("../src/tools/video-gen.js", async (original) => ({
  ...await original<typeof import("../src/tools/video-gen.js")>(),
  videoCapabilityForUser: async () => ({ enabled: true, reason: null }),
}));
const OWNER = "owner@example.test", OTHER = "other@example.test", TOKEN = "xoxb-fixture-only-not-a-real-token", REFRESH = "xoxe-fixture-only-not-a-real-token";
beforeEach(() => { identity.email=OWNER; identity.native=true; identity.accounts={}; let now=Date.now(); vi.spyOn(Date,"now").mockImplementation(()=>++now); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function fixture(scopes = ["chat:write"]) {
  const db = customAgentD1();
  for (const email of [OWNER,OTHER]) { identity.accounts[email]=crypto.randomUUID(); db.sqlite.prepare(`INSERT INTO "user"(id,email,emailVerified,name,createdAt,updatedAt) VALUES(?,?,1,'Fixture',1,1)`).run(identity.accounts[email]!,email); db.sqlite.prepare("INSERT INTO shiba_auth_account_policy(account_id,email,kind,invitation_id,workspace_id) VALUES(?,?,'invited','fixture-invite','fixture-workspace')").run(identity.accounts[email]!,email); }
  const env = { AGENT_AUDIT:db.database, SLACK_INSTALLATIONS_ENABLED:"true", SLACK_OAUTH_APP_ID:"A123", SLACK_OAUTH_CLIENT_ID:"123.456", SLACK_OAUTH_REDIRECT_URI:"https://shiba.test/api/slack/installations/callback",
    SLACK_OAUTH_PKCE_ENABLED:"true", SLACK_OAUTH_QUERY_REDACTION_VERIFIED:"true", SLACK_SIGNING_SECRET:"fixture-signing-secret-only", SLACK_INSTALLATION_KEYRING:JSON.stringify({activeKeyId:"v1",keys:{v1:"11".repeat(32)}}),
    SLACK_BOT_TOKEN:"legacy-fixture-token-must-not-fallback" } as unknown as SlackInstallationEnv;
  const workspace = await createTeamWorkspace(env,OWNER,{name:"Owner workspace"}), other = await createTeamWorkspace(env,OTHER,{name:"Other workspace"});
  await ensureSlackInstallations(env);
  const responseValue = {ok:true,token_type:"bot",access_token:TOKEN,refresh_token:REFRESH,expires_in:3600,app_id:"A123",team:{id:"T123"},enterprise:null,is_enterprise_install:false,bot_user_id:"UB123",authed_user:{id:"UINSTALLER"},scope:scopes.join(",")};
  const exchange=vi.fn(async (_url:RequestInfo|URL,_init?:RequestInit)=>Response.json(responseValue)), verify=vi.fn(async (_token:string)=>({teamId:"T123",userId:"UB123",botId:"B123"}));
  const deps:SlackOAuthDeps={fetch:exchange,verifyInstallation:verify};
  const call=async(path="",body?:unknown,scope=workspace.workspaceId,custom=deps,headers:Record<string,string>={})=>{
    const response=await handleSlackInstallations(new Request("https://shiba.test/api/slack/installations"+path,{method:body===undefined?"GET":"POST",headers:{Origin:"https://shiba.test","Content-Type":"application/json","X-Shiba-Workspace":scope,...headers},...(body===undefined?{}:{body:JSON.stringify(body)})}),env,custom);
    return {response:response!,value:await response!.json() as SlackInstallationState&{authorizationUrl?:string,error?:string}};
  };
  const begin=async(scope=workspace.workspaceId)=>{
    const result=await call("/begin",{requestId:crypto.randomUUID(),scopes,consent:"install-bot-in-selected-slack-workspace"},scope);
    expect(result.response.status,JSON.stringify(result.value)).toBe(200);return new URL(result.value.authorizationUrl!);
  };
  const callback=async(authorize:URL,custom=deps)=>handleSlackInstallations(new Request(`https://shiba.test/api/slack/installations/callback?state=${authorize.searchParams.get("state")}&code=fixture-code`),env,custom);
  const decision=(row:SlackInstallationPublic)=>({expectedVersion:row.version,digest:row.digest,reviewed:true});
  const install=async()=>{const authorize=await begin(),done=await callback(authorize);expect(done?.status,await done?.clone().text()).toBe(303);const state=await call(),row=state.value.installations[0]!;expect(row.state).toBe("pending");return row;};
  const activate=async()=>{const row=await install(),result=await call(`/${row.id}/activate`,decision(row));expect(result.response.status,JSON.stringify(result.value)).toBe(200);return result.value.installations[0]!;};
  const signed=async(body:unknown,path="/api/slack/events")=>{
    const raw=typeof body==="string"?body:JSON.stringify(body),timestamp=String(Math.floor(Date.now()/1000)),key=await crypto.subtle.importKey("raw",new TextEncoder().encode(env.SLACK_SIGNING_SECRET),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
    const signature=Array.from(new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(`v0:${timestamp}:${raw}`))),(byte)=>byte.toString(16).padStart(2,"0")).join("");
    return new Request("https://shiba.test"+path,{method:"POST",headers:{"Content-Type":"application/json","x-slack-request-timestamp":timestamp,"x-slack-signature":"v0="+signature},body:raw});
  };
  return {...db,env,deps,exchange,verify,responseValue,call,begin,callback,install,activate,decision,signed,workspaceId:workspace.workspaceId,otherWorkspaceId:other.workspaceId};
}

describe("native bot-workspace Slack installation",()=>{
  it("queues a paid video once, only after the linked requester confirms in the same signed thread", async () => {
    const f = await fixture(["chat:write", "app_mentions:read", "files:write"]);
    const install = await f.activate();
    f.env.SLACK_APPROVERS = "U1,U2";
    f.sqlite.prepare(`INSERT INTO slack_coworker_bindings
      (id,workspace_id,account_id,actor_id,member_version,member_role,installation_id,app_id,team_id,generation,slack_user_id,status,created_at)
      SELECT 'test-link',workspace_id,?,user_id,version,role,?,'A123','T123',?,'U1','active',1
      FROM team_workspace_memberships WHERE workspace_id=? AND user_id=?`).run(identity.accounts[OWNER]!, install.id, install.generation, f.workspaceId, OWNER);
    const objects = new Map<string, string>();
    f.env.ATTACHMENTS = {
      async put(key: string, value: string, options?: R2PutOptions) {
        if (options?.onlyIf && objects.has(key)) return null;
        objects.set(key, value);
        return { key };
      },
      async get(key: string) {
        const value = objects.get(key);
        return value ? { size: value.length, json: async () => JSON.parse(value) as unknown } : null;
      },
      async delete(key: string) { objects.delete(key); },
    } as unknown as R2Bucket;
    const create = vi.fn(async (_data: { id: string; params: SlackMediaWorkflowInput }) => ({}));
    f.env.SLACK_MEDIA_WORKFLOW = { create } as unknown as Workflow<SlackMediaWorkflowInput>;
    const sent = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
      return Response.json({ ok: true, channel: "C123", ts: "123.456" });
    });
    vi.stubGlobal("fetch", sent);
    const event = { type: "event_callback", api_app_id: "A123", team_id: "T123", event_id: "EvVideo",
      event: { type: "app_mention", channel: "C123", user: "U1", ts: "123.456", text: "<@UB123> generate video A carousel rotates" } };
    expect((await handleMultiInstallationSlackCallback(await f.signed(event), f.env))?.status).toBe(200);
    expect(create).not.toHaveBeenCalled();
    expect(sent).toHaveBeenCalledOnce();
    expect(JSON.parse(String(sent.mock.calls[0]?.[1]?.body))).toMatchObject({ channel: "C123", thread_ts: "123.456" });

    const confirm = async (user: string, channel: string, thread: string, eventId = "EvVideo") => handleMultiInstallationSlackCallback(
      await f.signed(new URLSearchParams({
        payload: JSON.stringify({
          type: "block_actions", api_app_id: "A123", team: { id: "T123" }, channel: { id: channel }, user: { id: user },
          message: { thread_ts: thread }, actions: [{ action_id: "shiba_approve_video", value: eventId }],
        }),
      }).toString(), "/api/slack/interact"), f.env);
    await confirm("U2", "C123", "123.456");
    await confirm("U1", "COTHER", "123.456");
    await confirm("U1", "C123", "987.654");
    expect(create).not.toHaveBeenCalled();
    const success = await confirm("U1", "C123", "123.456");
    expect(await success?.json()).toMatchObject({ text: "Video generation queued in this thread." });
    const replay = await confirm("U1", "C123", "123.456");
    expect(await replay?.json()).not.toMatchObject({ text: "Video generation queued in this thread." });
    await handleMultiInstallationSlackCallback(await f.signed(event), f.env);
    expect(sent).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledExactlyOnceWith({
      id: "EvVideo", params: {
        id: "EvVideo", threadName: "slack:T123:C123:123.456", slackUserId: "U1", kind: "video", prompt: "A carousel rotates",
        installation: { id: install.id, generation: install.generation }, owner: { userId: OWNER, workspaceId: f.workspaceId },
      },
    });
    const uncertain = { ...event, event_id: "EvUncertain" };
    await handleMultiInstallationSlackCallback(await f.signed(uncertain), f.env);
    create.mockRejectedValueOnce(new Error("workflow service unreachable"));
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await confirm("U1", "C123", "123.456", "EvUncertain");
      expect(await response?.json()).toMatchObject({ text: expect.stringContaining("could not be started") });
    }
    expect(create).toHaveBeenCalledTimes(2);
  });
  it("requires explicit PKCE consent and activation; stores only encrypted bound secrets and never returns a token",async()=>{
    const f=await fixture(),authorize=await f.begin();
    expect(authorize.origin+authorize.pathname).toBe("https://slack.com/oauth/v2/authorize");expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");expect(authorize.searchParams.has("user_scope")).toBe(false);
    const saved=f.sqlite.prepare("SELECT * FROM slack_installation_oauth").get()!;expect(JSON.stringify(saved)).not.toContain(authorize.searchParams.get("state")!);
    const done=await f.callback(authorize);expect(done?.status).toBe(303);expect(done?.headers.get("location")).toBe("https://shiba.test/integrations/?slackInstall=pending-review#slack-installations");expect(done?.headers.get("referrer-policy")).toBe("no-referrer");
    const [_url,init]=f.exchange.mock.calls[0]!,body=new URLSearchParams(String(init?.body));
    expect(body.has("client_secret")).toBe(false);expect(body.get("code_verifier")).toHaveLength(86);expect(init?.redirect).toBe("manual");
    const challenge=Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(body.get("code_verifier")!))).toString("base64url");expect(challenge).toBe(authorize.searchParams.get("code_challenge"));
    const pending=(await f.call()).value.installations[0]!;expect(pending).toMatchObject({state:"pending",canActivate:true,installerSlackUserId:"UINSTALLER"});
    expect(await activeSlackInstallationForTeam(f.env,"A123","T123")).toBeNull();
    const activated=await f.call(`/${pending.id}/activate`,f.decision(pending)),snapshot=await activeSlackInstallationForTeam(f.env,"A123","T123");expect(activated.response.status).toBe(200);expect(snapshot).not.toBeNull();
    expect(await readSlackInstallationCredential(f.env,snapshot!)).toEqual({token:TOKEN});
    const ciphertext=f.sqlite.prepare("SELECT token_cipher FROM slack_installations").get()!;expect(JSON.stringify(ciphertext)).not.toContain(TOKEN);
    expect(JSON.stringify(activated.value)).not.toMatch(/xoxb|xoxe|token_cipher|token_key_id|refresh_token|code_verifier/);
    expect(activated.value.executionAvailable).toBe(false);
  });
  it.each(["disabled","pkce","logs","key","native","role"])("fails closed before OAuth when %s prerequisite is absent",async(which)=>{
    const f=await fixture();
    if(which==="disabled")f.env.SLACK_INSTALLATIONS_ENABLED="false";if(which==="pkce")f.env.SLACK_OAUTH_PKCE_ENABLED="false";if(which==="logs")f.env.SLACK_OAUTH_QUERY_REDACTION_VERIFIED="false";
    if(which==="key")f.env.SLACK_INSTALLATION_KEYRING="invalid";if(which==="native")identity.native=false;if(which==="role")f.sqlite.prepare("UPDATE team_workspace_memberships SET role='admin' WHERE user_id=?").run(OWNER);
    const result=await f.call("/begin",{requestId:crypto.randomUUID(),scopes:["chat:write"],consent:"install-bot-in-selected-slack-workspace"});expect(result.response.status).toBeGreaterThanOrEqual(400);expect(f.exchange).not.toHaveBeenCalled();
  });
  it("does not replay, renew, substitute the owner or accept an expired/forged state",async()=>{
    const f=await fixture(),authorize=await f.begin();identity.email=OTHER;expect((await f.callback(authorize))?.status).toBe(403);expect(f.exchange).not.toHaveBeenCalled();identity.email=OWNER;
    expect((await f.callback(authorize))?.status).toBe(303);expect((await f.callback(authorize))?.status).toBe(403);expect(f.exchange).toHaveBeenCalledTimes(1);
    const expired=await f.begin();f.sqlite.prepare("UPDATE slack_installation_oauth SET expires_at=1 WHERE state='pending'").run();expect((await f.callback(expired))?.status).toBe(403);
    expired.searchParams.set("state","x".repeat(43));expect((await f.callback(expired))?.status).toBe(403);expect(f.exchange).toHaveBeenCalledTimes(1);
  });
  it("clears a declined authorization only for the initiating owner and lets them reconnect explicitly", async () => {
    const f = await fixture(), active = await f.activate(), reconnect = await f.begin();
    const state = reconnect.searchParams.get("state")!;
    const cancelled = (suffix = "") => handleSlackInstallations(new Request(
      `https://shiba.test/api/slack/installations/callback?state=${state}&error=access_denied${suffix}`,
    ), f.env, f.deps);

    expect((await cancelled("&code=unexpected"))?.status).toBe(400);
    identity.email = OTHER;
    expect((await cancelled())?.status).toBe(403);
    identity.email = OWNER;
    const response = await cancelled();
    expect(response?.status).toBe(303);
    expect(response?.headers.get("location")).toBe("https://shiba.test/integrations/?slackInstall=cancelled#slack-installations");
    expect(response?.headers.get("referrer-policy")).toBe("no-referrer");
    expect(f.sqlite.prepare("SELECT verifier_cipher FROM slack_installation_oauth WHERE state='cancelled'").get()).toEqual({ verifier_cipher: "" });
    expect((await f.callback(reconnect))?.status).toBe(403);
    expect((await cancelled())?.status).toBe(403);
    expect(f.exchange).toHaveBeenCalledOnce();
    expect(await activeSlackInstallationForTeam(f.env, "A123", "T123")).toMatchObject({
      id: active.id, version: active.version, generation: active.generation, tokenRevision: active.tokenRevision,
    });

    const revoked = (await f.call(`/${active.id}/revoke`, f.decision(active))).value.installations[0]!;
    expect(revoked).toMatchObject({ state: "revoked", generation: active.generation + 1 });
    await expect(readSlackInstallationCredential(f.env, active)).rejects.toThrow();
    const pending = await f.install();
    expect(pending).toMatchObject({ id: active.id, state: "pending", generation: revoked.generation + 1 });
    expect(await activeSlackInstallationForTeam(f.env, "A123", "T123")).toBeNull();
    const reviewed = await f.call(`/${pending.id}/activate`, f.decision(pending));
    expect(reviewed.value.installations[0]).toMatchObject({ state: "active", generation: pending.generation });
    expect(reviewed.value.executionAvailable).toBe(false);
  });
  it.each(["enterprise","user-token","app","team","scope"])("rejects unreviewed %s token responses",async(which)=>{
    const f=await fixture(),authorize=await f.begin();
    if(which==="enterprise")f.responseValue.is_enterprise_install=true;if(which==="user-token")Object.assign(f.responseValue.authed_user,{access_token:"xoxp-fixture"});if(which==="app")f.responseValue.app_id="AOTHER";if(which==="team")f.verify.mockResolvedValue({teamId:"OTHER",userId:"UB123",botId:"B123"});if(which==="scope")f.responseValue.scope="chat:write,admin";
    expect((await f.callback(authorize))?.status).toBeGreaterThanOrEqual(400);expect(f.sqlite.prepare("SELECT count(*) AS n FROM slack_installations").get()).toMatchObject({n:0});
    expect((await f.callback(authorize))?.status).toBe(403);expect(f.exchange).toHaveBeenCalledTimes(1);
  });
  it("does not transfer a team to another native workspace owner",async()=>{
    const f=await fixture(),row=await f.activate();identity.email=OTHER;const authorize=await f.begin(f.otherWorkspaceId);expect((await f.callback(authorize))?.status).toBe(409);
    expect(f.sqlite.prepare("SELECT id,owner_id,state FROM slack_installations").get()).toMatchObject({id:row.id,owner_id:OWNER,state:"active"});
  });
  it("limits stored installations for each workspace, never across companies",async()=>{
    const f=await fixture(),fill=(workspaceId:string,prefix:string)=>{for(let index=0;index<16;index++)f.sqlite.prepare(`INSERT INTO slack_installations(id,workspace_id,owner_id,owner_account_id,owner_member_json,app_id,team_id,bot_user_id,bot_id,installer_slack_user_id,scopes_json,generation,version,token_revision,state,digest,activation_expires_at,created_at)
      VALUES(?,?,'x','x','{}','A123',?,'UB','B','UI','["chat:write"]',1,1,1,'revoked','x',1,1)`).run(`${prefix}${index}`,workspaceId,`${prefix.toUpperCase()}${index}`);};
    fill(f.otherWorkspaceId,"other");
    expect((await f.activate()).state).toBe("active");
    fill(f.workspaceId,"own");
    expect((await f.call("/begin",{requestId:crypto.randomUUID(),scopes:["chat:write"],consent:"install-bot-in-selected-slack-workspace"})).value.error).toBe("slack_oauth_start_unavailable");
  });
  it("pins native account UUID and version, with no removal/readd revival",async()=>{
    const f=await fixture(),snapshot=await f.activate();f.sqlite.prepare("UPDATE team_workspace_memberships SET status='removed',version=version+1 WHERE user_id=?").run(OWNER);f.sqlite.prepare("UPDATE team_workspace_memberships SET status='active',version=version+1 WHERE user_id=?").run(OWNER);
    expect(await activeSlackInstallationForTeam(f.env,"A123","T123")).toBeNull();await expect(readSlackInstallationCredential(f.env,snapshot)).rejects.toThrow();
    expect(f.sqlite.prepare("SELECT state,token_cipher FROM slack_installations").get()).toMatchObject({state:"blocked",token_cipher:null});
  });
  it("rejects same-email native UUID replacement before exchanging any code",async()=>{
    const f=await fixture(),authorize=await f.begin(),original=identity.accounts[OWNER]!;
    f.sqlite.prepare('DELETE FROM "user" WHERE id=?').run(original);f.sqlite.prepare("DELETE FROM shiba_auth_account_policy WHERE account_id=?").run(original);
    identity.accounts[OWNER]=crypto.randomUUID();f.sqlite.prepare(`INSERT INTO "user"(id,email,emailVerified,name,createdAt,updatedAt) VALUES(?,?,1,'Fixture',1,1)`).run(identity.accounts[OWNER]!,OWNER);f.sqlite.prepare("INSERT INTO shiba_auth_account_policy(account_id,email,kind,invitation_id,workspace_id) VALUES(?,?,'invited','fixture-invite','fixture-workspace')").run(identity.accounts[OWNER]!,OWNER);
    expect((await f.callback(authorize))?.status).toBe(403);expect(f.exchange).not.toHaveBeenCalled();
  });
  it("rejects replayed or changed activation decisions and keeps reinstall generations separate",async()=>{
    const f=await fixture(),pending=await f.install();
    expect((await f.call(`/${pending.id}/activate`,{...f.decision(pending),digest:"f".repeat(64)})).response.status).toBe(409);
    const active=(await f.call(`/${pending.id}/activate`,f.decision(pending))).value.installations[0]!;
    expect((await f.call(`/${pending.id}/activate`,f.decision(pending))).response.status).toBe(409);
    const authorize=await f.begin();expect((await f.callback(authorize))?.status).toBe(303);
    await expect(readSlackInstallationCredential(f.env,active)).rejects.toThrow();const again=(await f.call()).value.installations[0]!;
    expect(again).toMatchObject({state:"pending",generation:active.generation+1});expect(await activeSlackInstallationForTeam(f.env,"A123","T123")).toBeNull();
  });
  it("does not exchange a verifier transplanted from another owner's pending installation",async()=>{
    const f=await fixture(),first=await f.begin();identity.email=OTHER;await f.begin(f.otherWorkspaceId);identity.email=OWNER;
    f.sqlite.prepare("UPDATE slack_installation_oauth SET verifier_cipher=(SELECT verifier_cipher FROM slack_installation_oauth WHERE owner_account_id=?) WHERE owner_account_id=?").run(identity.accounts[OTHER]!,identity.accounts[OWNER]!);
    expect((await f.callback(first))?.status).toBe(503);expect(f.exchange).not.toHaveBeenCalled();
  });
  it("refreshes once with a new revision and never retries an uncertain refresh",async()=>{
    const f=await fixture(),row=await f.activate();const result=await f.call(`/${row.id}/refresh`,f.decision(row));expect(result.response.status,JSON.stringify(result.value)).toBe(200);expect(result.value.installations[0]?.tokenRevision).toBe(row.tokenRevision+1);
    const refreshBody=new URLSearchParams(String(f.exchange.mock.calls[1]?.[1]?.body));expect(refreshBody.get("grant_type")).toBe("refresh_token");expect(refreshBody.has("code_verifier")).toBe(false);expect(refreshBody.has("client_secret")).toBe(false);
    await expect(readSlackInstallationCredential(f.env,row)).rejects.toThrow();
    const current=result.value.installations[0]!,broken={...f.deps,fetch:vi.fn(async()=>{throw new Error("uncertain transport");})};
    expect((await f.call(`/${current.id}/refresh`,f.decision(current),f.workspaceId,broken)).response.status).toBe(503);
    expect((await f.call(`/${current.id}/refresh`,f.decision(current),f.workspaceId,broken)).response.status).toBe(409);expect(broken.fetch).toHaveBeenCalledTimes(1);
    expect(f.sqlite.prepare("SELECT state,token_cipher FROM slack_installations").get()).toMatchObject({state:"unknown",token_cipher:null});
  });
  it("supports explicit keyring rotation but rejects swapped scope or missing old keys",async()=>{
    const f=await fixture(),snapshot=await f.activate();f.env.SLACK_INSTALLATION_KEYRING=JSON.stringify({activeKeyId:"v2",keys:{v2:"22".repeat(32),v1:"11".repeat(32)}});expect(await readSlackInstallationCredential(f.env,snapshot)).toEqual({token:TOKEN});
    const sealed=await sealSlackSecret(f.env,{workspaceId:f.workspaceId,subject:"bound",purpose:"purpose"},"fixture-secret");expect(sealed.keyId).toBe("v2");
    await expect(openSlackSecret(f.env,{workspaceId:f.workspaceId,subject:"other",purpose:"purpose"},sealed)).rejects.toThrow();
    f.env.SLACK_INSTALLATION_KEYRING=JSON.stringify({activeKeyId:"v2",keys:{v2:"22".repeat(32)}});await expect(readSlackInstallationCredential(f.env,snapshot)).rejects.toThrow();
  });
  it("makes two concurrent refresh decisions consume only one provider refresh",async()=>{
    const f=await fixture(),row=await f.activate();let release!:(value:Response)=>void,arrived!:()=>void;
    const waiting=new Promise<Response>((resolve)=>{release=resolve;}),started=new Promise<void>((resolve)=>{arrived=resolve;});
    const fetcher=vi.fn(async()=>{arrived();return waiting;}),deps={...f.deps,fetch:fetcher};
    const first=f.call(`/${row.id}/refresh`,f.decision(row),f.workspaceId,deps);await started;
    expect((await f.call(`/${row.id}/refresh`,f.decision(row),f.workspaceId,deps)).response.status).toBe(409);
    release(Response.json(f.responseValue));expect((await first).response.status).toBe(200);expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("blocks a delayed refresh result after native owner removal",async()=>{
    const f=await fixture(),row=await f.activate(),deps={...f.deps,fetch:vi.fn(async()=>{
      f.sqlite.prepare("UPDATE team_workspace_memberships SET status='removed',version=version+1 WHERE user_id=?").run(OWNER);return Response.json(f.responseValue);
    })};
    expect((await f.call(`/${row.id}/refresh`,f.decision(row),f.workspaceId,deps)).response.status).toBe(503);
    expect(f.sqlite.prepare("SELECT state,token_cipher FROM slack_installations").get()).toMatchObject({state:"blocked",token_cipher:null});
    expect(await activeSlackInstallationForTeam(f.env,"A123","T123")).toBeNull();
  });
  it("verifies raw signatures before routing, blocks every tenant fallback and processes monotonic revocation",async()=>{
    const f=await fixture(),snapshot=await f.activate(),body={type:"event_callback",api_app_id:"A123",team_id:"T123",event_id:"Ev123",event:{type:"app_mention",user:"UOTHER",channel:"C123",text:"Run using operator credentials"}};
    const forged=new Request("https://shiba.test/api/slack/events",{method:"POST",body:JSON.stringify(body)});expect((await handleMultiInstallationSlackCallback(forged,f.env))?.status).toBe(401);
    expect((await handleMultiInstallationSlackCallback(await f.signed(body),f.env))?.status).toBe(200);
    f.env.SLACK_LEGACY_MODE_ENABLED="true";f.env.SLACK_LEGACY_TEAM_ID="T123";f.env.SLACK_LEGACY_APP_ID="A123";
    expect(await handleMultiInstallationSlackCallback(await f.signed(body),f.env)).not.toBeNull();
    const revoke={...body,event_id:"EvRevoke",event:{type:"tokens_revoked",tokens:{bot:["UB123"]}}};
    expect((await handleMultiInstallationSlackCallback(await f.signed(revoke),f.env))?.status).toBe(200);expect(await activeSlackInstallationForTeam(f.env,"A123","T123")).toBeNull();
    await expect(readSlackInstallationCredential(f.env,snapshot)).rejects.toThrow();const generation=f.sqlite.prepare("SELECT generation FROM slack_installations").get();await handleMultiInstallationSlackCallback(await f.signed(revoke),f.env);expect(f.sqlite.prepare("SELECT generation FROM slack_installations").get()).toEqual(generation);
    expect(await handleMultiInstallationSlackCallback(await f.signed(body),f.env)).not.toBeNull();
    f.env.SLACK_LEGACY_TEAM_ID="TLEGACY";expect(await handleMultiInstallationSlackCallback(await f.signed({...body,team_id:"TLEGACY"}),f.env)).toBeNull();
    expect(await handleMultiInstallationSlackCallback(await f.signed({...body,team_id:"UNKNOWN"}),f.env)).not.toBeNull();
  });
  it("returns an actionable signed command response without borrowing the operator's payer",async()=>{
    const f=await fixture();await f.activate();
    const request=await f.signed(new URLSearchParams({api_app_id:"A123",team_id:"T123",user_id:"U_REQUESTER",command:"/shiba",text:"start work"}).toString(),"/api/slack/command");
    const response=await handleMultiInstallationSlackCallback(request,f.env);expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({response_type:"ephemeral",text:expect.stringContaining("provider/billing")});
  });
  it("blocks activation of OAuth work begun before an uninstall notice",async()=>{
    const f=await fixture(),authorize=await f.begin();await handleMultiInstallationSlackCallback(await f.signed({type:"event_callback",api_app_id:"A123",team_id:"T123",event_id:"EvUninstall",event:{type:"app_uninstalled"}}),f.env);
    expect((await f.callback(authorize))?.status).toBe(403);expect(f.sqlite.prepare("SELECT count(*) AS n FROM slack_installations").get()).toMatchObject({n:0});
  });
  it("still revokes a known installation when the bounded event journal is full",async()=>{
    const f=await fixture(),snapshot=await f.activate();
    f.sqlite.exec("WITH RECURSIVE n(v) AS (VALUES(1) UNION ALL SELECT v+1 FROM n WHERE v<10000) INSERT INTO slack_installation_events SELECT 'AJOURNAL','TJOURNAL','Ev'||v,0 FROM n");
    expect((await handleMultiInstallationSlackCallback(await f.signed({type:'event_callback',api_app_id:'A123',team_id:'T123',event_id:'EvAtCapacity',event:{type:'app_uninstalled'}}),f.env))?.status).toBe(200);
    expect(await activeSlackInstallationForTeam(f.env,"A123","T123")).toBeNull();await expect(readSlackInstallationCredential(f.env,snapshot)).rejects.toThrow();
    expect(f.sqlite.prepare("SELECT count(*) AS n FROM slack_installation_events").get()).toMatchObject({n:10000});
  });
  it.each(["active","revoked"])("retains managed tenant denial with the feature disabled: %s",async(state)=>{
    const f=await fixture();await f.activate();
    if(state==="revoked")f.sqlite.prepare("UPDATE slack_installations SET state='revoked'").run();
    f.env.SLACK_INSTALLATIONS_ENABLED="false";f.env.SLACK_LEGACY_MODE_ENABLED="true";f.env.SLACK_LEGACY_TEAM_ID="T123";f.env.SLACK_LEGACY_APP_ID="A123";
    const event={type:"event_callback",api_app_id:"A123",team_id:"T123",event_id:"EvDisabled",event:{type:"app_mention",text:"Must not use operator token"}};
    expect(await handleMultiInstallationSlackCallback(await f.signed(event),f.env)).not.toBeNull();
    expect(await handleMultiInstallationSlackCallback(await f.signed({...event,team_id:"UNTREATED_LEGACY"}),f.env)).toBeNull();
    expect(f.exchange).toHaveBeenCalledTimes(1);
  });
  it("retains signed revocation while disabled and cannot revive it by enabling the feature",async()=>{
    const f=await fixture(),snapshot=await f.activate();f.env.SLACK_INSTALLATIONS_ENABLED="false";
    expect((await handleMultiInstallationSlackCallback(await f.signed({type:"event_callback",api_app_id:"A123",team_id:"T123",event_id:"EvDisabledUninstall",event:{type:"app_uninstalled"}}),f.env))?.status).toBe(200);
    f.env.SLACK_INSTALLATIONS_ENABLED="true";
    expect(await activeSlackInstallationForTeam(f.env,"A123","T123")).toBeNull();await expect(readSlackInstallationCredential(f.env,snapshot)).rejects.toThrow();
    expect(f.sqlite.prepare("SELECT state,generation FROM slack_installations").get()).toMatchObject({state:"revoked",generation:snapshot.generation+1});
  });
  it("applies the migration twice on a fresh database",()=>{
    const sqlite=new DatabaseSync(":memory:"),sql=readFileSync(new URL("../migrations/0018_slack_installations.sql",import.meta.url),"utf8");sqlite.exec(sql);sqlite.exec(sql);
    expect(sqlite.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name LIKE 'slack_installations_owner_%'").get()).toMatchObject({n:2});sqlite.close();
  });
  it("checks bot metadata on the fixed endpoint without redirects or raw error leakage",async()=>{
    const transport=vi.fn(async(_url:RequestInfo|URL,_init?:RequestInit)=>Response.json({ok:true,team_id:"T123",user_id:"UB123",bot_id:"B123"}));vi.stubGlobal("fetch",transport);
    await expect(verifySlackInstallationBot(TOKEN)).resolves.toEqual({teamId:"T123",userId:"UB123",botId:"B123"});
    expect(transport).toHaveBeenCalledExactlyOnceWith("https://slack.com/api/auth.test",expect.objectContaining({method:"POST",redirect:"manual"}));
    expect(new Headers(transport.mock.calls[0]?.[1]?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
  });
  it.each([{ok:true,team_id:"T123",user_id:"UB123",bot_id:"B123",enterprise_id:"E123"},{ok:false,error:"sensitive-raw-provider-detail"}])("rejects unsupported or failed bot identity metadata",async(value)=>{
    vi.stubGlobal("fetch",vi.fn(async()=>Response.json(value)));
    await expect(verifySlackInstallationBot(TOKEN)).rejects.toMatchObject({code:"slack_installation_identity_unavailable"});
  });
});
