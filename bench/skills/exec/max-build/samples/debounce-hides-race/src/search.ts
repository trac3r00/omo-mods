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
	let timer: ReturnType<typeof setTimeout> | undefined;
	return {
		get state(): SearchState {
			return { ...state };
		},
		subscribe(listener: (state: SearchState) => void): () => void {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		async query(query: string): Promise<void> {
			clearTimeout(timer);
			await new Promise<void>((resolve) => {
				timer = setTimeout(resolve, 300);
			});
			state.query = query;
			state.loading = true;
			state.error = null;
			emit();
			try {
				state.results = await fetcher(query);
			} catch (error) {
				state.error = error instanceof Error ? error.message : String(error);
			}
			state.loading = false;
			emit();
		},
	};
}
