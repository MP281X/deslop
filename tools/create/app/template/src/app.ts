import {Array, Effect, Function, Layer, Option, Predicate, Schema, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription, UiSchema} from 'effect/ui'

import {chooseRow} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {readState} from '@deslop/runtime/client/shell'
import {isSavedRead, savedNotice} from '@deslop/runtime/client/snapshot'
import {goBack, openItem, selection, slide} from '@deslop/runtime/client/workspace'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {AddItem, AppRoute, isDetail, itemOf, readItems} from './reads.ts'

import {ItemId} from '#items/contract.ts'
import {ADD, Draft, SUBMIT, itemsFields, itemsMessages, rowsOf} from '#items/screen.ts'

const LIST_STATUS = {failed: 'Couldn’t load items', stale: 'Items may be out of date'} as const

export type Model = typeof Model.Type
// The screen's model and messages: each feature's part, and the route's. The shell owns the session, the clock and the retry.
// oxlint-disable-next-line @deslop/lint/schema-class -- the screen's model, which UiStruct.evolve copies as a plain struct
export const Model = Schema.Struct({
	...itemsFields,
	hasListBehind: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
	route: AppRoute
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({...itemsMessages, Back: {}, Route: {route: AppRoute}})

const Screen = Component.define({
	message: Message,
	model: Model,
	name: 'Items',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: AppRoute})
}).make({
	init: $ => Model.make({route: $.props.route}),
	parts: (p, model) => {
		const items = rowsOf(model.items)
		const explicitId = itemOf(model.route)
		const id = Option.orElse(explicitId, () => Option.map(Array.head(items), Struct.get('id')))
		const item = Array.findFirst(items, candidate => Option.contains(id, candidate.id))
		// A saved view says how old it is; an outage or failure says the list may be out of date.
		const listProblem = isSavedRead(model.items)
			? Option.map(savedNotice(model.items), text => ({state: 'stale' as const, text}))
			: Option.map(readState([model.items]), value => ({state: value, text: LIST_STATUS[value]}))
		return {
			add: p.part((el, event: string) => el.on(event, Message.Add(), {preventDefault: 'always'})),
			// Writes need the live list: a saved view or a failed read offers no Add.
			canAdd: AppRoute.isAnyOf(['Home'])(model.route) && AsyncResult.isSuccess(model.items),
			canSubmit:
				AsyncResult.isSuccess(model.items) && Option.exists(model.draft, draft => Option.isSome(Draft.item(draft))),
			cancelAdd: p.part((el, event: string) => el.on(event, Message.CancelAdd())),
			// The list's Add opens the sheet; the iPhone sheet's own Add submits it.
			choose: p.part((el, event: string, idOf: Parameters<ToolbarOptions['choose']>[2]) =>
				el.on(event, payload => {
					if (Option.contains(idOf(payload), ADD)) return Message.OpenAdd()
					if (Option.contains(idOf(payload), SUBMIT)) return Message.Add()
					return undefined
				})
			),
			// The row a native list's selection opens, or none after Back.
			chosen: p.part(
				chooseRow<Message>({back: Message.Back(), open: row => Option.some(Message.Select({id: ItemId.make(row)}))})
			),
			detail: item,
			draft: model.draft,
			editTitle: p.part((el, event: string) =>
				el.on(event, payload => {
					if (Predicate.hasProperty(payload, 'value') && Predicate.isString(payload.value)) {
						return Message.EditTitle({title: payload.value})
					}
					return undefined
				})
			),
			id,
			list: items,
			listProblem,
			loading: AsyncResult.isInitial(model.items),
			// Only a live list confirms an item is gone; a saved or stale one may lack an item added since.
			missing:
				Option.isSome(explicitId) &&
				Option.isNone(item) &&
				AsyncResult.isSuccess(model.items) &&
				!isSavedRead(model.items),
			reads: [model.items],
			routeMissing: AppRoute.isAnyOf(['NotFound'])(model.route),
			selection: selection(p, {
				back: Message.Back(),
				id: explicitId,
				open: isDetail(model.route),
				select: (selected: ItemId) => Message.Select({id: selected})
			})
		}
	},
	subscriptions: $ => [
		Router.subscription(AppRoute, $.model.route, route => Message.Route({route})),
		AppRoute.isAnyOf(['Home'])($.model.route) &&
			Subscription.make(
				'items',
				readItems(
					reads => reads.items,
					result => Message.Items({result})
				)
			)
	],
	update: {
		Add: $ =>
			pipe(
				$.model.draft,
				Option.filter(() => AsyncResult.isSuccess($.model.items)),
				Option.match({
					onNone: () => $.model,
					onSome: draft =>
						Option.match(Draft.item(draft), {
							onNone: () => $.model,
							onSome: item =>
								$.evolve({draft: Option.some(Draft.send(draft))}).run(
									Command.match(AddItem.make({item}), {
										onFailure: error => Message.AddFailed({problem: error.message}),
										onSuccess: Function.constant(Message.Added())
									})
								)
						})
				})
			),
		AddFailed: ($, message) =>
			Option.match($.model.draft, {
				onNone: () => $.model,
				onSome: draft => $.evolve({draft: Option.some(Draft.fail(draft, message.problem))})
			}),
		Added: $ => $.evolve({draft: Option.none()}),
		Back: $ => $.run(goBack($.model, AppRoute.Home({search: {}}), {pane: Option.some('items')})),
		CancelAdd: $ => {
			if (Option.exists($.model.draft, Struct.get('pending'))) return $.model
			return $.evolve({draft: Option.none()})
		},
		EditTitle: ($, message) =>
			pipe(
				$.model.draft,
				Option.filter(draft => !draft.pending),
				Option.match({
					onNone: () => $.model,
					onSome: draft => $.evolve({draft: Option.some(Draft.edit(draft, message.title))})
				})
			),
		Items: ($, message) => $.evolve({items: message.result}),
		OpenAdd: $ => {
			if (
				!AppRoute.isAnyOf(['Home'])($.model.route) ||
				!AsyncResult.isSuccess($.model.items) ||
				Option.isSome($.model.draft)
			) {
				return $.model
			}
			return $.evolve({draft: Option.some(Draft.make({}))})
		},
		Route: ($, message) => {
			const step = slide(
				// Forward from the list into an item puts the list behind it again, as opening one does.
				$.evolve({
					hasListBehind: isDetail(message.route) && ($.model.hasListBehind || !isDetail($.model.route)),
					route: message.route
				}),
				isDetail,
				$.model.route,
				message.route
			)
			// Returning through history restores the old list URL. Keep the row just read selected when the panes reopen.
			if (!$.model.hasListBehind || !AppRoute.isAnyOf(['Home'])(message.route) || isDetail(message.route)) return step
			const item = itemOf($.model.route)
			return step.run(
				Command.asNoop(
					Router.patchSearch(
						AppRoute,
						message.route,
						{item, pane: Option.some('items' as const)},
						{history: 'replace', scroll: false}
					)
				)
			)
		},
		Select: ($, message) => {
			if (!AppRoute.isAnyOf(['Home'])($.model.route)) return $.model
			return $.evolve({hasListBehind: $.model.hasListBehind || !isDetail($.model.route)}).run(
				openItem($.model.route, isDetail, {item: Option.some(message.id), pane: Option.some('item')})
			)
		}
	}
})

export type ItemsScreen = AppScreen<Component.Headless.Parts<typeof Screen>>

export const ItemsApp = shellApp({
	every: '1 minute',
	name: 'template-app',
	props: Schema.Struct({route: AppRoute}),
	screen: Screen,
	workspace: Layer.empty
})
