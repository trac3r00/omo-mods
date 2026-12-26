#!/usr/bin/env node
import { messagingCommand } from "./messaging/command.mjs";
import { CLI } from "./messaging/host.mjs";
import { kakaoCommand } from "./messaging/kakao.mjs";

const [service, ...argv] = process.argv.slice(2);
if (service === "slack" || service === "discord") process.exitCode = await messagingCommand(service, argv);
else if (service === "kakao") process.exitCode = await kakaoCommand(argv);
else {
	process.stderr.write(`Usage: ${CLI} slack|discord|kakao help\n`);
	process.exitCode = 2;
}
