// OmO Pro Review - exact-source compatibility adapter for the pinned Pro transport 0.21.1.
import { registerHooks } from "node:module";

export const TRANSPORT_CONSTANTS_SUFFIX = "/@steipete/oracle/dist/src/browser/constants.js";
export const PINNED_MODEL_BUTTON_SELECTOR =
  '[data-testid="model-switcher-dropdown-button"], button.__composer-pill[aria-haspopup="menu"]';
export const WIDENED_MODEL_BUTTON_SELECTOR =
  PINNED_MODEL_BUTTON_SELECTOR + ', button[aria-label="Select ChatGPT model"][aria-haspopup="menu"]';
export const TRANSPORT_TURNS_SUFFIX = "/@steipete/oracle/dist/src/browser/conversationTurns.js";
const PINNED_TURN_SELECTOR = 'const containers = Array.from(root.querySelectorAll(${containerSelector}));';
const ADAPTED_TURN_SELECTOR = `const containers = Array.from(root.querySelectorAll(\${containerSelector}));
    // ChatGPT's current turns are div[data-turn-key]; older transport readers
    // expect the role and message identity on the turn itself. Adapt only
    // observed user/assistant turns, without changing the site's application code.
    const units = Array.from(root.querySelectorAll('[data-content-search-unit-key]'))
      .filter((node) => /(?:^|[:_-])(user|assistant)$/.test(node.getAttribute('data-content-search-unit-key') || ''));
    const turns = units.length > 0 ? units : containers.length > 0
      ? containers : Array.from(root.querySelectorAll('div[data-turn-key]'));
    for (const turn of turns) {
      if (turn.hasAttribute('data-message-author-role')) continue;
      const unit = Array.from(turn.querySelectorAll('[data-content-search-unit-key]'))
        .find((node) => /(?:^|[:_-])(user|assistant)$/.test(node.getAttribute('data-content-search-unit-key') || ''));
      const key = turn.getAttribute('data-content-search-unit-key') || unit?.getAttribute('data-content-search-unit-key') || '';
      const role = /(?:^|[:_-])(user|assistant)$/.exec(key)?.[1];
      if (!role) continue;
      turn.setAttribute('data-message-author-role', role);
      turn.setAttribute('data-message-id', turn.getAttribute('data-content-search-unit-key') || turn.getAttribute('data-turn-key') || key);
    }`;

export function adaptConversationTurns(source) {
  if (!source.includes(PINNED_TURN_SELECTOR) || source.includes("div[data-turn-key]")) {
    throw new Error("pro-review transport shim: the pinned conversation-turn builder changed; refusing an unreviewed transport");
  }
  return source.replace(PINNED_TURN_SELECTOR, ADAPTED_TURN_SELECTOR)
    .replace("return containers.length > 0\n      ? containers\n      : Array.from(root.querySelectorAll(${fallbackSelector}));",
      "return turns.length > 0 ? turns : Array.from(root.querySelectorAll(${fallbackSelector}));");
}

export const TRANSPORT_FINGERPRINT_SUFFIX = "/@steipete/oracle/dist/src/browser/promptFingerprint.js";
export function adaptPromptFingerprint(source) {
  const pinned = "`Array.from(document.querySelectorAll('[data-message-author-role=\"user\"]'), user => user.getAttribute('data-message-id'))`";
  if (!source.includes(pinned)) {
    throw new Error("pro-review transport shim: the pinned prompt fingerprint reader changed; refusing an unreviewed transport");
  }
  return source.replace(pinned,
    "`(() => { ${buildConversationTurnListExpression()}; return Array.from(document.querySelectorAll('[data-message-author-role=\"user\"]')).map(user => user.getAttribute('data-message-id')); })()`");
}

export const TRANSPORT_COMPOSER_SUFFIX = "/@steipete/oracle/dist/src/browser/actions/promptComposer.js";
export const TRANSPORT_MODEL_SELECTION_SUFFIX = "/@steipete/oracle/dist/src/browser/actions/modelSelection.js";
export function buildProSelectionExpression() {
  return String.raw`(new Promise((resolve) => {
    let button;
    let opened = false;
    let finished = false;
    let label = '';
    let timer;
    const exact = (text) => /^(?:GPT[- ]?)?6\s*Pro$/i.test((text || '').trim());
    const finish = (selected, confirmed) => {
      if (finished) return;
      finished = true;
      observer.disconnect(); clearTimeout(timer);
      if (opened && button?.getAttribute('aria-expanded') === 'true') button.click();
      resolve({ label: selected, confirmed });
    };
    const check = () => {
      button = document.querySelector('button[aria-label="Select ChatGPT model"][aria-haspopup="menu"]');
      if (!button) return;
      label = (button.textContent || '').trim();
      if (exact(label)) { finish(label, true); return; }
      const item = document.querySelector('[role="menu"] [role="menuitem"][aria-label="Select model"]');
      const selected = item && item.getClientRects().length ? (item.textContent || '').trim() : '';
      if (/\d.*(?:Pro|High|Medium|Low|Instant|Thinking)$/i.test(selected)) {
        finish(selected, exact(selected)); return;
      }
      if (!opened && !item) { opened = true; button.click(); }
    };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true });
    timer = setTimeout(() => finish(label, false), 8000);
    check();
  }))`;
}
export function recordCurrentModelLabel(source) {
  const pinned = "const currentLabel = getResolvedLabel('') || null;\n      return {\n        status: 'already-selected',\n        label: currentLabel,\n      };";
  if (!source.includes(pinned)) throw new Error("pro-review transport shim: pinned model evidence reader changed");
  return 'import { buildProSelectionExpression } from ' + JSON.stringify(import.meta.url) + ';\n' +
    source.replace(pinned, "return ${buildProSelectionExpression()}.then((selection) => ({ status: 'already-selected', label: selection.label }));");
}
export function requireProBeforeSubmission(source) {
  const pinned = "    await waitForDomReady(runtime, logger, deps.inputTimeoutMs ?? undefined);";
  if (!source.includes(pinned)) throw new Error("pro-review transport shim: pinned submission point changed");
  return source.replace(pinned, pinned + '\n    const proSelection = await runtime.evaluate({ expression: ' +
    JSON.stringify(buildProSelectionExpression()) + ', awaitPromise: true, returnByValue: true });\n' +
    '    if (!proSelection.result?.value?.confirmed) throw new Error("GPT-6 Pro selection not confirmed; nothing was sent. Evidence: " + JSON.stringify(proSelection.result?.value ?? null));\n' +
    '    logger("[browser] Pre-submit GPT-6 Pro selection: " + proSelection.result.value.label);');
}

export function widenModelButtonSelector(source) {
  const pinned = "export const MODEL_BUTTON_SELECTOR = '" + PINNED_MODEL_BUTTON_SELECTOR + "';";
  if (!source.includes(pinned)) {
    throw new Error("pro-review transport shim: the pinned transport's MODEL_BUTTON_SELECTOR is not the expected 0.21.1 text; refusing to patch a transport that moved");
  }
  return source.replace(pinned, "export const MODEL_BUTTON_SELECTOR = '" + WIDENED_MODEL_BUTTON_SELECTOR + "';")
    .replace("export const COPY_BUTTON_SELECTOR = 'button[data-testid=\"copy-turn-action-button\"]';",
      "export const COPY_BUTTON_SELECTOR = 'button[data-testid=\"copy-turn-action-button\"], button[aria-label=\"Copy\"]';");
}

export const TRANSPORT_BROWSER_TABS_SUFFIX = "/@steipete/oracle/dist/src/cli/browserTabs.js";
export function matchesRecordedPrompt(harvested, expected) {
  const normalize = (value) => typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return typeof expected === "string" && expected.length >= 20 &&
    harvested.assistantFollowsLatestUser === true &&
    [harvested.lastUserContentText, harvested.lastUserTextRaw, harvested.lastUserText]
      .some((text) => normalize(text) === normalize(expected));
}
export function adaptNullPromptRecovery(source) {
  const declaration = "const fingerprint = requireSessionPrompt ? meta.browser?.runtime?.submittedPromptHash : undefined;";
  const refusal = 'if (fingerprint === null) {';
  const capture = 'let harvested = await harvestChatGptTab(options);';
  if (!source.includes(declaration) || !source.includes(refusal) || !source.includes(capture)) {
    throw new Error("pro-review transport shim: pinned harvest binding changed");
  }
  return 'import { matchesRecordedPrompt } from ' + JSON.stringify(import.meta.url) + ';\n' + source
    .replace(declaration, declaration.replace('const fingerprint', 'let fingerprint') +
      '\n    const expectedPrompt = fingerprint === null && meta.browser?.runtime?.promptSubmitted === true ? meta.options?.prompt : undefined;')
    .replace(refusal, 'if (fingerprint === null && typeof expectedPrompt !== "string") {')
    .replace(capture, capture + '\n    if (fingerprint === null) {\n' +
      '      if (!matchesRecordedPrompt(harvested, expectedPrompt) || !harvested.lastUserMessageId) throw new Error("Saved prompt does not match the visible submitted user turn; refusing harvest.");\n' +
      '      const text = harvested.lastUserContentText ?? harvested.lastUserTextRaw ?? harvested.lastUserText;\n' +
      '      fingerprint = browserPromptFingerprint(text, harvested.lastUserMessageId);\n    }');
}

export const TRANSPORT_ASSISTANT_SUFFIX = "/@steipete/oracle/dist/src/browser/actions/assistantResponse.js";
export function adaptAssistantContentRoot(source) {
  const pinned = "      const preferred =\n        (messageRoot.matches?.('.markdown')";
  if (!source.includes(pinned)) throw new Error("pro-review transport shim: pinned assistant content root changed");
  return source.replace(pinned, "      const preferred =\n        (messageRoot.hasAttribute('data-content-search-unit-key') ? messageRoot : null) ||\n        (messageRoot.matches?.('.markdown')")
    .replaceAll("const buttons = node ? Array.from(node.querySelectorAll",
      "const buttons = node ? Array.from((node.closest('div[data-turn-key]') ?? node).querySelectorAll")
    .replaceAll("lastAssistantTurn.querySelector(", "(lastAssistantTurn.closest('div[data-turn-key]') ?? lastAssistantTurn).querySelector(");
}

let installed = false;
export function installTransportShim() {
  if (installed) return;
  installed = true;
  registerHooks({
    load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      const adapt = url.endsWith(TRANSPORT_CONSTANTS_SUFFIX) ? widenModelButtonSelector
        : url.endsWith(TRANSPORT_TURNS_SUFFIX) ? adaptConversationTurns
          : url.endsWith(TRANSPORT_FINGERPRINT_SUFFIX) ? adaptPromptFingerprint
            : url.endsWith(TRANSPORT_COMPOSER_SUFFIX) ? requireProBeforeSubmission
              : url.endsWith(TRANSPORT_MODEL_SELECTION_SUFFIX) ? recordCurrentModelLabel
                : url.endsWith(TRANSPORT_BROWSER_TABS_SUFFIX) ? adaptNullPromptRecovery
                  : url.endsWith(TRANSPORT_ASSISTANT_SUFFIX) ? adaptAssistantContentRoot
                    : undefined;
      if (!adapt) return result;
      if (result.source == null) throw new Error("pro-review transport shim: the transport's module was loaded without source (format " + result.format + "); refusing to run an unpatched transport");
      const text = typeof result.source === "string" ? result.source : Buffer.from(result.source).toString("utf8");
      return { ...result, source: adapt(text) };
    },
  });
}

installTransportShim();
