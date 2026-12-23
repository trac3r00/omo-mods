export interface Order { readonly id: number; readonly key: string; readonly cart: string }

export class Store {
	readonly orders: Order[] = [];

	add(key: string, cart: string): Order {
		const saved = this.orders.find((order) => order.cart === cart);
		if (saved) return saved;
		const order = { id: this.orders.length + 1, key, cart };
		this.orders.push(order);
		return order;
	}
}
