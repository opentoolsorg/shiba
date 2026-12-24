import { APICallError, StreamProviderError } from "ai";
import { describe, expect, it } from "vitest";
import { CompanyChatModelError } from "../src/company-chat-model.js";
import { classifyEmployeeRuntimeError, employeeRuntimeErrorLog, employeeRuntimeErrorSentence } from "../src/employee-runtime-errors.js";

function apiError(statusCode: number | undefined, message: string, data?: unknown) {
  return new APICallError({ message, url: "https://provider.test", requestBodyValues: {}, statusCode, responseBody: message, data });
}

describe("employee runtime error classes", () => {
  it.each([
    ["a status", apiError(401, "Unauthorized"), "bad_key"],
    ["a payment status", apiError(402, "Payment required"), "no_credit"],
    ["a provider type over its status", apiError(429, "Quota", { error: { code: "insufficient_quota" } }), "no_credit"],
    ["the code of an empty OpenAI account", apiError(429, "No balance", { error: { code: "credit_balance_exhausted" } }), "no_credit"],
    ["a provider status name", apiError(403, "Denied", { error: { status: "PERMISSION_DENIED" } }), "bad_key"],
    ["a 429 that names an empty account", apiError(429, "Your prepayment credits are depleted."), "no_credit"],
    ["a plain 429", apiError(429, "You exceeded your current quota, please check your plan and billing details."), "busy"],
    ["an error after the stream started", new StreamProviderError({ message: "Overloaded", type: "overloaded_error" }), "busy"],
    ["text when no field helps", apiError(400, "prompt is too long: 210000 tokens > 200000 maximum"), "too_long"],
    ["key text behind a 400", apiError(400, "API key not valid. Please pass a valid API key."), "bad_key"],
    ["a wrapped cause", new Error("Failed after 1 attempt", { cause: apiError(503, "Unavailable") }), "busy"],
    ["a plain string", "Rate limit reached", "busy"],
    ["a spend limit that Anthropic reports as a bad request", apiError(400, "You have reached your specified API usage limits. You will regain access on 2027-01-01.", { error: { type: "invalid_request_error" } }), "no_credit"],
    ["a spent OpenRouter key", apiError(403, "Key limit exceeded (total limit).", { error: { code: 403 } }), "no_credit"],
    ["a spent OpenRouter budget", apiError(403, "Budget limit exceeded (weekly limit).", { error: { code: 403 } }), "no_credit"],
    ["the xAI length text", apiError(400, "This model's maximum prompt length is 131072 but the request contains 140000 tokens."), "too_long"],
    ["a company key that is gone", new CompanyChatModelError(), "no_key"],
    ["an unknown refusal", apiError(403, "Country not supported"), "failed"],
    ["nothing", undefined, "failed"],
  ])("reads %s", (_name, error, code) => {
    expect(classifyEmployeeRuntimeError(error)).toBe(code);
  });

  it("names the company only in a team, and logs no provider text", () => {
    expect(employeeRuntimeErrorSentence("bad_key", "team:ws_1")).toContain("company");
    expect(employeeRuntimeErrorSentence("bad_key", "self-hosted")).not.toContain("company");
    expect(employeeRuntimeErrorLog(apiError(401, "Incorrect API key provided: abc***xyz"))).toEqual({ code: "bad_key", name: "AI_APICallError", status: 401 });
  });
});
