import {Array, Cause, Effect, Option, Schema, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'

import {Control, accountMenu, signOutChoice} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import type {ReadState} from '@deslop/runtime/client/shell'
import {AuthError} from '@deslop/runtime/shared/auth'

import type {ItemsScreen} from '#app'

import {CreateItem, Item, ItemId, ItemsError} from './contract.ts'

export type ItemsRead = typeof ItemsRead.Type
export const ItemsRead = AsyncResult.Schema({
	error: Schema.Union([
		AuthError,
		ItemsError,
		RpcClientError.RpcClientError,
		Schema.declare(Cause.isNoSuchElementError)
	]),
	success: Schema.Array(Item)
})

// The Add sheet's title as typed, whether it is sending, and why the last send failed.
export class Draft extends Schema.Class<Draft, {readonly brand: unique symbol}>('template-app/Draft')({
	pending: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
	problem: Schema.OptionFromUndefinedOr(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	title: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed('')))
}) {
	static edit(draft: Draft, title: string) {
		return Draft.make(Struct.assign(draft, {problem: Option.none(), title}))
	}

	static send(draft: Draft) {
		return Draft.make(Struct.assign(draft, {pending: true, problem: Option.none()}))
	}

	static fail(draft: Draft, problem: string) {
		return Draft.make(Struct.assign(draft, {pending: false, problem: Option.some(problem)}))
	}

	// The item the draft submits, decoded once: none while it is still sending or its title is blank.
	static item(draft: Draft) {
		if (draft.pending) return Option.none<CreateItem>()
		return Schema.decodeOption(CreateItem)({title: draft.title})
	}
}
export const itemsFields = {
	draft: Schema.OptionFromUndefinedOr(Draft).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	items: ItemsRead.pipe(Schema.withConstructorDefault(Effect.succeed(AsyncResult.initial())))
}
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
		Option.map(Struct.get('text'))
	)
}

// What the detail pane shows: the read in flight, the chosen item, a link that leads to no item, or nothing.
export type Shown = typeof Shown.Type
export const Shown = Schema.TaggedUnion({Item: {item: Item}, Missing: {}, Nothing: {}, Read: {}})

export function shownDetail(
	screen: {readonly detail: Option.Option<Item>; readonly list: readonly Item[]; readonly missing: boolean},
	read: PaneRead
): Shown {
	if (!PaneRead.is('Ready')(read)) return Shown.cases.Read.make({})
	return Option.match(screen.detail, {
		// A list with rows always shows one, so no item beside it is a link a saved or stale copy cannot yet confirm: it waits rather than saying the list is empty.
		onNone: () => {
			if (screen.missing) return Shown.cases.Missing.make({})
			return Array.isReadonlyArrayNonEmpty(screen.list) ? Shown.cases.Read.make({}) : Shown.cases.Nothing.make({})
		},
		onSome: item => Shown.cases.Item.make({item})
	})
}

// The list's Add, and the Add that submits the sheet on the iPhone.
export const ADD = 'add'
// What Add says on its button, its dialog and its sheet.
export const ADD_ITEM = 'Add item'
export const SUBMIT = 'submit'

export function addToolbar(screen: ItemsScreen) {
	return {
		actions: [
			Control.cases.Command.make({
				disabled: !screen.canAdd,
				id: ADD,
				label: ADD_ITEM,
				primary: true,
				symbol: Option.some('plus')
			}),
			...accountMenu({
				account: screen.accountSignOut.account,
				app: 'template-app',
				pending: screen.accountSignOut.pending || Option.exists(screen.draft, Struct.get('pending'))
			})
		],
		choose: signOutChoice(screen.choose, screen.accountSignOut.pressWhen)
	} satisfies ToolbarOptions
}
