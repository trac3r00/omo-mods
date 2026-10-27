export const recipe = {
    "engineVersion": "2026.10.23-1",
    "aiVersion": "2026.10.23-1",
    "files": [
        {
            "path": "node_modules/@earendil-works/pi-ai/dist/models.js",
            "beforeSha256": "88f3e7072ab2a8403c07d573c706bf557ba67a372ecc59be256f4adfb34af4a0",
            "afterSha256": "1a42b763c6fd020089ad8d276edca270c00c8189f0b70c40ce8b0317c8a0cfe2",
            "edits": [
                {
                    "before": "import { appendLoginSlot, assertLoginKeyPresent, removeSlot, withoutBlankKey } from \"./auth/pool/slots.js\";",
                    "after": "import { appendLoginSlot, assertLoginKeyPresent, listSlots, removeSlot, withoutBlankKey } from \"./auth/pool/slots.js\";"
                },
                {
                    "before": "            markMutationStarted?.();\n            return appendLoginSlot(current, credential, (name, origin) => {",
                    "after": "            markMutationStarted?.();\n            if (providerId === \"anthropic\" && type === \"api_key\" && credential.type === \"api_key\" && credential.key !== undefined && current?.type === \"api_key\" && (current.key === credential.key || listSlots(current).some((slot) => slot.key === credential.key))) {\n                throw new ModelsError(\"auth\", \"Anthropic API key is already added.\");\n            }\n            return appendLoginSlot(current, credential, (name, origin) => {"
                },
                {
                    "before": "            signal.throwIfAborted();\n            throw new ModelsError(\"auth\", `Credential store modify failed for ${providerId}`, { cause: error });",
                    "after": "            signal.throwIfAborted();\n            if (error instanceof ModelsError) throw error;\n            throw new ModelsError(\"auth\", `Credential store modify failed for ${providerId}`, { cause: error });"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/account/index.js",
            "beforeSha256": "1fc6d84971c0f72a20c0010f292f2b7ba8b84178cea504a7dc157fa306d507b9",
            "afterSha256": "b9c73e0cab977aabcdb076ee5d6b37a1a836164c2d5e87293517ccd4e9134e90",
            "edits": [
                {
                    "before": "import { getCredentialAccounts, pinCredentialAccount, removeCredentialAccount, } from \"../../../credential-accounts.js\";",
                    "after": "import { getCredentialAccounts, pinCredentialAccount, removeCredentialAccount, renameCredentialAccount, } from \"../../../credential-accounts.js\";"
                },
                {
                    "before": "export default function accountExtension(pi) {",
                    "after": "async function manageAnthropicAccounts(ctx) {\n  const storage = ctx.modelRegistry.authStorage;\n  while (!0) {\n    const accounts = await getCredentialAccounts(storage, \"anthropic\");\n    if (accounts.length === 0) {\n      ctx.ui.notify(\"No Anthropic accounts found. Use /login to add an account.\", \"info\");\n      return;\n    }\n    const choices = accounts.map((account, index) => `${index + 1}. ${statusOf(account)}`), selected = await ctx.ui.select(\"Anthropic accounts\", [...choices, \"Back\"], { signal: ctx.signal });\n    if (selected === void 0 || selected === \"Back\")\n      return;\n    const index = choices.indexOf(selected);\n    if (index === -1)\n      return;\n    const account = accounts[index];\n    if (!account)\n      return;\n    const action = await ctx.ui.select(statusOf(account), [account.pinned ? \"Unpin\" : \"Pin\", \"Rename\", \"Remove\", \"Back\"], { signal: ctx.signal });\n    if (action === void 0 || action === \"Back\")\n      continue;\n    try {\n      if (action === \"Pin\" || action === \"Unpin\") {\n        await pinCredentialAccount(storage, \"anthropic\", action === \"Pin\" ? account.name : null);\n        ctx.ui.notify(`${action === \"Pin\" ? \"Pinned\" : \"Unpinned\"} Anthropic account.`, \"info\");\n      } else if (action === \"Rename\") {\n        const displayName = await ctx.ui.input(\"Display name\", account.displayName ?? account.name, {\n          signal: ctx.signal\n        });\n        if (displayName === void 0)\n          continue;\n        await renameCredentialAccount(storage, \"anthropic\", account.name, displayName.trim() || null);\n        ctx.ui.notify(\"Renamed Anthropic account.\", \"info\");\n      } else if (action === \"Remove\") {\n        if (!await ctx.ui.confirm(\"Remove Anthropic account\", `Remove ${account.displayName ?? account.name}? This cannot be undone.`, { signal: ctx.signal }))\n          continue;\n        await removeCredentialAccount(storage, \"anthropic\", account.name);\n        ctx.ui.notify(\"Removed Anthropic account.\", \"info\");\n      }\n    } catch (error) {\n      ctx.ui.notify(error instanceof Error ? error.message : String(error), \"error\");\n    }\n  }\n}\n\nexport default function accountExtension(pi) {"
                },
                {
                    "before": "        handler: async (rawArgs, ctx) => {",
                    "after": "        getArgumentCompletions: (prefix) => {\n          const match = /^(\\S+)\\s+(\\S*)$/.exec(prefix.trimStart());\n          if (!match)\n            return \"anthropic\".startsWith(prefix) ? [{ value: \"anthropic\", label: \"anthropic\" }] : null;\n          const [, provider, actionPrefix] = match, items = [\"list\", \"pin\", \"unpin\", \"reset\", \"remove\", \"rename\", \"clear-name\"].filter((action) => action.startsWith(actionPrefix ?? \"\")).map((action) => ({ value: `${provider} ${action}`, label: action }));\n          return items.length > 0 ? items : null;\n        },\n        handler: async (rawArgs, ctx) => {"
                },
                {
                    "before": "            if (await accountDisplayNameCommand(ctx, provider, rawArgs.trim().replace(/^\\S+\\s*/, \"\")))",
                    "after": "            if (provider === \"anthropic\" && args.length === 1 && ctx.hasUI && ctx.mode === \"tui\") {\n                await manageAnthropicAccounts(ctx);\n                return;\n            }\n            if (await accountDisplayNameCommand(ctx, provider, rawArgs.trim().replace(/^\\S+\\s*/, \"\")))"
                }
            ]
        },
        {
            "path": "dist/modes/interactive/interactive-mode.js",
            "beforeSha256": "08e5b6283d3be4f1ed612fed9ef57ba679c1808fc2717918ce2d7ae32c032ca7",
            "afterSha256": "a34ff19376031b99ca105ab0866bada9d0c52a050b45c054b971a4e7aa77825b",
            "edits": [
                {
                    "before": "import { AssistantEditError, assistantTextEquals } from \"../../core/edited-assistant-message.js\";",
                    "after": "import { AssistantEditError, assistantTextEquals } from \"../../core/edited-assistant-message.js\";\nimport { promptAccountDisplayName } from \"../../core/extensions/builtin/account-display-name.js\";"
                },
                {
                    "before": "            await this.loginProvider(dialog, providerId, \"api_key\");\n            restoreEditor();\n            await this.completeProviderAuthentication(providerId, providerName, \"api_key\", previousModel);",
                    "after": "            const receipt = await this.loginProvider(dialog, providerId, \"api_key\");\n            restoreEditor();\n            await this.completeProviderAuthentication(providerId, providerName, \"api_key\", previousModel);\n            if (providerId === \"anthropic\") {\n                await promptAccountDisplayName({\n                    ui: this.createExtensionUIContext(),\n                    modelRegistry: this.session.modelRegistry,\n                    signal: dialog.signal,\n                }, receipt);\n            }"
                },
                {
                    "before": "    async loginProvider(dialog, providerId, method) {",
                    "after": "    async loginProvider(dialog, providerId, method) {\n        let receipt;"
                },
                {
                    "before": "            notify: (event) => this.notifyAuthDialog(dialog, event),",
                    "after": "            notify: (event) => this.notifyAuthDialog(dialog, event),\n            onAccountCommitted: (committed) => {\n                receipt = committed;\n            },"
                },
                {
                    "before": "        if (replacement)\n            this.showWarning(describeCredentialReplacement(providerId, replacement));\n    }\n    async showLoginDialog(providerId, providerName) {",
                    "after": "        if (replacement)\n            this.showWarning(describeCredentialReplacement(providerId, replacement));\n        return receipt;\n    }\n    async showLoginDialog(providerId, providerName) {"
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/chunk-QG4SIVZW.js",
            "beforeSha256": "662206667c38016d9a80c2b0d97fc73aa35d22add05fb1d03b35e34dee9b2bc1",
            "afterSha256": "8ccdd1c00684b263cb958902efdad28b55f321c02f7b03acfc2910bca5186a93",
            "edits": [
                {
                    "before": "mutation=this.credentials.modify(providerId,async current=>(mutationStarted=!0,markMutationStarted?.(),appendLoginSlot(current,credential,(name,origin)=>{committedName=name,committedOrigin=origin})),{signal})",
                    "after": "mutation=this.credentials.modify(providerId,async current=>{mutationStarted=!0;markMutationStarted?.();if(providerId===\"anthropic\"&&type===\"api_key\"&&credential.type===\"api_key\"&&credential.key!==void 0&&current?.type===\"api_key\"&&(current.key===credential.key||listSlots(current).some(slot=>slot.key===credential.key)))throw new ModelsError(\"auth\",\"Anthropic API key is already added.\");return appendLoginSlot(current,credential,(name,origin)=>{committedName=name,committedOrigin=origin})},{signal})"
                },
                {
                    "before": "catch(error){throw signal.throwIfAborted(),new ModelsError(\"auth\",`Credential store modify failed for ${providerId}`,{cause:error})}",
                    "after": "catch(error){signal.throwIfAborted();if(error instanceof ModelsError)throw error;throw new ModelsError(\"auth\",`Credential store modify failed for ${providerId}`,{cause:error})}"
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/chunk-RWRICRZB.js",
            "beforeSha256": "7dedad2acd4df4b7a62f861c87c8890dd155089c7d2836f23d11216cb61e9571",
            "afterSha256": "4ed5d279e37d4164a5e543ecda9d7e70ff679d798c2266ea07ecfcbadce34b9b",
            "edits": [
                {
                    "before": "function accountExtension(pi){",
                    "after": "async function manageAnthropicAccounts(ctx){const storage=ctx.modelRegistry.authStorage;while(!0){const accounts=await getCredentialAccounts(storage,\"anthropic\");if(accounts.length===0){ctx.ui.notify(\"No Anthropic accounts found. Use /login to add an account.\",\"info\");return}const choices=accounts.map((account,index)=>`${index+1}. ${statusOf(account)}`),selected=await ctx.ui.select(\"Anthropic accounts\",[...choices,\"Back\"],{signal:ctx.signal});if(selected===void 0||selected===\"Back\")return;const index=choices.indexOf(selected);if(index===-1)return;const account=accounts[index];if(!account)return;const action=await ctx.ui.select(statusOf(account),[account.pinned?\"Unpin\":\"Pin\",\"Rename\",\"Remove\",\"Back\"],{signal:ctx.signal});if(action===void 0||action===\"Back\")continue;try{if(action===\"Pin\"||action===\"Unpin\"){await pinCredentialAccount(storage,\"anthropic\",action===\"Pin\"?account.name:null);ctx.ui.notify(`${action===\"Pin\"?\"Pinned\":\"Unpinned\"} Anthropic account.`,\"info\")}else if(action===\"Rename\"){const displayName=await ctx.ui.input(\"Display name\",account.displayName??account.name,{signal:ctx.signal});if(displayName===void 0)continue;await renameCredentialAccount(storage,\"anthropic\",account.name,displayName.trim()||null);ctx.ui.notify(\"Renamed Anthropic account.\",\"info\")}else if(action===\"Remove\"){if(!await ctx.ui.confirm(\"Remove Anthropic account\",`Remove ${account.displayName??account.name}? This cannot be undone.`,{signal:ctx.signal}))continue;await removeCredentialAccount(storage,\"anthropic\",account.name);ctx.ui.notify(\"Removed Anthropic account.\",\"info\")}}catch(error){ctx.ui.notify(error instanceof Error?error.message:String(error),\"error\")}}}\nfunction accountExtension(pi){"
                },
                {
                    "before": "argumentHint:\"<provider> [list | pin <id> | unpin | reset <id> | remove <id> | rename <id> <display name...> | clear-name <id>]\",handler:",
                    "after": "argumentHint:\"<provider> [list | pin <id> | unpin | reset <id> | remove <id> | rename <id> <display name...> | clear-name <id>]\",getArgumentCompletions:(prefix)=>{const match=/^(\\S+)\\s+(\\S*)$/.exec(prefix.trimStart());if(!match)return\"anthropic\".startsWith(prefix)?[{value:\"anthropic\",label:\"anthropic\"}]:null;const[,provider,actionPrefix]=match,items=[\"list\",\"pin\",\"unpin\",\"reset\",\"remove\",\"rename\",\"clear-name\"].filter((action)=>action.startsWith(actionPrefix??\"\")).map((action)=>({value:`${provider} ${action}`,label:action}));return items.length>0?items:null},handler:"
                },
                {
                    "before": "if(await accountDisplayNameCommand(ctx,provider,rawArgs.trim().replace(/^\\S+\\s*/,\"\")))",
                    "after": "if(provider===\"anthropic\"&&args.length===1&&ctx.hasUI&&ctx.mode===\"tui\"){await manageAnthropicAccounts(ctx);return}if(await accountDisplayNameCommand(ctx,provider,rawArgs.trim().replace(/^\\S+\\s*/,\"\")))"
                },
                {
                    "before": "await this.loginProvider(dialog,providerId,\"api_key\"),restoreEditor(),await this.completeProviderAuthentication(providerId,providerName,\"api_key\",previousModel)",
                    "after": "let receipt=await this.loginProvider(dialog,providerId,\"api_key\");restoreEditor();await this.completeProviderAuthentication(providerId,providerName,\"api_key\",previousModel);if(providerId===\"anthropic\")await promptAccountDisplayName({ui:this.createExtensionUIContext(),modelRegistry:this.session.modelRegistry,signal:dialog.signal},receipt)"
                },
                {
                    "before": "async loginProvider(dialog,providerId,method){",
                    "after": "async loginProvider(dialog,providerId,method){let receipt;"
                },
                {
                    "before": "notify:event=>this.notifyAuthDialog(dialog,event)},{getDeviceId:",
                    "after": "notify:event=>this.notifyAuthDialog(dialog,event),onAccountCommitted:committed=>{receipt=committed}},{getDeviceId:"
                },
                {
                    "before": "replacement&&this.showWarning(describeCredentialReplacement(providerId,replacement))}async showLoginDialog",
                    "after": "replacement&&this.showWarning(describeCredentialReplacement(providerId,replacement));return receipt}async showLoginDialog"
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/session-worker.js",
            "beforeSha256": "28561d9da17204d3710b88c4c68dd776a9e99e4cfbfdbb0eba69bb146ae95a83",
            "afterSha256": "46abea883682c464b7846c7db49309ea9346b3184748c3651092203da3d432e1",
            "edits": [
                {
                    "before": "mutation=this.credentials.modify(providerId,async current=>(mutationStarted=!0,markMutationStarted?.(),appendLoginSlot(current,credential,(name2,origin)=>{committedName=name2,committedOrigin=origin})),{signal})",
                    "after": "mutation=this.credentials.modify(providerId,async current=>{mutationStarted=!0;markMutationStarted?.();if(providerId===\"anthropic\"&&type2===\"api_key\"&&credential.type===\"api_key\"&&credential.key!==void 0&&current?.type===\"api_key\"&&(current.key===credential.key||listSlots(current).some(slot=>slot.key===credential.key)))throw new ModelsError(\"auth\",\"Anthropic API key is already added.\");return appendLoginSlot(current,credential,(name2,origin)=>{committedName=name2,committedOrigin=origin})},{signal})"
                },
                {
                    "before": "catch(error65){throw signal.throwIfAborted(),new ModelsError(\"auth\",`Credential store modify failed for ${providerId}`,{cause:error65})}",
                    "after": "catch(error65){signal.throwIfAborted();if(error65 instanceof ModelsError)throw error65;throw new ModelsError(\"auth\",`Credential store modify failed for ${providerId}`,{cause:error65})}"
                },
                {
                    "before": "function accountExtension(pi2){",
                    "after": "async function manageAnthropicAccounts(ctx){const storage=ctx.modelRegistry.authStorage;while(!0){const accounts=await getCredentialAccounts(storage,\"anthropic\");if(accounts.length===0){ctx.ui.notify(\"No Anthropic accounts found. Use /login to add an account.\",\"info\");return}const choices=accounts.map((account,index)=>`${index+1}. ${statusOf(account)}`),selected=await ctx.ui.select(\"Anthropic accounts\",[...choices,\"Back\"],{signal:ctx.signal});if(selected===void 0||selected===\"Back\")return;const index=choices.indexOf(selected);if(index===-1)return;const account=accounts[index];if(!account)return;const action=await ctx.ui.select(statusOf(account),[account.pinned?\"Unpin\":\"Pin\",\"Rename\",\"Remove\",\"Back\"],{signal:ctx.signal});if(action===void 0||action===\"Back\")continue;try{if(action===\"Pin\"||action===\"Unpin\"){await pinCredentialAccount(storage,\"anthropic\",action===\"Pin\"?account.name:null);ctx.ui.notify(`${action===\"Pin\"?\"Pinned\":\"Unpinned\"} Anthropic account.`,\"info\")}else if(action===\"Rename\"){const displayName=await ctx.ui.input(\"Display name\",account.displayName??account.name,{signal:ctx.signal});if(displayName===void 0)continue;await renameCredentialAccount(storage,\"anthropic\",account.name,displayName.trim()||null);ctx.ui.notify(\"Renamed Anthropic account.\",\"info\")}else if(action===\"Remove\"){if(!await ctx.ui.confirm(\"Remove Anthropic account\",`Remove ${account.displayName??account.name}? This cannot be undone.`,{signal:ctx.signal}))continue;await removeCredentialAccount(storage,\"anthropic\",account.name);ctx.ui.notify(\"Removed Anthropic account.\",\"info\")}}catch(error){ctx.ui.notify(error instanceof Error?error.message:String(error),\"error\")}}}\nfunction accountExtension(pi2){"
                },
                {
                    "before": "argumentHint:\"<provider> [list | pin <id> | unpin | reset <id> | remove <id> | rename <id> <display name...> | clear-name <id>]\",handler:",
                    "after": "argumentHint:\"<provider> [list | pin <id> | unpin | reset <id> | remove <id> | rename <id> <display name...> | clear-name <id>]\",getArgumentCompletions:(prefix)=>{const match=/^(\\S+)\\s+(\\S*)$/.exec(prefix.trimStart());if(!match)return\"anthropic\".startsWith(prefix)?[{value:\"anthropic\",label:\"anthropic\"}]:null;const[,provider,actionPrefix]=match,items=[\"list\",\"pin\",\"unpin\",\"reset\",\"remove\",\"rename\",\"clear-name\"].filter((action)=>action.startsWith(actionPrefix??\"\")).map((action)=>({value:`${provider} ${action}`,label:action}));return items.length>0?items:null},handler:"
                },
                {
                    "before": "if(await accountDisplayNameCommand(ctx,provider,rawArgs.trim().replace(/^\\S+\\s*/,\"\")))",
                    "after": "if(provider===\"anthropic\"&&args2.length===1&&ctx.hasUI&&ctx.mode===\"tui\"){await manageAnthropicAccounts(ctx);return}if(await accountDisplayNameCommand(ctx,provider,rawArgs.trim().replace(/^\\S+\\s*/,\"\")))"
                },
                {
                    "before": "await this.loginProvider(dialog,providerId,\"api_key\"),restoreEditor(),await this.completeProviderAuthentication(providerId,providerName,\"api_key\",previousModel)",
                    "after": "let receipt=await this.loginProvider(dialog,providerId,\"api_key\");restoreEditor();await this.completeProviderAuthentication(providerId,providerName,\"api_key\",previousModel);if(providerId===\"anthropic\")await promptAccountDisplayName({ui:this.createExtensionUIContext(),modelRegistry:this.session.modelRegistry,signal:dialog.signal},receipt)"
                },
                {
                    "before": "async loginProvider(dialog,providerId,method){",
                    "after": "async loginProvider(dialog,providerId,method){let receipt;"
                },
                {
                    "before": "notify:event=>this.notifyAuthDialog(dialog,event)},{getDeviceId:",
                    "after": "notify:event=>this.notifyAuthDialog(dialog,event),onAccountCommitted:committed=>{receipt=committed}},{getDeviceId:"
                },
                {
                    "before": "replacement&&this.showWarning(describeCredentialReplacement(providerId,replacement))}async showLoginDialog",
                    "after": "replacement&&this.showWarning(describeCredentialReplacement(providerId,replacement));return receipt}async showLoginDialog"
                }
            ]
        },
        {
            "path": "dist/bundle/cli.js",
            "beforeSha256": "22bd67c6bf208a83be1363139e454ac2129bad8053d50c16cb65c9390aa62e25",
            "afterSha256": "efe011cc5f94a6dfc4b3f9a6f9275b2f62adfaf2f2e96b0a67fb669aaa16ff69",
            "edits": [
                {
                    "before": "snapshot=isBundledNode?await prepareRuntimeSnapshot(entryPath,findNodePackageDir(dirname4(entryPath)),getAgentDir()):void 0;",
                    "after": "snapshot=void 0;/* omo-extension repair: run the repaired install in place; a runtime snapshot of this build taken before the repair would keep running the stock bundle */"
                }
            ]
        }
    ],
    "scope": "account-management",
    "omoVersion": "5.1.45"
};
