/** Verify language negotiation and the labels shared by React and editor commands. */
import { strict as assert } from "node:assert";
import test from "node:test";
import { ApiError, errorText } from "./api.ts";
import { i18n, languageChoice, resolveLanguage, translate } from "./i18n.ts";

test("A saved language overrides browser order until the user chooses System", () => {
  assert.equal(resolveLanguage(languageChoice("en"), ["zh-CN"]), "en");
  assert.equal(resolveLanguage(languageChoice("zh-CN"), ["en-US"]), "zh-CN");
  assert.equal(
    resolveLanguage(languageChoice(null), ["de", "zh-Hans", "en"]),
    "zh-CN",
  );
  assert.equal(resolveLanguage(languageChoice("fr"), ["en-GB", "zh"]), "en");
  assert.equal(resolveLanguage("system", ["fr-CA"]), "en");
});

test("Switching languages updates non-React messages and preserves literal user text", async () => {
  const title = "Notes {{project}} $t(Cancel) <example> & 学习";
  const error = new ApiError("empty_text", 400);
  await i18n.changeLanguage("zh-CN");
  try {
    assert.equal(
      translate("Actions for {{title}}", { title }),
      title + "的操作",
    );
    assert.equal(errorText(error), "请输入名称或问题。");
    assert.equal(
      errorText(new ApiError("model_request_failed", 422)),
      "模型请求未完成，请查看任务日志了解原因。",
    );
    assert.match(errorText(new ApiError("provider_network", 422)), /网络/);
    assert.equal(translate("Unknown {{title}}", { title }), "Unknown " + title);
  } finally {
    await i18n.changeLanguage("en");
  }
  assert.equal(
    translate("Actions for {{title}}", { title }),
    "Actions for " + title,
  );
  assert.equal(errorText(error), "Enter a name or question.");
});
