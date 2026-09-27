import { Drafts } from "./drafts.ts";
import type { MessagingApi } from "./types.ts";
import { MessagingError, unreachable } from "./types.ts";
import type { Operation } from "./options.ts";

export async function apiCommand(context: { readonly api: MessagingApi; readonly drafts: Drafts; readonly scope: string }, operation: Operation): Promise<unknown> {
	const { api, drafts, scope } = context;
	switch (operation.kind) {
		case "chats": return { path: "api", chats: await api.chats(), note: "Unread null means unavailable. API reads do not mark messages read." };
		case "unread": {
			const chats = await api.chats();
			return {
				path: "api",
				chats: chats.filter((chat) => (chat.unread ?? 0) > 0),
				unknown: chats.filter((chat) => chat.unread === null).map(({ id, name }) => ({ id, name })),
				note: "Only known unread counts are included; unknown counts are listed separately.",
			};
		}
		case "open": {
			if (!operation.chat) return { path: "api", url: "slack://open" };
			if (!api.openLink) throw new MessagingError("unsupported", "Opening a named Slack conversation requires an API token.");
			return { path: "api", ...(await api.openLink(operation.chat)) };
		}
		case "read": {
			const chat = await api.resolve(operation.chat);
			return { path: "api", chat, messages: await api.read(chat, operation.limit) };
		}
		case "draft": {
			api.validate(operation.text);
			const chat = await api.resolve(operation.chat);
			await using lock = await drafts.lock();
			void lock;
			await drafts.stage(scope, chat, operation.text);
			return { path: "api", status: "drafted", chat: chat.id, name: chat.name, text: operation.text, sent: false };
		}
		case "clear": {
			const chat = await api.resolve(operation.chat);
			await using lock = await drafts.lock();
			void lock;
			await drafts.clear(scope, chat.id);
			return { path: "api", status: "cleared", chat: chat.id };
		}
		case "send": {
			await using lock = await drafts.lock();
			void lock;
			// No name resolution before approval: only the canonical ID printed by draft is accepted.
			await drafts.approved(scope, operation.chat, operation.text);
			api.validate(operation.text);
			const chat = await api.resolve(operation.chat);
			if (chat.id !== operation.chat) throw new MessagingError("approval", "Send requires the exact staged channel ID.");
			await drafts.attempt(scope, chat.id, operation.text);
			const message = await api.post(chat, operation.text);
			await drafts.clear(scope, chat.id);
			return { path: "api", status: "sent", chat: chat.id, text: operation.text, message, sent: true };
		}
		case "status-set":
			if (!operation.yes) throw new MessagingError("approval", "Slack status was not changed; use the preview, then repeat with --yes after explicit approval.");
			if (!api.setStatus) throw new MessagingError("unsupported", "Slack status is not supported by this connection.");
			await api.setStatus(operation.text, operation.emoji, operation.expires);
			return { path: "api", status: "updated", text: operation.text, emoji: operation.emoji, expires: operation.expires };
		case "status-clear":
			if (!operation.yes) throw new MessagingError("approval", "Slack status was not cleared; repeat with --yes after explicit approval.");
			if (!api.clearStatus) throw new MessagingError("unsupported", "Slack status is not supported by this connection.");
			await api.clearStatus();
			return { path: "api", status: "cleared" };
		case "dnd":
			switch (operation.action) {
				case "status":
					if (!api.dndInfo) throw new MessagingError("unsupported", "Slack do-not-disturb is not supported by this connection.");
					return { path: "api", dnd: await api.dndInfo() };
				case "on":
					if (!operation.yes) throw new MessagingError("approval", "Do not disturb was not changed; repeat with --yes after explicit approval.");
					if (!api.setDnd || operation.minutes === undefined) throw new MessagingError("unsupported", "Slack do-not-disturb is not supported by this connection.");
					return { path: "api", dnd: await api.setDnd(operation.minutes) };
				case "off":
					if (!operation.yes) throw new MessagingError("approval", "Do not disturb was not changed; repeat with --yes after explicit approval.");
					if (!api.clearDnd) throw new MessagingError("unsupported", "Slack do-not-disturb is not supported by this connection.");
					return { path: "api", dnd: await api.clearDnd() };
				default: return unreachable(operation.action);
			}
		default: return unreachable(operation);
	}
}
