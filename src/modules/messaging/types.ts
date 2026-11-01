export type Service = "slack" | "discord";
export type Chat = {
	readonly id: string;
	readonly name: string;
	readonly unread: number | null;
};
export type Message = {
	readonly id: string;
	readonly sender: string;
	readonly text: string;
	readonly time: string;
};
export interface MessagingApi {
	chats(): Promise<readonly Chat[]>;
	resolve(query: string): Promise<Chat>;
	read(chat: Chat, limit: number): Promise<readonly Message[]>;
	validate(text: string): void;
	post(chat: Chat, text: string): Promise<string>;
	openLink?(query: string): Promise<{ readonly chat: Chat; readonly url: string }>;
	setStatus?(text: string, emoji: string, expires: string): Promise<unknown>;
	clearStatus?(): Promise<unknown>;
	dndInfo?(): Promise<unknown>;
	setDnd?(minutes: number): Promise<unknown>;
	clearDnd?(): Promise<unknown>;
}
export class MessagingError extends Error {
	readonly name = "MessagingError";
	readonly code: string;
	constructor(code: string, message: string) {
		super(message);
		this.code = code;
	}
}
export function unreachable(value: never): never {
	throw new MessagingError("internal", `Unsupported variant: ${String(value)}`);
}
export function selectChat(chats: readonly Chat[], query: string): Chat {
	const exact = chats.filter((chat) => chat.id === query || chat.name === query);
	const matches = exact.length ? exact : chats.filter((chat) => chat.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
	const chat = matches[0];
	if (matches.length !== 1 || !chat) {
		throw new MessagingError("chat", matches.length ? "Several chats match. Use a channel ID from chats." : "Chat not found. Run chats and use a channel ID.");
	}
	return chat;
}
export function unreadFirst(chats: readonly Chat[]): readonly Chat[] {
	return [...chats].sort((a, b) => (b.unread ?? -1) - (a.unread ?? -1));
}
