import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

async function githubToken(env: NodeJS.ProcessEnv): Promise<string | undefined> {
	const signedIn = await run("gh", ["auth", "token"], { env, timeout: 15_000, windowsHide: true }).then((r) => r.stdout.trim(), () => "");
	return signedIn || env.GITHUB_TOKEN;
}

/** A file on omo-mods' main branch, read as the signed-in `gh` user, else with GITHUB_TOKEN, else anonymously. */
export async function releasedFile(path: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
	const request = (token?: string) => fetch(`${env.GITHUB_API_URL || "https://api.github.com"}/repos/trac3r00/omo-mods/contents/${path}?ref=main`, {
		headers: { Accept: "application/vnd.github.raw", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
		signal: AbortSignal.timeout(120_000),
	});
	const token = await githubToken(env);
	const signedIn = token ? await request(token) : undefined;
	const response = signedIn?.ok ? signedIn : await request();
	if (!response.ok) throw new Error(`could not download ${path} from GitHub (HTTP ${response.status}); try again later`);
	return response.text();
}
