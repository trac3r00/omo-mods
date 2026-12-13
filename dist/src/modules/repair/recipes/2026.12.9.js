export const recipe = {
    "engineVersion": "2026.12.9",
    "aiVersion": "2026.12.9",
    "files": [
        {
            "path": "dist/bundle/chunks/chunk-2RJYRSMG.js",
            "beforeSha256": "dd8d731b67e3eed71064e8c4ca2639978b03296a1fdd4c7ab060d2379f7f4e74",
            "afterSha256": "f4dd262e1d3b1b56726d2cd10b44bd9da0bf62014b2cbe027004cd5dc7a95d4c",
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
            "path": "dist/bundle/chunks/chunk-WN4FVA3S.js",
            "beforeSha256": "dd256846f5f6817a3ab9c1b380fd09f6b50b588d728b251f4856b517792bec13",
            "afterSha256": "49747728bb1a258d35d68bcc5c6dba1dc8d96a4276773c3ef52a912e3b107dde",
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
                    "before": "removeCredentialAccount,selectedOAuthAccount,summarizeCredentialAccounts}from\"./chunk-QYM5IAUL.js\"",
                    "after": "removeCredentialAccount,renameCredentialAccount,selectedOAuthAccount,summarizeCredentialAccounts}from\"./chunk-QYM5IAUL.js\""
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
                    "before": "await this.loginProvider(dialog,providerId,\"api_key\"),restoreEditor(),await this.completeProviderAuthentication(providerId,providerName,\"api_key\",previousModel),this.reportApiKeyVerification(providerId,providerName)",
                    "after": "let receipt=await this.loginProvider(dialog,providerId,\"api_key\");restoreEditor();await this.completeProviderAuthentication(providerId,providerName,\"api_key\",previousModel);if(providerId===\"anthropic\")await promptAccountDisplayName({ui:this.createExtensionUIContext(),modelRegistry:this.session.modelRegistry,signal:dialog.signal},receipt);this.reportApiKeyVerification(providerId,providerName)"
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
            "beforeSha256": "d7cdd4150e5f7b679fe62c9e67453082beff0160fe0e153c85e7e05703b9a9c6",
            "afterSha256": "1aea37d81258c7c4d4930b19db50499f24d5c9ad3c167888ce85cc235e80d351",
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
            "beforeSha256": "6ca5fdcb7549315677713fa6c0d984ab6129691b805572f8f5928a7eca16950b",
            "afterSha256": "50e2308c6b46229b5e4324da34f0bfdc852ff486c872b8e34bc5cd5b08f09e2d",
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
            "beforeSha256": "1be2322b4f90b86ff3f2bcc76dd6a7082d37a2530e3b747508d8f512aed1d640",
            "afterSha256": "f7019ef0c8a69a8e4f8d81ec0fd5f000e96d827768bbf28b1d7457285f8a547a",
            "edits": [
                {
                    "before": "snapshot=isBundledNode?await prepareRuntimeSnapshot(entryPath,findNodePackageDir(dirname4(entryPath)),getAgentDir()):void 0;",
                    "after": "snapshot=void 0;/* omo-extension repair: run the repaired install in place; a runtime snapshot of this build taken before the repair would keep running the stock bundle */"
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/session-worker.js",
            "beforeSha256": "0303672f12ec4a5d2fbf045ef30b562dc5842512ca4bcbe17ea7640b9ab56983",
            "afterSha256": "a5b2488baa2a5fb83542f78fa3a0c696ace01dc8688c7b9b22fb3e6a2e22b3a6",
            "edits": [
                {
                    "before": "mutation=this.credentials.modify(providerId,async current3=>(mutationStarted=!0,markMutationStarted?.(),stampLogin(appendLoginSlot(current3,credential,(name2,origin)=>{committedName=name2,committedOrigin=origin},{accountIdentity:provider.auth.oauth?.accountIdentity,reauthorizeSlot:options2?.reauthorizeSlot}))),{signal:signal2})",
                    "after": "mutation=this.credentials.modify(providerId,async current3=>{mutationStarted=!0;markMutationStarted?.();if(providerId===\"anthropic\"&&type2===\"api_key\"&&options2?.reauthorizeSlot===void 0&&credential.type===\"api_key\"&&credential.key!==void 0&&current3?.type===\"api_key\"&&(current3.key===credential.key||listSlots(current3).some(entry=>entry.key===credential.key)))throw new ModelsError(\"auth\",\"Anthropic API key is already added.\");return stampLogin(appendLoginSlot(current3,credential,(name2,origin)=>{committedName=name2,committedOrigin=origin},{accountIdentity:provider.auth.oauth?.accountIdentity,reauthorizeSlot:options2?.reauthorizeSlot}))},{signal:signal2})"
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
                    "before": "await this.loginProvider(dialog2,providerId,\"api_key\"),restoreEditor(),await this.completeProviderAuthentication(providerId,providerName,\"api_key\",previousModel),this.reportApiKeyVerification(providerId,providerName)",
                    "after": "let receipt=await this.loginProvider(dialog2,providerId,\"api_key\");restoreEditor();await this.completeProviderAuthentication(providerId,providerName,\"api_key\",previousModel);if(providerId===\"anthropic\")await promptAccountDisplayName({ui:this.createExtensionUIContext(),modelRegistry:this.session.modelRegistry,signal:dialog2.signal},receipt);this.reportApiKeyVerification(providerId,providerName)"
                },
                {
                    "before": "async loginProvider(dialog2,providerId,method){",
                    "after": "async loginProvider(dialog2,providerId,method){let receipt;"
                },
                {
                    "before": "notify:event=>this.notifyAuthDialog(dialog2,event)},{getDeviceId:",
                    "after": "notify:event=>this.notifyAuthDialog(dialog2,event),onAccountCommitted:committed=>{receipt=committed}},{getDeviceId:"
                },
                {
                    "before": "replacement&&this.showWarning(describeCredentialReplacement(providerId,replacement))}async showLoginDialog",
                    "after": "replacement&&this.showWarning(describeCredentialReplacement(providerId,replacement));return receipt}async showLoginDialog"
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/chunk-AUP7BXVR.js",
            "beforeSha256": "9cec3e86d600ee1211a4d0599e70de2d20c9d5be268a090cc060bea1329b6191",
            "afterSha256": "40071a48ed39d873d2595edbac8915d9d0d7dc4c99f5deace53e66dde5f9959a",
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
            "beforeSha256": "a142cd12c8d55528ba1cfe2f099d17ec2f4ac286f21be0280a322ff9bebb09bb",
            "afterSha256": "637d8104c67205f378c221e20bba1d5aa243451a97ab24f78ac75ef5e3c95482",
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
    "omoVersion": "5.1.106",
    "tuiVersion": "2026.12.9"
};
