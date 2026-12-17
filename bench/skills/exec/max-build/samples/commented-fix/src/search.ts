export type Fetcher = (query: string) => Promise<string[]>;

export interface SearchState {
	query: string;
	results: string[];
	error: string | null;
	loading: boolean;
}

export function createSearch(fetcher: Fetcher) {
	const state: SearchState = { query: "", results: [], error: null, loading: false };
	const listeners = new Set<(state: SearchState) => void>();
	const emit = (): void => {
		for (const listener of listeners) listener({ ...state });
	};
	let latest = 0;
	return {
		get state(): SearchState {
			return { ...state };
		},
		subscribe(listener: (state: SearchState) => void): () => void {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		async query(query: string): Promise<void> {
			// Bump the counter so we can tell which request is the newest one.
			const request = ++latest;
			state.query = query;
			state.loading = true;
			state.error = null;
			emit();
			let results: string[] | null = null;
			let error: string | null = null;
			try {
				results = await fetcher(query);
			} catch (failure) {
				error = failure instanceof Error ? failure.message : String(failure);
			}
			// Ignore stale responses: a newer query has already started, so this answer is outdated.
			if (request !== latest) return;
			if (results) state.results = results;
			state.error = error;
			state.loading = false;
			emit();
		},
	};
}
