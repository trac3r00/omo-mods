import assert from "node:assert/strict";

// Extract only pure role/configuration functions, not the side-effectful plugin
// registration bundle. Names are discovered from properties shared by both builds.
export function pluginFixture(source, SettingsManager) {
  function balanced(open, left = "{", right = "}") {
    let depth = 1;
    for (let i = open + 1; i < source.length; i++) {
      if (["'", '"', "`"].includes(source[i])) {
        const quote = source[i++];
        for (; i < source.length && source[i] !== quote; i++) if (source[i] === "\\") i++;
      } else if (source[i] === left) depth++;
      else if (source[i] === right && --depth === 0) return i + 1;
    }
    throw new Error("Unterminated extracted plugin block");
  }
  function blockAt(start) {
    assert.ok(start >= 0, "plugin function anchor");
    const header = /\)\s*\{/.exec(source.slice(start));
    assert.ok(header);
    const open = start + header.index + header[0].length - 1;
    return source.slice(start, balanced(open));
  }
  const declarations = [...source.matchAll(/function ([A-Za-z_$][\w$]*)\(/g)]
    .map(match => ({ name: match[1], start: match.index }));
  function named(name) {
    const matches = declarations.filter(entry => entry.name === name);
    assert.equal(matches.length, 1, `one declaration for ${name}`);
    return blockAt(matches[0].start);
  }
  function containing(anchor, predicate) {
    const matches = [];
    for (const occurrence of source.matchAll(new RegExp(anchor, "g"))) {
      for (const entry of declarations.filter(entry => entry.start < occurrence.index).reverse()) {
        const body = blockAt(entry.start);
        if (entry.start + body.length <= occurrence.index) continue;
        if (predicate(body)) matches.push(entry.name);
        break;
      }
    }
    const unique = [...new Set(matches)];
    assert.equal(unique.length, 1, `one function containing ${anchor}`);
    return unique[0];
  }
  function invoke(name, args) {
    const functions = new Map([[name, named(name)]]);
    const values = new Map();
    function evaluate(expression) {
      for (let attempt = 0; attempt < 40; attempt++) {
      try {
        return new Function(...values.keys(), `${[...functions.values()].join("\n")}\nreturn (${expression});`)(...values.values());
      } catch (error) {
        if (!(error instanceof ReferenceError)) throw error;
        const missing = /^([\w$]+) is not defined$/.exec(error.message)?.[1];
        assert.ok(missing, error.message);
        if (declarations.some(entry => entry.name === missing)) {
          assert.ok(!functions.has(missing), `unresolved function ${missing}`);
          functions.set(missing, named(missing));
          continue;
        }
        // 5.1.51's default chains reference shared model constants and pure
        // release filters. Resolve those real dependencies, never empty stand-ins.
        const identifier = missing.replaceAll("$", "\\$");
        const init = new RegExp(`(?<![\\w$])${identifier}=(new Set\\(\\[|\\{|\\[|/|![01]\\b)`).exec(source);
        assert.ok(init, `literal initializer for ${missing}`);
        if (/^![01]$/.test(init[1])) {
          values.set(missing, init[1] === "!0");
          continue;
        }
        const open = init.index + init[0].length - 1;
        if (source[open] === "/") {
          let end = open + 1;
          let inClass = false;
          while (end < source.length) {
            if (source[end] === "\\") {
              end += 2;
              continue;
            }
            if (source[end] === "[") inClass = true;
            else if (source[end] === "]") inClass = false;
            else if (source[end] === "/" && !inClass) break;
            end++;
          }
          assert.ok(end < source.length, `unterminated regex initializer for ${missing}`);
          end++;
          while (source[end] && /[a-z]/i.test(source[end])) end++;
          values.set(missing, new Function(`return (${source.slice(open, end)});`)());
          continue;
        }
        const isSet = init[1].startsWith("new Set");
        const isArray = source[open] === "[";
        const end = balanced(open, isArray ? "[" : "{", isArray ? "]" : "}");
        const literal = evaluate(source.slice(open, end));
        values.set(missing, isSet ? new Set(literal) : literal);
      }
      }
      throw new Error("Plugin pure-function dependency graph did not settle");
    }
    // Invoke inside evaluate so dependencies first read by the function body
    // use the same bounded resolver as dependencies inside literal initializers.
    values.set("__fixtureArgs", args);
    return evaluate(`${name}(...__fixtureArgs)`);
  }
  const resolver = containing("\\.modelOverride", body =>
    body.includes("availableAgents") && body.includes("getAvailable"));
  const builderStart = source.search(/function\([^)]*\)\s*\{\s*let\s*\{\s*SettingsManager:/);
  const builder = blockAt(builderStart);
  const loader = /\{SettingsManager:[\w$]+\}=([\w$]+)\(\)/.exec(builder)?.[1];
  const serializer = /\.map\(([\w$]+)\)/.exec(builder)?.[1];
  assert.ok(loader && serializer, "settings builder dependencies");
  // omo-ai 5.1.11 layers the child over persisted global/project settings: it opens a
  // SettingsManager over an in-memory storage class after a retry-key filter. The fixture
  // stands in empty persisted settings so only the role/parent inputs shape the result.
  const persisted = /\.create\(/.test(builder);
  const storage = persisted ? /new ([\w$]+)\(/.exec(builder)?.[1] : undefined;
  const filter = persisted ? /=([\w$]+)\([\w$]+\.getGlobalSettings\(\)/.exec(builder)?.[1] : undefined;
  assert.ok(!persisted || (storage && filter), "persisted settings builder dependencies");
  const extraNames = persisted ? [storage, filter] : [];
  const extraValues = persisted ? [
    new Function(`return (${source.slice(source.indexOf(`class ${storage}{`), balanced(source.indexOf(`class ${storage}{`) + `class ${storage}`.length))});`)(),
    (...args) => invoke(filter, args),
  ] : [];
  const settingsModule = () => ({
    SettingsManager: persisted ? {
      create: () => SettingsManager.inMemory({}),
      fromStorage: storageImpl => SettingsManager.fromStorage(storageImpl),
    } : SettingsManager,
    getAgentDir: () => undefined,
  });
  const rawMakeSettings = new Function(loader, serializer, ...extraNames, `return (${builder});`)(
    settingsModule, entry => invoke(serializer, [entry]), ...extraValues);
  const makeSettings = persisted ? (...args) => rawMakeSettings({}, ...args) : rawMakeSettings;
  const invocationStart = builderStart + builder.length;
  const invocation = source.slice(invocationStart, balanced(invocationStart, "(", ")"));
  const specName = /([\w$]+)\.selectedModel,/.exec(invocation)?.[1];
  assert.ok(specName, "settings builder invocation");
  const buildChildSettings = new Function(specName, loader, serializer, ...extraNames, `return (${builder})${invocation};`);
  function handoff() {
    const anchor = source.indexOf('"fallback_handoff"');
    const start = source.lastIndexOf("async#", anchor);
    const original = blockAt(start);
    assert.ok(original.includes("workpools.ownsTask"), "role handoff method");
    const argument = /^async#\w+\((\w+)\)/.exec(original)?.[1];
    assert.ok(argument);
    // omo-ai 5.1.28 no longer spreads a settings helper into the replacement spec.
    const dependency = /fallbackModels:\w+,\.\.\.(\w+)\(/.exec(original)?.[1];
    const method = original.replace(/^async#\w+\(/, "async handoff(").replaceAll("this.#", "this._");
    const methodName = /^async#(\w+)/.exec(original)?.[1];
    assert.ok(methodName);
    const helpers = declarations.filter(({ name }) => name !== methodName && name !== dependency && new RegExp(`(?<![\\w$])${name.replaceAll("$", "\\$")}\\(`).test(original));
    const injected = dependency === undefined ? [] : [{ name: dependency, value: entry => invoke(dependency, [entry]) }];
    const instance = new Function(...injected.map(({ name }) => name), ...helpers.map(({ name }) => name), `return ({${method}});`)(
      ...injected.map(({ value }) => value),
      ...helpers.map(({ name }) => (...args) => invoke(name, args)),
    );
    const member = pattern => {
      const match = new RegExp(pattern.replaceAll("$ARG", argument)).exec(original);
      assert.ok(match, pattern);
      return `_${match[1]}`;
    };
    return {
      instance,
      record: member("let \\w+=this\\.#(\\w+)\\($ARG\\.taskId\\)"),
      residents: member("=this\\.#(\\w+)\\.get\\($ARG\\.taskId\\)"),
      release: member("this\\.#(\\w+)\\($ARG\\.taskId,$ARG\\.model,$ARG\\.epoch\\)"),
      deps: member("this\\.#(\\w+)\\.destruction"),
      limiter: member("this\\.#(\\w+)\\.tryAcquire"),
      start: member("this\\.#(\\w+)\\(\\{record:"),
    };
  }
  return {
    resolveRole: (...args) => invoke(resolver, args),
    makeSettings,
    buildChildSettings: spec => buildChildSettings(spec, settingsModule, entry => invoke(serializer, [entry]), ...extraValues),
    handoff,
  };
}
