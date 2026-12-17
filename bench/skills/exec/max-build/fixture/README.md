# search-box

`createSearch(fetcher)` keeps the state of a search box: the current query, its results, an error message and a loading flag. The UI calls `query()` on every keystroke and renders `state` after each `subscribe` notification.

Run the tests with `bun test`.
