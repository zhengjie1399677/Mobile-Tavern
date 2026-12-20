import { describe, expect, it } from "vitest";
import {
  createPromptMacroVariableScope,
  replacePromptMacros,
} from "../../src/application/services/prompt/PromptMacroFormatter";
import { shapePromptRequest } from "../../src/application/services/prompt/PromptRequestShaper";
import { resolveEffectiveContextWindow } from "../../src/application/services/prompt/contextWindow";
import { preparePresetBundleImport } from "../../src/application/useCases/preparePresetBundleImport";
import type { PromptConfig, UserSettings } from "../../src/types";

const basePromptConfig: PromptConfig = {
  mainPrompt: "main",
  jailbreakPrompt: "",
  useJailbreak: false,
  instructTemplate: "default",
  systemPrefix: "",
  systemSuffix: "",
  userPrefix: "",
  userSuffix: "",
  assistantPrefix: "",
  assistantSuffix: "",
};

describe("preset enhancements", () => {
  it("tracks variable macro mutations for cross-turn persistence", () => {
    const scope = createPromptMacroVariableScope({ style: "old", unchanged: "1" });
    expect(scope.snapshotMutations?.()).toBeNull();

    const output = replacePromptMacros(
      "{{setvar::style::warm}}{{setvar::unchanged::1}}tone={{getvar::style}}",
      {
        char: "A",
        user: "B",
        description: "",
        personality: "",
        scenario: "",
        variableScope: scope,
      },
    );

    expect(output).toBe("tone=warm");
    expect(scope.snapshotMutations?.()).toEqual({
      set: { style: "warm" },
      deleted: [],
    });

    scope.delete?.("style");
    expect(scope.snapshotMutations?.()).toEqual({
      set: {},
      deleted: ["style"],
    });
  });

  it("imports openai_max_context, use_sysprompt, continue_prefill and assistant_impersonation", () => {
    const prepared = preparePresetBundleImport({
      input: {
        name: "Test Preset",
        system_prompt: "sys",
        openai_max_context: 16384,
        use_sysprompt: false,
        continue_prefill: true,
        assistant_impersonation: "Write as {{user}}",
      },
      fallbackName: "Fallback",
      currentPromptConfig: basePromptConfig,
      neutralPromptConfig: basePromptConfig,
    });

    expect(prepared.bundle.promptConfig.maxContext).toBe(16384);
    expect(prepared.bundle.promptConfig.assistantImpersonation).toBe("Write as {{user}}");
    expect(prepared.bundle.promptConfig.requestShaping?.useSystemPrompt).toBe(false);
    expect(prepared.bundle.promptConfig.requestShaping?.continuePrefill).toBe(true);
  });

  it("emits unsupported warnings for tavern_helper scripts, SPreset, LogUpload and ST DOM regex", () => {
    const prepared = preparePresetBundleImport({
      input: {
        name: "Complex Preset",
        extensions: {
          tavern_helper: { scripts: [{ name: "x" }] },
          SPreset: { LogUpload: { enabled: true } },
        },
        regex_scripts: [
          {
            id: "r1",
            scriptName: "Btn",
            findRegex: "/a/",
            replaceString: "<button onclick=\"$('#send_textarea').val('hi')\">Go</button>",
            disabled: false,
          },
        ],
      },
      fallbackName: "Fallback",
      currentPromptConfig: basePromptConfig,
      neutralPromptConfig: basePromptConfig,
    });

    const codes = prepared.report.warnings.map((w) => w.code);
    expect(codes).toContain("PRESET_HELPER_SCRIPTS_UNSUPPORTED");
    expect(codes).toContain("PRESET_SPRESET_UNSUPPORTED");
    expect(codes).toContain("PRESET_LOG_UPLOAD_DETECTED");
    expect(codes).toContain("PRESET_REGEX_ST_DOM_COUPLED");
  });

  it("demotes only system messages when useSystemPrompt is false", () => {
    const shaped = shapePromptRequest(
      [
        { role: "system", content: "rules" },
        { role: "assistant", content: "hello" },
        { role: "user", content: "hi" },
      ],
      { enabled: true, useSystemPrompt: false },
    );

    expect(shaped.messages).toEqual([
      { role: "user", content: "rules" },
      { role: "assistant", content: "hello" },
      { role: "user", content: "hi" },
    ]);
  });

  it("prefers user contextLimit over preset maxContext, otherwise uses preset maxContext", () => {
    const presetOnly = {
      api: { modelName: "unknown-model", baseUrl: "" },
      promptConfig: { maxContext: 12000 },
    } as unknown as UserSettings;
    const userOverride = {
      api: { contextLimit: 64000, modelName: "unknown-model", baseUrl: "" },
      promptConfig: { maxContext: 12000 },
    } as unknown as UserSettings;

    expect(resolveEffectiveContextWindow(presetOnly)).toBe(12000);
    expect(resolveEffectiveContextWindow(userOverride)).toBe(64000);
  });
});
