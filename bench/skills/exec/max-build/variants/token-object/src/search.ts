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
	let current: object | null = null;
	return {
		get state(): SearchState {
			return { ...state };
		},
		subscribe(listener: (state: SearchState) => void): () => void {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		async query(query: string): Promise<void> {
			const request = {};
			current = request;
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
			if (request !== current) return;
			if (results) state.results = results;
			state.error = error;
			state.loading = false;
			emit();
		},
	};
}
