export const recipe = {
    "engineVersion": "2026.12.6",
    "aiVersion": "2026.12.6",
    "files": [
        {
            "path": "dist/bundle/chunks/chunk-AG5S6S4X.js",
            "beforeSha256": "f94d0bb52beea18fc3f9cb0cec4d311f83702059f89602f6cf86c1ae72032485",
            "afterSha256": "9000e69e7c6df0a1a14118ac68ad278e1572c44504730488b3f7a32220678ce0",
            "edits": [
                {
                    "before": "function parseCursorPositionResponse(sequence){let match=/^\\x1b\\[\\?(\\d+);(\\d+)(?:;(\\d+))?R$/.exec(sequence);return match?{row:Number(match[1]),column:Number(match[2]),...match[3]===void 0?{}:{page:Number(match[3])}}:void 0}",
                    "after": "function parseCursorPositionResponse(sequence){let match=/^\\x1b\\[(?:\\?)?(\\d+);(\\d+)(?:;(\\d+))?R$/.exec(sequence);return match?{row:Number(match[1]),column:Number(match[2]),...match[3]===void 0?{}:{page:Number(match[3])}}:void 0}"
                },
                {
                    "before": "function isKeyboardProtocolNegotiationSequencePrefix(sequence){return sequence===\"\\x1B[\"||/^\\x1b\\[\\?[\\d;]*$/.test(sequence)}",
                    "after": "function isKeyboardProtocolNegotiationSequencePrefix(sequence){return sequence===\"\\x1B[\"||/^\\x1b\\[(?:\\?)?[\\d;]*$/.test(sequence)}"
                },
                {
                    "before": "issueCursorQuery(){if(!this.keyboardNegotiationSettled||!this.cursorQuery||this.cursorQuery.issued)return;this.cursorQuery.issued=!0,this.rawWrite(\"\\x1B[?6n\");let pending=this.cursorQuery;pending?.tmuxPane!==void 0&&queryTmuxCursorPosition(pending.tmuxPane,pending.deadline,this.tmuxExecFile).then(position=>{this.cursorQuery===pending&&(Date.now()>=pending.deadline&&(this.cursorQueryTimedOut=!0),this.settleCursorQuery(this.cursorQueryTimedOut?void 0:position))})}",
                    "after": "issueCursorQuery(){if(!this.keyboardNegotiationSettled||!this.cursorQuery||this.cursorQuery.issued)return;this.cursorQuery.issued=!0,this.rawWrite(\"\\x1B[6n\");let pending=this.cursorQuery;pending?.tmuxPane!==void 0&&queryTmuxCursorPosition(pending.tmuxPane,pending.deadline,this.tmuxExecFile).then(position=>{this.cursorQuery===pending&&(Date.now()>=pending.deadline&&(this.cursorQueryTimedOut=!0),this.settleCursorQuery(this.cursorQueryTimedOut?void 0:position))})}"
                },
                {
                    "before": "acquireMouseCapture(reason){let token=Symbol(reason),first=this.mouseLeases.size===0;return this.mouseLeases.set(token,reason),first&&(this.mouseWriteUnsubscribe??=this.terminal.observeExternalWrites?.(()=>{this.placementEpoch++,this.mouseExternalWritePending=!0}),this.applyMouseTracking(this.mouseCaptureEnabled),this.calibrateMouseAnchor()),()=>{this.mouseLeases.delete(token)&&this.mouseLeases.size===0&&this.applyMouseTracking(!1)}}",
                    "after": "    acquireMouseCapture(reason) {\n        const token = Symbol(reason);\n        const lease = { reason, owner: this };\n        const first = this.mouseLeases.size === 0;\n        this.mouseLeases.set(token, lease);\n        if (first) {\n            this.syncMouseCaptureState();\n            this.calibrateMouseAnchor();\n        }\n        return () => {\n            const owner = lease.owner;\n            if (!owner.mouseLeases.delete(token))\n                return;\n            if (owner.mouseLeases.size === 0)\n                owner.applyMouseTracking(false);\n        };\n    }\n    transferMouseCaptureTo(nextUi) {\n        for (const [token, lease] of this.mouseLeases) {\n            nextUi.mouseLeases.set(token, lease);\n            lease.owner = nextUi;\n        }\n        this.mouseLeases.clear();\n    }\n    syncMouseCaptureState() {\n        if (!this.mouseCaptureEnabled || this.stopped)\n            return;\n        this.mouseWriteUnsubscribe ??= this.terminal.observeExternalWrites?.(() => {\n            this.placementEpoch++;\n            this.mouseExternalWritePending = true;\n        });\n        this.applyMouseTracking(this.mouseCaptureEnabled);\n    }\n\n"
                },
                {
                    "before": "this.afterTerminalStart(),process.env.TMUX",
                    "after": "this.afterTerminalStart(),this.syncMouseCaptureState(),process.env.TMUX"
                },
                {
                    "before": "resetMouseCaptureState(){this.mouseLeases.clear(),",
                    "after": "resetMouseCaptureState(preserveLeases=!1){preserveLeases||this.mouseLeases.clear(),"
                },
                {
                    "before": "this.beforeTerminalStop(options),this.resetMouseCaptureState(),",
                    "after": "this.beforeTerminalStop(options),this.resetMouseCaptureState(!0),"
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/chunk-VUZFXLUH.js",
            "beforeSha256": "96151b2eadfda29b1319b360c8b4ff333fc1ea8181551ac11f04c44af90847c1",
            "afterSha256": "69304e3bc1bdeb1e056843e5ee1f991a9af5d504e415b24bfd49f9e74c04b0b1",
            "edits": [
                {
                    "before": "previousUi instanceof TuiMainScreen&&(this.mainScreenRenderState=previousUi.captureRenderState()),this.pauseQuestionMouseCapture(),previousUi.stop({preserveScreen:!0}),previousUi.setFocus(null),previousUi.detachAll(),isViewportTUI(previousUi)&&previousUi.setLayoutRoot(void 0);let nextUi=createInteractiveTui({tuiMode:mode,showHardwareCursor,logDirectory:getAgentDir(),terminal:terminal2,onRightClickPaste:this.onRightClickPaste,fullscreenCopyOnSelect:this.runtimeHost?.session?.settingsManager?.getFullscreenCopyOnSelect?.()??!0,fullscreenWheelScrollLines:this.runtimeHost?.session?.settingsManager?.getFullscreenWheelScrollLines?.()??\"auto\",mouse:this.terminalMouseMode!==\"off\"})",
                    "after": "previousUi instanceof TuiMainScreen&&(this.mainScreenRenderState=previousUi.captureRenderState());let nextUi=createInteractiveTui({tuiMode:mode,showHardwareCursor,logDirectory:getAgentDir(),terminal:terminal2,onRightClickPaste:this.onRightClickPaste,fullscreenCopyOnSelect:this.runtimeHost?.session?.settingsManager?.getFullscreenCopyOnSelect?.()??!0,fullscreenWheelScrollLines:this.runtimeHost?.session?.settingsManager?.getFullscreenWheelScrollLines?.()??\"auto\",mouse:this.terminalMouseMode!==\"off\"});this.pauseQuestionMouseCapture(),previousUi.transferMouseCaptureTo(nextUi),previousUi.stop({preserveScreen:!0}),previousUi.setFocus(null),previousUi.detachAll(),isViewportTUI(previousUi)&&previousUi.setLayoutRoot(void 0)"
                },
                {
                    "before": "renderWidgetContainer(container,widgets,spacerWhenEmpty,leadingSpacer){if(container.clear(),widgets.size===0){spacerWhenEmpty&&container.addChild(new Spacer(1));return}leadingSpacer&&container.addChild(new Spacer(1));for(let component of widgets.values())container.addChild(component)}",
                    "after": "renderWidgetContainer(container,widgets,spacerWhenEmpty,leadingSpacer){if(container.detachAll(),widgets.size===0){spacerWhenEmpty&&container.addChild(new Spacer(1));return}leadingSpacer&&container.addChild(new Spacer(1));for(let component of widgets.values())container.addChild(component)}"
                },
                {
                    "before": "removeCredentialAccount,selectedOAuthAccount,summarizeCredentialAccounts}from\"./chunk-LKVVZ7RA.js\"",
                    "after": "removeCredentialAccount,renameCredentialAccount,selectedOAuthAccount,summarizeCredentialAccounts}from\"./chunk-LKVVZ7RA.js\""
                },
                {
                    "before": "function accountExtension(pi){",
                    "after": "async function manageAnthropicAccounts(ctx){const storage=ctx.modelRegistry.authStorage;while(!0){const accounts=await getCredentialAccounts(storage,\"anthropic\");if(accounts.length===0){ctx.ui.notify(\"No Anthropic accounts found. Use /login to add an account.\",\"info\");return}const choices=accounts.map((account,index)=>`${index+1}. ${describeCredentialAccount(account)}`),selected=await ctx.ui.select(\"Anthropic accounts\",[...choices,\"Back\"],{signal:ctx.signal});if(selected===void 0||selected===\"Back\")return;const index=choices.indexOf(selected);if(index===-1)return;const account=accounts[index];if(!account)return;const action=await ctx.ui.select(describeCredentialAccount(account),[account.pinned?\"Unpin\":\"Pin\",\"Rename\",\"Remove\",\"Back\"],{signal:ctx.signal});if(action===void 0||action===\"Back\")continue;try{if(action===\"Pin\"||action===\"Unpin\"){await pinCredentialAccount(storage,\"anthropic\",action===\"Pin\"?account.name:null);ctx.ui.notify(`${action===\"Pin\"?\"Pinned\":\"Unpinned\"} Anthropic account.`,\"info\")}else if(action===\"Rename\"){const displayName=await ctx.ui.input(\"Display name\",account.displayName??account.name,{signal:ctx.signal});if(displayName===void 0)continue;await renameCredentialAccount(storage,\"anthropic\",account.name,displayName.trim()||null);ctx.ui.notify(\"Renamed Anthropic account.\",\"info\")}else if(action===\"Remove\"){if(!await ctx.ui.confirm(\"Remove Anthropic account\",`Remove ${account.displayName??account.name}? This cannot be undone.`,{signal:ctx.signal}))continue;await removeCredentialAccount(storage,\"anthropic\",account.name);ctx.ui.notify(\"Removed Anthropic account.\",\"info\")}}catch(error){ctx.ui.notify(error instanceof Error?error.message:String(error),\"error\")}}}\nfunction accountExtension(pi){"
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
            "path": "node_modules/@earendil-works/pi-tui/dist/terminal.js",
            "beforeSha256": "bb25f440b3a454cbdb6bcacf2332957484f2fc9df77765c15a3d5ecdcb355972",
            "afterSha256": "b5ba4118b56384b212c06f106e17e236c3a5bb766ddd7438d37fa5b3dde66946",
            "edits": [
                {
                    "before": "export function parseCursorPositionResponse(sequence) {\n    const match = /^\\x1b\\[\\?(\\d+);(\\d+)(?:;(\\d+))?R$/.exec(sequence);\n    return match\n        ? {\n            row: Number(match[1]),\n            column: Number(match[2]),\n            ...(match[3] === undefined ? {} : { page: Number(match[3]) }),\n        }\n        : undefined;\n}",
                    "after": "export function parseCursorPositionResponse(sequence) {\n    const match = /^\\x1b\\[(?:\\?)?(\\d+);(\\d+)(?:;(\\d+))?R$/.exec(sequence);\n    return match\n        ? {\n            row: Number(match[1]),\n            column: Number(match[2]),\n            ...(match[3] === undefined ? {} : { page: Number(match[3]) }),\n        }\n        : undefined;\n}"
                },
                {
                    "before": "    issueCursorQuery() {\n        if (!this.keyboardNegotiationSettled || !this.cursorQuery || this.cursorQuery.issued)\n            return;\n        this.cursorQuery.issued = true;\n        this.rawWrite(\"\\x1b[?6n\");\n        const pending = this.cursorQuery;\n        if (pending?.tmuxPane !== undefined) {\n            void queryTmuxCursorPosition(pending.tmuxPane, pending.deadline, this.tmuxExecFile).then((position) => {\n                if (this.cursorQuery !== pending)\n                    return;\n                if (Date.now() >= pending.deadline)\n                    this.cursorQueryTimedOut = true;\n                this.settleCursorQuery(this.cursorQueryTimedOut ? undefined : position);\n            });\n        }\n    }",
                    "after": "    issueCursorQuery() {\n        if (!this.keyboardNegotiationSettled || !this.cursorQuery || this.cursorQuery.issued)\n            return;\n        this.cursorQuery.issued = true;\n        this.rawWrite(\"\\x1b[6n\");\n        const pending = this.cursorQuery;\n        if (pending?.tmuxPane !== undefined) {\n            void queryTmuxCursorPosition(pending.tmuxPane, pending.deadline, this.tmuxExecFile).then((position) => {\n                if (this.cursorQuery !== pending)\n                    return;\n                if (Date.now() >= pending.deadline)\n                    this.cursorQueryTimedOut = true;\n                this.settleCursorQuery(this.cursorQueryTimedOut ? undefined : position);\n            });\n        }\n    }"
                }
            ]
        },
        {
            "path": "node_modules/@earendil-works/pi-tui/dist/tui.js",
            "beforeSha256": "a2ed38942fa3f256ed4e3df16ec172b98eb275a34ed4045b03ec79c82086d6ee",
            "afterSha256": "3257a292eaf399a008d54827ec4feb7db780f3effb7b1e8c7443c642dc00c33f",
            "edits": [
                {
                    "before": "    acquireMouseCapture(reason) {\n        const token = Symbol(reason);\n        const first = this.mouseLeases.size === 0;\n        this.mouseLeases.set(token, reason);\n        if (first) {\n            this.mouseWriteUnsubscribe ??= this.terminal.observeExternalWrites?.(() => {\n                this.placementEpoch++;\n                this.mouseExternalWritePending = true;\n            });\n            this.applyMouseTracking(this.mouseCaptureEnabled);\n            this.calibrateMouseAnchor();\n        }\n        return () => {\n            if (!this.mouseLeases.delete(token))\n                return;\n            if (this.mouseLeases.size === 0)\n                this.applyMouseTracking(false);\n        };\n    }\n    resetMouseCaptureState()",
                    "after": "    acquireMouseCapture(reason) {\n        const token = Symbol(reason);\n        const lease = { reason, owner: this };\n        const first = this.mouseLeases.size === 0;\n        this.mouseLeases.set(token, lease);\n        if (first) {\n            this.syncMouseCaptureState();\n            this.calibrateMouseAnchor();\n        }\n        return () => {\n            const owner = lease.owner;\n            if (!owner.mouseLeases.delete(token))\n                return;\n            if (owner.mouseLeases.size === 0)\n                owner.applyMouseTracking(false);\n        };\n    }\n    transferMouseCaptureTo(nextUi) {\n        for (const [token, lease] of this.mouseLeases) {\n            nextUi.mouseLeases.set(token, lease);\n            lease.owner = nextUi;\n        }\n        this.mouseLeases.clear();\n    }\n    syncMouseCaptureState() {\n        if (!this.mouseCaptureEnabled || this.stopped)\n            return;\n        this.mouseWriteUnsubscribe ??= this.terminal.observeExternalWrites?.(() => {\n            this.placementEpoch++;\n            this.mouseExternalWritePending = true;\n        });\n        this.applyMouseTracking(this.mouseCaptureEnabled);\n    }\n    resetMouseCaptureState()"
                },
                {
                    "before": "        this.afterTerminalStart();\n        if (process.env.TMUX)",
                    "after": "        this.afterTerminalStart();\n        this.syncMouseCaptureState();\n        if (process.env.TMUX)"
                }
            ]
        },
        {
            "path": "dist/bundle/cli.js",
            "beforeSha256": "db1756bdb8119ce0d44b24b624fa947abb41f9ceb14f3ed1f4cf03bb3f4b00b3",
            "afterSha256": "3ad821013115fefcf4926288e9e46b2a29fe90fca7d5f17d05a7d03ecab18d9c",
            "edits": [
                {
                    "before": "snapshot=isBundledNode?await prepareRuntimeSnapshot(entryPath,findNodePackageDir(dirname4(entryPath)),getAgentDir()):void 0;",
                    "after": "snapshot=void 0;/* omo-extension repair: run the repaired install in place; a runtime snapshot of this build taken before the repair would keep running the stock bundle */"
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/session-worker.js",
            "beforeSha256": "6e8bc9bcf0fb96cbbeb76010182c99d3e6ff46f0f0e7f9afe4cca1a2b7f6e675",
            "afterSha256": "cb728b167f8f6e584fe8b80aba7657a0724e34e80d2896b1a352e4b5eec7e35c",
            "edits": [
                {
                    "before": "mutation=this.credentials.modify(providerId,async current2=>(mutationStarted=!0,markMutationStarted?.(),stampLogin(appendLoginSlot(current2,credential,(name2,origin)=>{committedName=name2,committedOrigin=origin},{accountIdentity:provider.auth.oauth?.accountIdentity,reauthorizeSlot:options2?.reauthorizeSlot}))),{signal:signal2})",
                    "after": "mutation=this.credentials.modify(providerId,async current2=>{mutationStarted=!0;markMutationStarted?.();if(providerId===\"anthropic\"&&type2===\"api_key\"&&options2?.reauthorizeSlot===void 0&&credential.type===\"api_key\"&&credential.key!==void 0&&current2?.type===\"api_key\"&&(current2.key===credential.key||listSlots(current2).some(entry=>entry.key===credential.key)))throw new ModelsError(\"auth\",\"Anthropic API key is already added.\");return stampLogin(appendLoginSlot(current2,credential,(name2,origin)=>{committedName=name2,committedOrigin=origin},{accountIdentity:provider.auth.oauth?.accountIdentity,reauthorizeSlot:options2?.reauthorizeSlot}))},{signal:signal2})"
                },
                {
                    "before": "catch(error64){throw signal2.throwIfAborted(),error64 instanceof ReauthorizeAccountMismatchError?error64:new ModelsError(\"auth\",`Credential store modify failed for ${providerId}`,{cause:error64})}",
                    "after": "catch(error64){throw signal2.throwIfAborted(),error64 instanceof ReauthorizeAccountMismatchError||error64 instanceof ModelsError?error64:new ModelsError(\"auth\",`Credential store modify failed for ${providerId}`,{cause:error64})}"
                },
                {
                    "before": "function accountExtension(pi2){",
                    "after": "async function manageAnthropicAccounts(ctx){const storage=ctx.modelRegistry.authStorage;while(!0){const accounts=await getCredentialAccounts(storage,\"anthropic\");if(accounts.length===0){ctx.ui.notify(\"No Anthropic accounts found. Use /login to add an account.\",\"info\");return}const choices=accounts.map((account,index)=>`${index+1}. ${describeCredentialAccount(account)}`),selected=await ctx.ui.select(\"Anthropic accounts\",[...choices,\"Back\"],{signal:ctx.signal});if(selected===void 0||selected===\"Back\")return;const index=choices.indexOf(selected);if(index===-1)return;const account=accounts[index];if(!account)return;const action=await ctx.ui.select(describeCredentialAccount(account),[account.pinned?\"Unpin\":\"Pin\",\"Rename\",\"Remove\",\"Back\"],{signal:ctx.signal});if(action===void 0||action===\"Back\")continue;try{if(action===\"Pin\"||action===\"Unpin\"){await pinCredentialAccount(storage,\"anthropic\",action===\"Pin\"?account.name:null);ctx.ui.notify(`${action===\"Pin\"?\"Pinned\":\"Unpinned\"} Anthropic account.`,\"info\")}else if(action===\"Rename\"){const displayName=await ctx.ui.input(\"Display name\",account.displayName??account.name,{signal:ctx.signal});if(displayName===void 0)continue;await renameCredentialAccount(storage,\"anthropic\",account.name,displayName.trim()||null);ctx.ui.notify(\"Renamed Anthropic account.\",\"info\")}else if(action===\"Remove\"){if(!await ctx.ui.confirm(\"Remove Anthropic account\",`Remove ${account.displayName??account.name}? This cannot be undone.`,{signal:ctx.signal}))continue;await removeCredentialAccount(storage,\"anthropic\",account.name);ctx.ui.notify(\"Removed Anthropic account.\",\"info\")}}catch(error){ctx.ui.notify(error instanceof Error?error.message:String(error),\"error\")}}}\nfunction accountExtension(pi2){"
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
            "path": "dist/bundle/chunks/chunk-SKWMZWH6.js",
            "beforeSha256": "76dbb0caca46c9bec72acb015cbcad20b68916d1fa4f6bbb5f07ce0be4303a62",
            "afterSha256": "f2107463d10ca97be63b1e4e122b4ecdc6705736383e05114ccedde9ee8e6833",
            "edits": [
                {
                    "before": "mutation=this.credentials.modify(providerId,async current=>(mutationStarted=!0,markMutationStarted?.(),stampLogin(appendLoginSlot(current,credential,(name,origin)=>{committedName=name,committedOrigin=origin},{accountIdentity:provider.auth.oauth?.accountIdentity,reauthorizeSlot:options?.reauthorizeSlot}))),{signal})",
                    "after": "mutation=this.credentials.modify(providerId,async current=>{mutationStarted=!0;markMutationStarted?.();if(providerId===\"anthropic\"&&type===\"api_key\"&&options?.reauthorizeSlot===void 0&&credential.type===\"api_key\"&&credential.key!==void 0&&current?.type===\"api_key\"&&(current.key===credential.key||listSlots(current).some(entry=>entry.key===credential.key)))throw new ModelsError(\"auth\",\"Anthropic API key is already added.\");return stampLogin(appendLoginSlot(current,credential,(name,origin)=>{committedName=name,committedOrigin=origin},{accountIdentity:provider.auth.oauth?.accountIdentity,reauthorizeSlot:options?.reauthorizeSlot}))},{signal})"
                },
                {
                    "before": "catch(error){throw signal.throwIfAborted(),error instanceof ReauthorizeAccountMismatchError?error:new ModelsError(\"auth\",`Credential store modify failed for ${providerId}`,{cause:error})}",
                    "after": "catch(error){throw signal.throwIfAborted(),error instanceof ReauthorizeAccountMismatchError||error instanceof ModelsError?error:new ModelsError(\"auth\",`Credential store modify failed for ${providerId}`,{cause:error})}"
                }
            ]
        },
        {
            "path": "node_modules/@earendil-works/pi-ai/dist/models.js",
            "beforeSha256": "7464f1f380e7a5e5ff391ce86ee7f4329fae169c6c9051422fc1876178b88211",
            "afterSha256": "f16428e088c6f6cf7b6cc02d3e12caa3a4b613e4f2a0fd1975c0e28b68052195",
            "edits": [
                {
                    "before": "import { appendLoginSlot, assertLoginKeyPresent, isSignedOutRegistration, ReauthorizeAccountMismatchError, removeSlot, withoutBlankKey, } from \"./auth/pool/slots.js\";",
                    "after": "import { appendLoginSlot, assertLoginKeyPresent, isSignedOutRegistration, listSlots, ReauthorizeAccountMismatchError, removeSlot, withoutBlankKey, } from \"./auth/pool/slots.js\";"
                },
                {
                    "before": "            markMutationStarted?.();\n            return stampLogin(appendLoginSlot(current, credential, (name, origin) => {",
                    "after": "            markMutationStarted?.();\n            if (providerId === \"anthropic\" && type === \"api_key\" && options?.reauthorizeSlot === undefined && credential.type === \"api_key\" && credential.key !== undefined && current?.type === \"api_key\" && (current.key === credential.key || listSlots(current).some((slot) => slot.key === credential.key))) {\n                throw new ModelsError(\"auth\", \"Anthropic API key is already added.\");\n            }\n            return stampLogin(appendLoginSlot(current, credential, (name, origin) => {"
                },
                {
                    "before": "            if (error instanceof ReauthorizeAccountMismatchError)\n                throw error;\n            throw new ModelsError(\"auth\", `Credential store modify failed for ${providerId}`, { cause: error });",
                    "after": "            if (error instanceof ReauthorizeAccountMismatchError || error instanceof ModelsError)\n                throw error;\n            throw new ModelsError(\"auth\", `Credential store modify failed for ${providerId}`, { cause: error });"
                }
            ]
        }
    ],
    "scope": "account-management",
    "omoVersion": "5.1.101",
    "tuiVersion": "2026.12.6"
};
