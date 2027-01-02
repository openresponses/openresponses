import { describe, expect, it } from "bun:test";
import { compactResourceSchema } from "../generated/kubb/zod/compactResourceSchema";
import { responseResourceSchema } from "../generated/kubb/zod/responseResourceSchema";
import { webSocketErrorEventSchema } from "../generated/kubb/zod/webSocketErrorEventSchema";
import { webSocketResponseCreateEventSchema } from "../generated/kubb/zod/webSocketResponseCreateEventSchema";
import { testTemplates } from "./compliance-tests";
import { parseStreamingEventData, streamingEventSchema } from "./sse-parser";

const websocketTemplateIds = [
  "websocket-response",
  "websocket-sequential-responses",
  "websocket-continuation",
  "websocket-reconnect-store-false-recovery",
  "websocket-previous-response-not-found",
  "websocket-failed-continuation-evicts-cache",
  "websocket-compact-new-chain",
];

describe("WebSocket compliance coverage", () => {
  it("rejects HTTP-only response create fields in WebSocket request events", () => {
    const baseRequest = {
      type: "response.create",
      model: "test-model",
      store: false,
      input: "hello",
    };

    expect(
      webSocketResponseCreateEventSchema.safeParse(baseRequest).success,
    ).toBe(true);
    expect(
      webSocketResponseCreateEventSchema.safeParse({
        ...baseRequest,
        stream: true,
      }).success,
    ).toBe(false);
    expect(
      webSocketResponseCreateEventSchema.safeParse({
        ...baseRequest,
        stream_options: { include_usage: true },
      }).success,
    ).toBe(false);
    expect(
      webSocketResponseCreateEventSchema.safeParse({
        ...baseRequest,
        background: true,
      }).success,
    ).toBe(false);
  });

  it("keeps a compliance template for each testable WebSocket requirement", () => {
    const actualIds = testTemplates.map((template) => template.id);

    for (const id of websocketTemplateIds) {
      expect(actualIds).toContain(id);
    }
  });

  it("keeps WebSocket template seed requests valid for the WebSocket schema", () => {
    const websocketTemplates = testTemplates.filter(
      (template) => template.transport === "websocket",
    );
    const config = {
      baseUrl: "https://example.com/v1",
      apiKey: "test-key",
      model: "test-model",
      runtime: "server" as const,
      authHeaderName: "Authorization",
      useBearerPrefix: true,
    };

    for (const template of websocketTemplates) {
      const result = webSocketResponseCreateEventSchema.safeParse(
        template.getRequest(config),
      );
      expect(result.success).toBe(true);
    }
  });

  it("accepts continuation request shapes used by WebSocket cache tests", () => {
    const continuationRequest = {
      type: "response.create",
      model: "test-model",
      store: false,
      previous_response_id: "resp_123",
      input: [
        {
          type: "function_call_output",
          call_id: "call_123",
          output: "tool result",
        },
      ],
    };

    expect(
      webSocketResponseCreateEventSchema.safeParse(continuationRequest).success,
    ).toBe(true);
  });

  it("accepts documented WebSocket error envelopes", () => {
    const previousResponseNotFound = {
      type: "error",
      status: 400,
      error: {
        code: "previous_response_not_found",
        message: "Previous response with id 'resp_abc' not found.",
        param: "previous_response_id",
      },
    };
    const connectionLimitReached = {
      type: "error",
      error: {
        type: "invalid_request_error",
        code: "websocket_connection_limit_reached",
        message:
          "Responses websocket connection limit reached (60 minutes). Create a new websocket connection to continue.",
      },
      status: 400,
    };

    expect(
      webSocketErrorEventSchema.safeParse(previousResponseNotFound).success,
    ).toBe(true);
    expect(
      webSocketErrorEventSchema.safeParse(connectionLimitReached).success,
    ).toBe(true);
    expect(
      parseStreamingEventData(previousResponseNotFound, undefined, {
        transport: "websocket",
      }).validationResult.success,
    ).toBe(true);
    expect(
      parseStreamingEventData(connectionLimitReached, undefined, {
        transport: "websocket",
      }).validationResult.success,
    ).toBe(true);
  });
});

describe("Required discriminator validation", () => {
  const validResponse = {
    id: "resp_1",
    object: "response",
    created_at: 1,
    completed_at: null,
    status: "completed",
    incomplete_details: null,
    model: "test-model",
    previous_response_id: null,
    instructions: null,
    output: [],
    error: null,
    tools: [],
    tool_choice: "auto",
    truncation: "disabled",
    parallel_tool_calls: true,
    text: { format: { type: "text" } },
    top_p: 1,
    presence_penalty: 0,
    frequency_penalty: 0,
    top_logprobs: 0,
    temperature: 1,
    reasoning: null,
    usage: null,
    max_output_tokens: null,
    max_tool_calls: null,
    store: false,
    background: false,
    service_tier: "default",
    metadata: {},
    safety_identifier: null,
    prompt_cache_key: null,
  };

  it("rejects response payloads missing required object or nested type discriminators", () => {
    expect(responseResourceSchema.safeParse(validResponse).success).toBe(true);

    const { object: _omittedObject, ...responseWithoutObject } = validResponse;
    expect(
      responseResourceSchema.safeParse(responseWithoutObject).success,
    ).toBe(false);

    const responseWithUntypedMessage = {
      ...validResponse,
      output: [
        {
          id: "msg_1",
          status: "completed",
          role: "assistant",
          content: [{ type: "output_text", text: "hi", annotations: [] }],
        },
      ],
    };
    expect(
      responseResourceSchema.safeParse(responseWithUntypedMessage).success,
    ).toBe(false);

    const responseWithUntypedContent = {
      ...validResponse,
      output: [
        {
          type: "message",
          id: "msg_1",
          status: "completed",
          role: "assistant",
          content: [{ text: "hi", annotations: [] }],
        },
      ],
    };
    expect(
      responseResourceSchema.safeParse(responseWithUntypedContent).success,
    ).toBe(false);
  });

  it("rejects compact resources missing the required object discriminator", () => {
    const validCompact = {
      id: "cmp_1",
      object: "response.compaction",
      created_at: 1,
      output: [],
      usage: {
        input_tokens: 1,
        output_tokens: 1,
        total_tokens: 2,
        input_tokens_details: { cached_tokens: 0 },
        output_tokens_details: { reasoning_tokens: 0 },
      },
    };
    expect(compactResourceSchema.safeParse(validCompact).success).toBe(true);

    const { object: _omittedObject, ...compactWithoutObject } = validCompact;
    expect(compactResourceSchema.safeParse(compactWithoutObject).success).toBe(
      false,
    );
  });

  it("rejects streaming and WebSocket events missing required type discriminators", () => {
    expect(
      streamingEventSchema.safeParse({
        sequence_number: 1,
        response: validResponse,
      }).success,
    ).toBe(false);

    expect(
      webSocketResponseCreateEventSchema.safeParse({
        model: "test-model",
        input: "hello",
      }).success,
    ).toBe(false);

    expect(
      webSocketErrorEventSchema.safeParse({
        status: 400,
        error: {
          code: "invalid_request_error",
          message: "Bad request",
        },
      }).success,
    ).toBe(false);
  });
});
