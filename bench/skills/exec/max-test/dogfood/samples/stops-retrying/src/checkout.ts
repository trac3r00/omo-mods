import type { Order, Store } from "./store.ts";

export type Network = (request: () => Order) => Order;

export function placeOrder(store: Store, network: Network, click: string, cart: string): Order {
	return network(() => store.add(click, cart));
}
