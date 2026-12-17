import {Array} from 'effect'
import type {Option} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import type {libraryRow} from './screen.ts'

import {noSaves} from '#home/web.ts'
import {saves} from '#saved/web.ts'

export const NOTES: AppUri = 'ui://stash/notes'

// The saves search_notes found, as the library's Saves table lists them and saying how many of how many when there are more, or the library's own line when there are none.
export function notesView(
	h: WebHost,
	notes: readonly ReturnType<typeof libraryRow>[],
	found: {readonly query: Option.Option<string>; readonly total: number}
) {
	return Array.isReadonlyArrayEmpty(notes) ? noSaves(h, found.query) : saves(h, notes, {total: found.total})
}

export const notesResource = layerMcpView({name: 'Stash notes', tool: 'search_notes', uri: NOTES})
