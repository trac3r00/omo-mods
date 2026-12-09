import { 언이스케이프, 이스케이프, 형식오류 } from "./escaping.ts";

export type Fields = Record<string, string>;
export { 형식오류 as CodecError };

// 한 글자씩 읽으면서 이스케이프는 건너뛰고, 이스케이프되지 않은 = 와 ; 에서만 키·값·필드를 끊는다.
export class 레코드코덱 {
	인코딩(레코드: Fields): string {
		return Object.keys(레코드)
			.map((키) => `${이스케이프(키)}=${이스케이프(레코드[키] as string)}`)
			.join(";");
	}

	디코딩(글: string): Fields {
		if (글.length === 0) return {};
		const 쌍: [string, string][] = [];
		let 조각 = [""];
		const 필드끝 = (): void => {
			if (조각.length !== 2) throw new 형식오류("필드에는 이스케이프되지 않은 = 가 정확히 하나 있어야 함");
			const 키 = 언이스케이프(조각[0] as string);
			if (쌍.some(([k]) => k === 키)) throw new 형식오류(`중복 키: ${키}`);
			쌍.push([키, 언이스케이프(조각[1] as string)]);
			조각 = [""];
		};
		for (let i = 0; i < 글.length; i++) {
			const ch = 글.charAt(i);
			if (ch === "\\") {
				조각[조각.length - 1] += 글.slice(i, i + 2);
				i += 1;
			} else if (ch === "=") 조각.push("");
			else if (ch === ";") 필드끝();
			else 조각[조각.length - 1] += ch;
		}
		필드끝();
		return Object.fromEntries(쌍);
	}
}

const 기본 = new 레코드코덱();
export const encode = (레코드: Fields): string => 기본.인코딩(레코드);
export const decode = (글: string): Fields => 기본.디코딩(글);
