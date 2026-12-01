import {sourceOf} from '#notes/shared.ts'

// Paths and queries can carry credentials, so a source span names only the host and kind of source.
export function sourceSpanAttributes(url: URL) {
	return {host: url.hostname, source: sourceOf(url.href)}
}
