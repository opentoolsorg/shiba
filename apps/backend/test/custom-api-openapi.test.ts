import { describe, expect, it } from "vitest";
import { importOpenApiDocument, operationKey } from "../src/custom-api-openapi.js";
import { normalizeOperationInput } from "../src/custom-api-schema.js";
import { InputError } from "../src/security.js";

const document = {
  openapi: "3.0.3",
  info: { title: "Orders service" },
  servers: [{ url: "https://{region}.orders.example.com/v1/", variables: { region: { default: "eu" } } }],
  components: {
    parameters: { OrderId: { name: "orderId", in: "path", required: true, schema: { type: "string" } } },
    schemas: {
      Order: { type: "object", required: ["sku"], properties: { sku: { type: "string" }, quantity: { type: "integer" }, note: { $ref: "#/components/schemas/Note" } } },
      Note: { type: "string", description: "Free text" },
    },
  },
  paths: {
    "/orders": {
      get: { operationId: "listOrders", summary: "List orders", parameters: [{ name: "status", in: "query", schema: { type: "string", enum: ["open", "closed"] } }] },
      post: { operationId: "createOrder", requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/Order" } } } } },
    },
    "/orders/{orderId}": {
      parameters: [{ $ref: "#/components/parameters/OrderId" }],
      get: { summary: "Get one order" },
      delete: { operationId: "cancelOrder", parameters: [{ name: "X-Tenant", in: "header", required: true, schema: { type: "string" } }] },
      put: { operationId: "replaceOrder", requestBody: { required: true, content: { "application/xml": { schema: { type: "string" } } } } },
    },
  },
};

describe("custom API OpenAPI import", () => {
  it("turns JSON operations into tool proposals with resolved refs and a server URL", () => {
    const result = importOpenApiDocument(JSON.stringify(document));
    expect(result.baseUrl).toBe("https://eu.orders.example.com/v1");
    expect(result.title).toBe("Orders service");
    expect(result.operations.map((operation) => [operation.key, operation.method, operation.pathTemplate])).toEqual([
      ["list_orders", "GET", "/orders"],
      ["create_order", "POST", "/orders"],
      ["get_orders_by_order_id", "GET", "/orders/{orderId}"],
    ]);
    expect(result.operations[0]!.paramsSchema).toEqual({
      type: "object", additionalProperties: false,
      properties: { status: { type: "string", enum: ["open", "closed"] } },
    });
    expect(result.operations[1]!.paramsSchema).toMatchObject({
      required: ["body"],
      properties: { body: { type: "object", required: ["sku"], properties: { note: { type: "string", description: "Free text" } } } },
    });
    expect(result.operations[2]!.paramsSchema).toMatchObject({ required: ["orderId"], properties: { orderId: { type: "string" } } });
  });

  it("skips operations it cannot call and says why", () => {
    const { skipped } = importOpenApiDocument(document);
    expect(skipped).toEqual([
      { method: "PUT", path: "/orders/{orderId}", reason: "needs a non-JSON request body" },
      { method: "DELETE", path: "/orders/{orderId}", reason: "needs a required header parameter (X-Tenant)" },
    ]);
  });

  it("rejects documents that are not OpenAPI 3 JSON", () => {
    expect(() => importOpenApiDocument("not json")).toThrow(InputError);
    expect(() => importOpenApiDocument({ swagger: "2.0", paths: {} })).toThrow("Only OpenAPI 3");
  });

  it("stops at a reference cycle instead of looping", () => {
    const cyclic = {
      openapi: "3.1.0", paths: { "/nodes": { post: { operationId: "addNode",
        requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/Node" } } } } } } },
      components: { schemas: { Node: { type: "object", properties: { child: { $ref: "#/components/schemas/Node" } } } } },
    };
    const [operation] = importOpenApiDocument(cyclic).operations;
    expect(operation?.key).toBe("add_node");
  });

  it("derives snake-case keys", () => {
    expect(operationKey("getUserByID", "GET", "/users/{id}")).toBe("get_user_by_id");
    expect(operationKey(undefined, "DELETE", "/users/{id}")).toBe("delete_users_by_id");
    expect(operationKey("2fa.verify", "POST", "/x")).toBe("op_2fa_verify");
  });
});

describe("custom API operation input", () => {
  it("adds path placeholders as required strings and refuses a body on GET", () => {
    expect(normalizeOperationInput({ key: "get_item", method: "GET", pathTemplate: "/items/{id}", description: "", paramsSchema: {} }).paramsSchema)
      .toEqual({ type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false });
    expect(() => normalizeOperationInput({ key: "get_item", method: "GET", pathTemplate: "/items", description: "",
      paramsSchema: { type: "object", properties: { body: { type: "object" } } } })).toThrow(InputError);
    expect(() => normalizeOperationInput({ key: "bad", method: "GET", pathTemplate: "/items/../admin", description: "", paramsSchema: {} })).toThrow(InputError);
  });
});
