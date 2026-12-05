/** 408, 429 and every 5xx are worth another try; everything else is final. */
export function isRetryableStatus(status: number): boolean {
	return status === 408 || status === 429 || status >= 500;
}
