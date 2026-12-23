import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { commandOnPath } from "./paths.ts";

export interface NotifyCommand { readonly command: string; readonly args: readonly string[]; readonly env?: Readonly<Record<string, string>> }

/** Windows shows a toast only for a registered application; PowerShell's own registration exists on every Windows. */
const TOAST = `$ErrorActionPreference = 'Stop'
[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
$xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
$text = $xml.GetElementsByTagName('text')
[void]$text.Item(0).AppendChild($xml.CreateTextNode([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:OMO_NOTIFY_TITLE))))
[void]$text.Item(1).AppendChild($xml.CreateTextNode([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:OMO_NOTIFY_BODY))))
$app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($xml))`;

/** The program that shows a desktop notification; undefined where the computer has none. */
export function notifyCommand(title: string, body: string, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): NotifyCommand | undefined {
	if (platform === "darwin") {
		const quote = (text: string): string => `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
		return { command: "osascript", args: ["-e", `display notification ${quote(body)} with title ${quote(title)}`] };
	}
	if (platform !== "win32" && commandOnPath("notify-send", env, platform)) return { command: "notify-send", args: ["--app-name=OmO", "--", title, body] };
	if (platform !== "win32" && !(env.WSL_DISTRO_NAME && commandOnPath("powershell.exe", env, platform))) return undefined;
	const encode = (text: string): string => Buffer.from(text).toString("base64");
	return {
		command: "powershell.exe",
		args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(TOAST, "utf16le").toString("base64")],
		env: { OMO_NOTIFY_TITLE: encode(title), OMO_NOTIFY_BODY: encode(body), ...(platform === "win32" ? {} : { WSLENV: [env.WSLENV, "OMO_NOTIFY_TITLE", "OMO_NOTIFY_BODY"].filter(Boolean).join(":") }) },
	};
}

/** Answers whether the notice was handed to the desktop. */
export async function desktopNotify(title: string, body: string): Promise<boolean> {
	const notice = notifyCommand(title, body);
	if (!notice) return false;
	return promisify(execFile)(notice.command, [...notice.args], { timeout: 10_000, windowsHide: true, env: { ...process.env, ...notice.env } }).then(() => true, () => false);
}
