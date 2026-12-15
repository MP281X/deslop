import {Effect, Function, Schema, Struct} from 'effect'

import type {View} from 'effect/ui'
import {Html, HtmlServer} from 'effect/ui/html'

import type {WebHost} from './page.ts'

// Public pages and MCP fragments need the markup alone, with no hydration state.
export function renderDocument(name: string, view: (h: WebHost) => View.Content<never>) {
	const content = Html.component({message: Schema.Never, model: Schema.Null, name}).make({
		init: Function.constNull,
		update: Function.constNull,
		view
	})
	return Effect.map(HtmlServer.renderToHtml(content, {}, {static: true}), Struct.get('html'))
}
