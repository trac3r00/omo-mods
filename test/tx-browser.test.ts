import { expect, test } from "bun:test";
import { browserInventory, type BrowserInventory } from "../src/modules/tx/browser.ts";
import { routeRequest } from "../src/modules/tx/index.ts";
import { composeMessage, type SkillInfo, type TxCatalog } from "../src/modules/tx/route.ts";

const skill = (name: string): SkillInfo => ({ name, description: `${name} skill` });
const BROWSER_SKILLS = ["aside-browser", "ego-browser", "browser"];
const catalog = (...extra: string[]): TxCatalog => ({ skills: [...BROWSER_SKILLS, "max-build", ...extra].map(skill), categories: [], connectors: [] });
const names = (skills: readonly { name: string }[]) => skills.map((s) => s.name);

/** The classifier is the conflict: it picks ego-browser and the omowright skill, each of which claims to be the default. */
const greedy = async () => JSON.stringify({ intent: "browse", skills: [{ name: "ego-browser", mode: null }, { name: "browser", mode: null }, { name: "max-build", mode: null }], tier: "standard", delegation: [], connectors: [], reason: "x" });
const silent = async () => undefined;

const ALL = browserInventory(BROWSER_SKILLS);
const NO_ASIDE: BrowserInventory = browserInventory(BROWSER_SKILLS, { aside: false });
const NO_USER_BROWSER: BrowserInventory = browserInventory(BROWSER_SKILLS, { aside: false, ego: false });

test("with every browser installed, Aside leads and the model's other browser picks are dropped", async () => {
	const route = await routeRequest("open https://example.com/pricing and read the plans", catalog(), greedy, ALL);
	expect(route.browser).toMatchObject({ kind: "browse", choice: "aside", via: "policy" });
	expect(names(route.skills)).toEqual(["aside-browser", "max-build"]);
});

test("an unavailable Aside falls to ego-browser, then the omowright skill, then Bun.WebView", async () => {
	const ask = "browse the docs site and take a screenshot";
	expect((await routeRequest(ask, catalog(), greedy, NO_ASIDE)).browser?.choice).toBe("ego");
	expect((await routeRequest(ask, catalog(), greedy, browserInventory(BROWSER_SKILLS, { aside: false, ego: false }))).browser?.choice).toBe("omowright");
	const bare = browserInventory(["browser"], { aside: false, ego: false });
	expect((await routeRequest(ask, catalog(), greedy, { ...bare, omowright: "unavailable" })).browser?.choice).toBe("webview");
});

test("a browser skill that is not installed is skipped like an unavailable one", async () => {
	const onlyEgo = browserInventory(["ego-browser"]);
	expect((await routeRequest("browse the docs site", catalog(), silent, onlyEgo)).browser?.choice).toBe("ego");
});

test.each([
	["use ego-browser to check https://example.com", "ego"],
	["TX 에고 브라우저로 사이트 열어줘", "ego"],
	["open https://example.com with Aside", "aside"],
	["screenshot the site using the omowright browser", "omowright"],
	["check the page layout in Bun.WebView", "webview"],
])("an explicit choice beats Aside priority: %p", async (text, choice) => {
	const route = await routeRequest(text, catalog(), greedy, ALL);
	expect(route.browser).toMatchObject({ choice, via: "explicit" });
});

test("a typed $skill token is an explicit choice and stays the only skill", async () => {
	const route = await routeRequest("$ego-browser open the dashboard", catalog(), greedy, ALL);
	expect(route.browser).toMatchObject({ choice: "ego", via: "explicit" });
	expect(names(route.skills)).toEqual(["ego-browser"]);
});

test("an explicit browser that is unavailable says so and follows the policy instead", async () => {
	const route = await routeRequest("use ego-browser to open https://example.com", catalog(), silent, browserInventory(BROWSER_SKILLS, { ego: false }));
	expect(route.browser).toMatchObject({ choice: "aside", via: "policy" });
	expect(route.browser?.reason).toContain("ego-browser is unavailable");
});

test("refusing a browser removes it from the chain and from explicit choices", async () => {
	expect((await routeRequest("browse the docs site but don't use Aside", catalog(), silent, ALL)).browser?.choice).toBe("ego");
	expect((await routeRequest("ego-browser 말고 사이트 열어줘", catalog(), silent, ALL)).browser?.choice).toBe("aside");
});

test("signed-in work stays on the user's own browser and never falls back to a headless one", async () => {
	const ask = "log in to github.com with my account and read the notifications";
	expect((await routeRequest(ask, catalog(), greedy, ALL)).browser).toMatchObject({ kind: "signin", choice: "aside" });
	expect((await routeRequest(ask, catalog(), greedy, NO_ASIDE)).browser).toMatchObject({ kind: "signin", choice: "ego" });
	const attached = await routeRequest(ask, catalog(), greedy, NO_USER_BROWSER);
	expect(attached.browser).toMatchObject({ kind: "signin", choice: "omowright" });
	const none = await routeRequest(ask, catalog(), greedy, browserInventory(["aside-browser"], { aside: false }));
	expect(none.browser?.choice).toBeNull();
	expect(composeMessage(ask, none, [])).toContain("ask; do not substitute another browser kind");
	expect(names(none.skills)).not.toContain("browser");
});

test("isolation keeps Aside and ego-browser away from the user's profile", async () => {
	const route = await routeRequest("scrape the pricing page in a fresh profile at https://example.com", catalog(), greedy, ALL);
	expect(route.browser).toMatchObject({ kind: "isolated", choice: "omowright" });
	expect(names(route.skills)).toEqual(["browser", "max-build"]);
	const noSkill = await routeRequest("scrape https://example.com headless", catalog(), silent, browserInventory([], {}));
	expect(noSkill.browser).toMatchObject({ kind: "isolated", choice: "webview" });
});

test("native QA of a local build uses Bun.WebView even when Aside is ready, and falls back to omowright", async () => {
	const ask = "QA the layout of the app at http://localhost:3000 in the browser and screenshot it";
	expect((await routeRequest(ask, catalog(), greedy, ALL)).browser).toMatchObject({ kind: "qa", choice: "webview" });
	expect((await routeRequest(ask, catalog(), greedy, { ...ALL, webview: "unavailable" })).browser).toMatchObject({ kind: "qa", choice: "omowright" });
});

test("requests that are not browser work get no browser decision and keep the model's picks", async () => {
	for (const text of ["fix the login bug in the auth handler", "TX 로그인 버그 고쳐줘", "refactor the parser and run the tests", "explain the aside handoff module"]) {
		const route = await routeRequest(text, catalog(), greedy, ALL);
		expect(route.browser).toBeUndefined();
		expect(names(route.skills)).toEqual(["ego-browser", "browser", "max-build"]);
		expect(composeMessage(text, route, [])).not.toContain("Browser:");
	}
});

test("the brief carries one browser line that overrides the skills' own defaults", async () => {
	const route = await routeRequest("open https://example.com", catalog(), silent, ALL);
	const message = composeMessage("open https://example.com", route, []);
	expect(message.match(/^Browser: .*$/gm)).toEqual(['Browser: use Aside (skill aside-browser): Aside first, then ego-browser, the omowright browser skill and Bun.WebView. Ignore other browser skills\' "prefer me" defaults.']);
});
