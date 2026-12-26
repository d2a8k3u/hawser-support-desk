import assert from "node:assert/strict";
import { it } from "node:test";

import { UnknownProvider, chooseModel } from "../src/model-choice.ts";

it("an unknown provider is rejected by name", () => {
  assert.throws(() => chooseModel({ SUPPORT_DESK_PROVIDER: "openai" }), (error: unknown) => {
    return error instanceof UnknownProvider && error.message.includes("openai");
  });
});

it("ollama describes its model under the full model name", () => {
  const choice = chooseModel({ SUPPORT_DESK_PROVIDER: "ollama" });

  assert.deepEqual(Object.keys(choice.models), [choice.model]);
});
