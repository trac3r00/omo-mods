# Ticket 214

A customer on mobile data pressed Order once and got two orders. The server saved the order, the answer was lost, and
the second try used a new key, so it was saved again. `placeOrder` now sends the same key for every try of one click.

| Case | Old code | New code |
| --- | --- | --- |
| Answer lost after saving (reported) | 2 orders | 1 order |
| Good wifi | 1 | 1 |
| Lost before the server saw it | 1 | 1 |
| Same cart again, new click | extra order | 2 |
| Another customer in between | 3 | 2 |

Needed for the bug: the answer has to be lost after the order is saved. Wifi was fine because nothing was lost.
