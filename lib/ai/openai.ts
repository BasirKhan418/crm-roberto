import { promises as fs } from "fs";
import path from "path";

import { assertTrialAiCall, recordAiCall } from "@/db/repository/trial";

/**
 * Single entry point for structured (JSON Schema) OpenAI calls. Same provider and request
 * shape as workers/expense-draft-ocr-worker.ts (chat completions + response_format json_schema).
 * When AI_MOCK === "1" (tests), it returns tests/fixtures/ai/<schemaName>.json instead.
 */
export type CallOpenAIJsonParams = {
  system: string;
  user: string;
  schemaName: string;
  jsonSchema: Record<string, unknown>;
  model?: string;
  /** The company the call is made for: checked against the trial AI quota and counted in the consumption. */
  companyId?: string | null;
};

const DEFAULT_MODEL = "gpt-4.1-mini";
const SAFE_SCHEMA_NAME = /^[a-zA-Z0-9_-]{1,64}$/;

async function readMockFixture<T>(schemaName: string): Promise<T> {
  if (!SAFE_SCHEMA_NAME.test(schemaName)) {
    throw new Error(`Invalid AI schema name: ${schemaName}`);
  }
  const fixturePath = path.join(process.cwd(), "tests", "fixtures", "ai", `${schemaName}.json`);
  const raw = await fs.readFile(fixturePath, "utf8");
  return JSON.parse(raw) as T;
}

export async function callOpenAIJson<T = unknown>(params: CallOpenAIJsonParams): Promise<T> {
  await assertTrialAiCall(params.companyId);
  const answer = await callOpenAIJsonUncounted<T>(params);
  await recordAiCall(params.companyId);
  return answer;
}

async function callOpenAIJsonUncounted<T>(params: CallOpenAIJsonParams): Promise<T> {
  if (process.env.AI_MOCK === "1") {
    return readMockFixture<T>(params.schemaName);
  }

  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY is not configured");
  }

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: params.model || DEFAULT_MODEL,
      temperature: 0,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: params.schemaName,
          strict: true,
          schema: params.jsonSchema,
        },
      },
      messages: [
        { role: "system", content: [{ type: "text", text: params.system }] },
        { role: "user", content: [{ type: "text", text: params.user }] },
      ],
    }),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => "");
    throw new Error(`OpenAI request failed with status ${response.status}: ${errorText.slice(0, 500)}`);
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | null; refusal?: string | null } }>;
  };
  const message = payload.choices?.[0]?.message;
  if (message?.refusal) {
    throw new Error(`OpenAI refused the request: ${message.refusal}`);
  }
  if (!message?.content) {
    throw new Error("OpenAI response did not contain content");
  }
  return JSON.parse(message.content) as T;
}
