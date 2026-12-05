import { greet } from "./util.ts";

const names = ["Ann", "Bo", "Cy"];
for (const name of names) {
	console.log(greet(name));
}
