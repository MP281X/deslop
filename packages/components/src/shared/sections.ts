import type {SymbolName} from '#src/shared/model.ts'

// The symbol a pane's own state draws where the app names none, the same on the web and the iPhone: a search that found nothing, a link to something gone, a read that needs the network, a read that failed, all well. Any other empty state draws the symbol of what it would hold.
export const STATE_SYMBOLS = {
	failed: 'exclamationmark.triangle',
	missing: 'questionmark.folder',
	offline: 'wifi.slash',
	ok: 'checkmark.circle',
	search: 'magnifyingglass'
} as const satisfies Record<string, SymbolName>
