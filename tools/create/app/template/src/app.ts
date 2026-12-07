import {Array, Function, Layer, Option, Predicate, Schema} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription, UiSchema} from 'effect/ui'

import type {ToolbarOptions} from '@deslop/components/model'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {readState} from '@deslop/runtime/client/shell'
import {goBack, listBehind, openItem, selection, slide} from '@deslop/runtime/client/workspace'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {AddItem, AppRoute, isDetail, itemOf, readItems} from './reads.ts'

import {itemsFields, itemsMessages, listItem, rowsOf, titleToAdd} from '#items/screen.ts'

const LIST_STATUS = {failed: 'Couldn’t load items', stale: 'Items may be out of date'} as const

// The screen's model and messages: each feature's part, and the route's. The shell owns the session, the clock and the retry.
type Model = typeof Model.Type
const Model = Schema.Struct({...itemsFields, hasListBehind: Schema.Boolean, route: AppRoute})

const Message = UiSchema.TaggedEnum({...itemsMessages, Back: {}, Route: {route: AppRoute}})

const Screen = Component.define({
	message: Message,
	model: Model,
	name: 'Items',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: AppRoute})
}).make({
	init: $ => ({draft: undefined, hasListBehind: false, items: AsyncResult.initial(), route: $.props.route}),
	parts: (p, model) => {
		const items = rowsOf(model.items)
		const explicitId = itemOf(model.route)
		const id = explicitId ?? Option.getOrUndefined(Option.map(Array.head(items), item => item.id))
		const item = Array.findFirst(items, candidate => candidate.id === id)
		const state = readState([model.items])
		return {
			add: p.part((el, event: string) => el.on(event, Message.Add(), {preventDefault: 'always'})),
			canAdd: AppRoute.isAnyOf(['Home'])(model.route) && AsyncResult.isSuccess(model.items),
			canSubmit:
				model.draft !== undefined && AsyncResult.isSuccess(model.items) && titleToAdd(model.draft) !== undefined,
			cancelAdd: p.part((el, event: string) => el.on(event, Message.CancelAdd())),
			detail: Option.getOrUndefined(item),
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
			list: Array.map(items, listItem),
			listProblem: Option.getOrUndefined(Option.map(state, value => ({state: value, text: LIST_STATUS[value]}))),
			loading: AsyncResult.isInitial(model.items),
			missing: explicitId !== undefined && Option.isNone(item),
			openAdd: p.part((el, event: string, idOf: Parameters<ToolbarOptions['choose']>[2]) =>
				el.on(event, payload => {
					if (idOf(payload) === 'add') return Message.OpenAdd()
					return undefined
				})
			),
			reads: [model.items],
			routeMissing: AppRoute.isAnyOf(['NotFound'])(model.route),
			selection: selection(p, {
				back: Message.Back(),
				id: Option.fromUndefinedOr(explicitId),
				open: isDetail(model.route),
				select: selected => Message.Select({id: selected})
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
		Add: $ => {
			if ($.model.draft === undefined || !AsyncResult.isSuccess($.model.items)) return $.model
			const title = titleToAdd($.model.draft)
			if (title === undefined) return $.model
			return $.evolve({draft: {...$.model.draft, pending: true, problem: undefined}}).run(
				Command.match(AddItem.make({title}), {
					onFailure: error => Message.AddFailed({problem: error.message}),
					onSuccess: Function.constant(Message.Added())
				})
			)
		},
		AddFailed: ($, message) => {
			if ($.model.draft === undefined) return $.model
			return $.evolve({draft: {...$.model.draft, pending: false, problem: message.problem}})
		},
		Added: $ => $.evolve({draft: undefined}),
		Back: $ => $.run(goBack($.model, AppRoute.Home({search: {}}), {pane: 'items'})),
		CancelAdd: $ => {
			if ($.model.draft?.pending === true) return $.model
			return $.evolve({draft: undefined})
		},
		EditTitle: ($, message) => {
			if ($.model.draft === undefined || $.model.draft.pending) return $.model
			return $.evolve({draft: {...$.model.draft, problem: undefined, title: message.title}})
		},
		Items: ($, message) => $.evolve({items: message.result}),
		OpenAdd: $ => {
			if (
				!AppRoute.isAnyOf(['Home'])($.model.route) ||
				!AsyncResult.isSuccess($.model.items) ||
				$.model.draft !== undefined
			) {
				return $.model
			}
			return $.evolve({draft: {pending: false, problem: undefined, title: ''}})
		},
		Route: ($, message) =>
			slide(
				$.evolve({hasListBehind: isDetail(message.route) && $.model.hasListBehind, route: message.route}),
				isDetail,
				$.model.route,
				message.route
			),
		Select: ($, message) => {
			if (!AppRoute.isAnyOf(['Home'])($.model.route)) return $.model
			return $.evolve({hasListBehind: listBehind($.model, isDetail)}).run(
				openItem($.model.route, isDetail, {item: message.id, pane: 'item'})
			)
		}
	}
})

export type ItemsScreen = AppScreen<Component.Headless.Parts<typeof Screen>>

export const ItemsApp = shellApp({
	every: '1 minute',
	missing: 'Item not found',
	name: 'template-app',
	props: Schema.Struct({route: AppRoute}),
	screen: Screen,
	workspace: Layer.empty
})
