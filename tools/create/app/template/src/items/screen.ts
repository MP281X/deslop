import {Array, Cause, Option, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'

import {Control} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import type {ReadState} from '@deslop/runtime/client/shell'
import {AuthError} from '@deslop/runtime/shared/auth'

import {CreateItem, Item, ItemId, ItemsError} from './contract.ts'

const ItemsRead = AsyncResult.Schema({
	error: Schema.Union([
		AuthError,
		ItemsError,
		RpcClientError.RpcClientError,
		Schema.declare(Cause.isNoSuchElementError)
	]),
	success: Schema.Array(Item)
})
export type ItemsRead = typeof ItemsRead.Type

export type Draft = typeof Draft.Type
const Draft = Schema.Struct({
	pending: Schema.Boolean,
	problem: Schema.OptionFromUndefinedOr(Schema.String),
	title: Schema.String
})
export const itemsFields = {draft: Schema.OptionFromUndefinedOr(Draft), items: ItemsRead}
export const itemsMessages = {
	Add: {},
	AddFailed: {problem: Schema.String},
	Added: {},
	CancelAdd: {},
	EditTitle: {title: Schema.String},
	Items: {result: ItemsRead},
	OpenAdd: {},
	Select: {id: ItemId}
}

export function titleToAdd(draft: Draft) {
	const title = String.trim(draft.title)
	if (draft.pending || !Schema.is(CreateItem.fields.title)(title)) return Option.none<string>()
	return Option.some(title)
}

export function rowsOf(items: ItemsRead) {
	return Option.getOrElse(AsyncResult.value(items), Array.empty<Item>)
}

export type ListProblem = Option.Option<{readonly state: ReadState; readonly text: string}>

// What the list and detail panes show while the read loads or fails; a failed refresh keeps the items shown, under its stale line.
export function paneRead(screen: {readonly listProblem: ListProblem; readonly loading: boolean}) {
	return pipe(
		screen.listProblem,
		Option.filter(problem => problem.state === 'failed'),
		Option.match({
			onNone: () => (screen.loading ? LOADING : READY),
			onSome: problem => PaneRead.Failed({message: problem.text, retry: true})
		})
	)
}

// The key of the line a failed refresh puts above the list, beside Retry. No item has its id.
export const STALE = 'stale'

export function staleLine(screen: {readonly listProblem: ListProblem}) {
	return pipe(
		screen.listProblem,
		Option.filter(problem => problem.state === 'stale'),
		Option.map(problem => problem.text)
	)
}

// What the detail pane shows: the read in flight, the chosen item, a link that leads to no item, or nothing.
type Shown = typeof Shown.Type
export const Shown = Schema.TaggedUnion({Item: {item: Item}, Missing: {}, Nothing: {}, Read: {}})

export function shownDetail(
	screen: {readonly detail: Option.Option<Item>; readonly missing: boolean},
	read: PaneRead
): Shown {
	if (!PaneRead.is('Ready')(read)) return Shown.cases.Read.make({})
	return Option.match(screen.detail, {
		onNone: () => (screen.missing ? Shown.cases.Missing.make({}) : Shown.cases.Nothing.make({})),
		onSome: item => Shown.cases.Item.make({item})
	})
}

// The list's Add, and the Add that submits the sheet on the iPhone.
export const ADD = 'add'
export const SUBMIT = 'submit'

export function addToolbar(screen: {readonly canAdd: boolean; readonly choose: ToolbarOptions['choose']}) {
	return {
		actions: [
			Control.cases.Command.make({
				disabled: !screen.canAdd,
				id: ADD,
				label: 'Add item',
				primary: true,
				symbol: Option.some('plus')
			})
		],
		choose: screen.choose
	} satisfies ToolbarOptions
}
