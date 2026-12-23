import { spawn } from "node:child_process";
import { MessagingError } from "./types.js";
export const runProcess = (request) => new Promise((resolve, reject) => {
    const child = spawn(request.command, [...request.args], { stdio: ["pipe", "pipe", "ignore"], timeout: 60_000 });
    let stdout = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
        stdout += chunk;
        if (stdout.length > 8_000_000)
            child.kill("SIGKILL");
    });
    child.once("error", () => reject(new MessagingError("process", "Messaging helper could not start. Check that its program is installed.")));
    child.once("close", (code) => resolve({ code: code ?? -1, stdout }));
    child.stdin.on("error", () => reject(new MessagingError("process", "Messaging helper closed its input before accepting the request.")));
    child.stdin.end(request.input ?? "");
});
