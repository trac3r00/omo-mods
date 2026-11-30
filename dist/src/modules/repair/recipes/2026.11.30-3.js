export const recipe = {
    "engineVersion": "2026.11.30-3",
    "aiVersion": "2026.11.30-3",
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
            "path": "dist/bundle/chunks/chunk-3UO5QGJQ.js",
            "beforeSha256": "29be0de298f5811fb2cd677ecb69133baad519701cec777e55512df61d3112fd",
            "afterSha256": "514abaf2585d6a3fab305293247ef881e35d5a05a0b46afb6f8be3df88c89692",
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
                    "before": "removeCredentialAccount,selectedOAuthAccount,summarizeCredentialAccounts}from\"./chunk-GHHJ6TNS.js\"",
                    "after": "removeCredentialAccount,renameCredentialAccount,selectedOAuthAccount,summarizeCredentialAccounts}from\"./chunk-GHHJ6TNS.js\""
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
            "beforeSha256": "11f70ffb5af3278bdc44f666f46153d326ffde037d34d785082cfa6a9eac770b",
            "afterSha256": "a2d5aa851ee0a0088efab5eaf1c7c29ecf91ed19d88682e46823dcc0f2470c2e",
            "edits": [
                {
                    "before": "snapshot=isBundledNode?await prepareRuntimeSnapshot(entryPath,findNodePackageDir(dirname4(entryPath)),getAgentDir()):void 0;",
                    "after": "snapshot=void 0;/* omo-extension repair: run the repaired install in place; a runtime snapshot of this build taken before the repair would keep running the stock bundle */"
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/session-worker.js",
            "beforeSha256": "d8cb55d94aa9a10ab5831a4c29f922698603163bded7625045b5c72d533a1f6f",
            "afterSha256": "390c85188490596ff345fdaa1360a47d7e640d788d5af7429d31bc40b405f976",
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
            "path": "dist/bundle/chunks/chunk-I4PL6DU2.js",
            "beforeSha256": "13241b903cae7ba054d0eb34f2efb829c8363112f07e7639297adde986012d85",
            "afterSha256": "0859866d32c778e525586fb528f80717326ffd40cf76c9cd9fa7852388e4c043",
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
            "beforeSha256": "bb5c12febb1ac73372756364028ee17a81034dd9b45bcd9c27698195df597c1b",
            "afterSha256": "d426b943b5b2554c4ec4e5e865b4973149aa58fd2d2cf42c270fd9e6aaa45fa4",
            "edits": [
                {
                    "before": "import { appendLoginSlot, assertLoginKeyPresent, ReauthorizeAccountMismatchError, removeSlot, withoutBlankKey, } from \"./auth/pool/slots.js\";",
                    "after": "import { appendLoginSlot, assertLoginKeyPresent, listSlots, ReauthorizeAccountMismatchError, removeSlot, withoutBlankKey, } from \"./auth/pool/slots.js\";"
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
    "omoVersion": "5.1.90",
    "tuiVersion": "2026.11.30-3"
};
