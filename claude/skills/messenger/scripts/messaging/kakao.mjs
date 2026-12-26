import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { render } from "./command.mjs";
import { CLI, onPath } from "./host.mjs";
import { MessagingError } from "./types.mjs";

const COMMANDS = ["chats", "read", "draft", "send", "clear"];

function runtime() {
	return {
		platform: process.platform,
		program: () => onPath("kakao-messenger") ?? [join(homedir(), "kakao-messenger", "bin", "kakao-messenger")].find((path) => existsSync(path)),
		run: (command, args) => new Promise((resolve, reject) => {
			const child = spawn(command, args, { stdio: "inherit" });
			child.once("error", () => reject(new MessagingError("process", "kakao-messenger could not start. Rebuild it with its build.sh.")));
			child.once("close", (code) => resolve(code ?? 1));
		}),
		output: (value) => process.stdout.write(`${value}\n`),
	};
}

/** Hands the documented commands to the separate kakao-messenger CLI, which drives the signed-in KakaoTalk app. */
export async function kakaoCommand(argv, io = runtime()) {
	const json = argv.includes("--json");
	const [name = "status"] = argv;
	try {
		if (name === "help") {
			io.output(render({ usage: `${CLI} kakao chats|read CHAT [-n N]|draft CHAT "text"|send CHAT "text" --yes|clear CHAT|status [--json]`, safety: "Draft, show the exact chat name and text, obtain explicit approval, then send. Never send test messages." }, json));
			return 0;
		}
		if (io.platform !== "darwin") throw new MessagingError("platform", "KakaoTalk control needs macOS.");
		const program = io.program();
		if (name === "status") {
			io.output(render({ path: "accessibility", installed: program !== undefined, note: "Uses the signed-in KakaoTalk app through kakao-messenger. There is no token login." }, json));
			return 0;
		}
		if (!COMMANDS.includes(name)) throw new MessagingError("usage", "Unknown command. Use chats, read, draft, send, clear, status, or help. KakaoTalk has no token login.");
		if (name === "send" && !argv.includes("--yes")) throw new MessagingError("approval", "Not sent. --yes requires explicit user approval of the exact chat and text. Draft first.");
		if (!program) throw new MessagingError("cli_missing", "kakao-messenger is not installed. With the user's approval: git clone https://github.com/trac3r00/kakao-messenger.git ~/kakao-messenger && cd ~/kakao-messenger && ./build.sh");
		return await io.run(program, argv);
	} catch (error) {
		if (!(error instanceof MessagingError)) throw error;
		io.output(render({ error: error.message, code: error.code }, json));
		return 1;
	}
}
