import {Array} from 'effect'
import type {Option} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import type {libraryRow} from './screen.ts'

import {noNotes} from '#home/web.ts'
import {notesTable} from '#saved/web.ts'

export const NOTES_VIEW: AppUri = 'ui://stash/notes'

// The notes search_notes found, as the home's rows list them, read-only, saying how many of how many when there are more, or the home's own line when there are none.
export function notesView(
	h: WebHost,
	notes: readonly ReturnType<typeof libraryRow>[],
	found: {readonly query: Option.Option<string>; readonly total: number}
) {
	return Array.isReadonlyArrayEmpty(notes) ? noNotes(h, found.query) : notesTable(h, notes, {total: found.total})
}

export const notesResource = layerMcpView({name: 'Stash notes', tool: 'search_notes', uri: NOTES_VIEW})
