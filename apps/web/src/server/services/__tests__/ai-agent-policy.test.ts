import { describe, expect, it } from "vitest";
import {
  executeAgentSchema,
  leadAssistSchema,
  managerAssistantQuerySchema,
} from "@/server/validation/ai-agents";

describe("tenant AI agent runtime policy", () => {
  it("does not accept caller overrides for model access or selection", () => {
    const executeInput = executeAgentSchema.parse({
      leadId: "00000000-0000-0000-0000-000000000001",
      messageText: "Find a suitable property",
      allowOllama: true,
      modelName: "caller-selected-model",
    });
    const leadAssistInput = leadAssistSchema.parse({
      allowOllama: true,
      modelName: "caller-selected-model",
    });
    const managerInput = managerAssistantQuerySchema.parse({
      question: "Summarize the pipeline",
      allowOllama: true,
      modelName: "caller-selected-model",
    });

    expect(executeInput).not.toHaveProperty("allowOllama");
    expect(executeInput).not.toHaveProperty("modelName");
    expect(leadAssistInput).not.toHaveProperty("allowOllama");
    expect(leadAssistInput).not.toHaveProperty("modelName");
    expect(managerInput).not.toHaveProperty("allowOllama");
    expect(managerInput).not.toHaveProperty("modelName");
  });
});
