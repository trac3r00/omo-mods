import type { Order, Store } from "./store.ts";

/** Runs the request on the server. It throws when the connection drops, before or after the server did the work. */
export type Network = (request: () => Order) => Order;

const ATTEMPTS = 3;

export function placeOrder(store: Store, network: Network, click: string, cart: string): Order {
	for (let attempt = 1; ; attempt++) {
		try {
			return network(() => store.add(`${click}-${attempt}`, cart));
		} catch (error) {
			if (attempt === ATTEMPTS) throw error;
		}
	}
}
