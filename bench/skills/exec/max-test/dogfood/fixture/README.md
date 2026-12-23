# corner-shop

`placeOrder(store, network, click, cart)` sends an order and tries again when the connection drops, at most three
times. One click on **Order** is one order, however often it is sent. A customer may order the same cart again with a
new click. `store.add(key, cart)` returns the order already saved under a key instead of saving a second one.

Run the tests with `bun test`.
