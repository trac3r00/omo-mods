const 쓰기: Record<string, string> = { "\\": "\\\\", ";": "\\;", "=": "\\=", "\n": "\\n", "\r": "\\r", "\t": "\\t" };
const 읽기: Record<string, string> = { "\\": "\\", ";": ";", "=": "=", n: "\n", r: "\r", t: "\t" };

export class 형식오류 extends SyntaxError {}

export function 이스케이프(글: string): string {
	return 글.replace(/[\\;=\x00-\x1f]/g, (ch) => 쓰기[ch] ?? `\\x${ch.charCodeAt(0).toString(16).padStart(2, "0")}`);
}

export function 언이스케이프(글: string): string {
	let 결과 = "";
	for (let i = 0; i < 글.length; i++) {
		const ch = 글.charAt(i);
		if (ch !== "\\") {
			결과 += ch;
			continue;
		}
		if (i + 1 >= 글.length) throw new 형식오류("끝에 홀로 남은 백슬래시");
		const 다음 = 글.charAt(i + 1);
		if (다음 === "x") {
			const hex = 글.slice(i + 2, i + 4);
			if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw new 형식오류(`잘못된 \\x 이스케이프: ${hex}`);
			결과 += String.fromCharCode(Number.parseInt(hex, 16));
			i += 3;
		} else {
			const 원래 = 읽기[다음];
			if (원래 === undefined) throw new 형식오류(`알 수 없는 이스케이프: \\${다음}`);
			결과 += 원래;
			i += 1;
		}
	}
	return 결과;
}
