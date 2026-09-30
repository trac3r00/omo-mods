// Version ordering for OmO (omo-ai) releases. npm's `beta` dist-tag is not maintained upstream
// (it stayed on 5.1.0 while `latest` moved to 5.1.6), so "the newest OmO" is the highest version
// among the dist-tags, never a fixed tag.

function parse(version) {
	const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(version);
	if (!match) return undefined;
	return { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4]?.split(".") ?? [] };
}

/** Semver precedence: negative when a < b. Unparsable versions sort first. */
export function compareVersions(a, b) {
	const x = parse(a);
	const y = parse(b);
	if (!x || !y) return x ? 1 : y ? -1 : 0;
	for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i];
	if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length;
	for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
		const p = x.pre[i];
		const q = y.pre[i];
		if (p === undefined) return -1;
		if (q === undefined) return 1;
		if (p === q) continue;
		const pn = /^\d+$/.test(p);
		const qn = /^\d+$/.test(q);
		if (pn && qn) return Number(p) - Number(q);
		if (pn !== qn) return pn ? -1 : 1;
		return p < q ? -1 : 1;
	}
	return 0;
}

/** The highest version among npm dist-tags, e.g. { beta: "5.1.0", latest: "5.1.6" } -> "5.1.6". */
export function newestVersion(distTags) {
	const versions = Object.values(distTags ?? {}).filter((version) => typeof version === "string" && parse(version));
	return versions.sort(compareVersions).at(-1);
}

export async function omoDistTags(registry = "https://registry.npmjs.org") {
	const response = await fetch(`${registry.replace(/\/$/, "")}/omo-ai`);
	if (!response.ok) throw new Error(`npm registry answered ${response.status} for omo-ai`);
	const body = await response.json();
	return { distTags: body["dist-tags"] ?? {}, versions: Object.keys(body.versions ?? {}), time: body.time ?? {}, engines: Object.fromEntries(Object.entries(body.versions ?? {}).map(([version, manifest]) => [version, manifest?.dependencies?.["@code-yeongyu/senpi"]])) };
}
