import {Array, Cause, Option, Schema, String} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'

import type {FieldOptions} from '@deslop/components/components'
import type {Absent, PaneRead, Press, ReadProblem, SheetOptions, ToolbarOptions} from '@deslop/components/model'
import {AuthError} from '@deslop/runtime/shared/auth'

import {CreateItem, Item, ItemsError} from './contract.ts'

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
	Select: {id: Schema.String}
}

export function titleToAdd(draft: Draft) {
	const title = String.trim(draft.title)
	if (draft.pending || !Schema.is(CreateItem.fields.title)(title)) return undefined
	return title
}

export function rowsOf(items: ItemsRead) {
	return Option.getOrElse(AsyncResult.value(items), Array.empty<Item>)
}

export function listItem(item: Item) {
	return {id: item.id, line: item.line, title: item.title}
}

// What the list and detail panes show while the read loads, fails or goes stale.
export function paneRead(screen: {
	readonly listProblem: {readonly state: ReadProblem; readonly text: string} | Absent
	readonly loading: boolean
	readonly retry: Press
}) {
	if (screen.loading) return {state: 'loading'} satisfies PaneRead
	if (screen.listProblem === undefined) return {state: 'ready'} satisfies PaneRead
	return {...screen.listProblem, retry: screen.retry} satisfies PaneRead
}

// What the detail pane shows: the read in flight, the chosen item, a link that leads to no item, or nothing.
type Shown = typeof Shown.Type
export const Shown = Schema.TaggedUnion({Item: {item: Item}, Missing: {}, Nothing: {}, Read: {}})

export function shownDetail(
	screen: {readonly detail: Item | Absent; readonly missing: boolean},
	read: PaneRead
): Shown {
	if (read.state === 'loading' || read.state === 'failed') return Shown.cases.Read.make({})
	if (screen.detail !== undefined) return Shown.cases.Item.make({item: screen.detail})
	if (screen.missing) return Shown.cases.Missing.make({})
	return Shown.cases.Nothing.make({})
}

export function addToolbar(screen: {readonly canAdd: boolean; readonly openAdd: ToolbarOptions['choose']}) {
	return {
		actions: [{disabled: !screen.canAdd, id: 'add', label: 'Add item', symbol: 'plus'}],
		choose: screen.openAdd
	} satisfies ToolbarOptions
}

export function itemHeading(item: Item) {
	return {subtitle: item.line, title: item.title}
}

export function addSheet(screen: {readonly cancelAdd: SheetOptions<never>['dismiss']}, draft: Draft) {
	return {dismiss: screen.cancelAdd, label: 'Add item', open: true, pending: draft.pending}
}

export function problemsOf(draft: Draft) {
	return Option.toArray(Option.fromUndefinedOr(draft.problem))
}

export function titleField(screen: {readonly editTitle: Press}, draft: Draft) {
	return {
		disabled: draft.pending,
		input: screen.editTitle,
		label: 'Title',
		placeholder: 'Item title',
		value: draft.title
	} satisfies FieldOptions
}
