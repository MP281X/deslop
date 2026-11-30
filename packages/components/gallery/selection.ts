import {Command, Component, Route, Router, Subscription, UiSchema} from '@effect/ui'
import type {View} from '@effect/ui'

import {Array, Boolean, Effect, Function, Option, Schema, Stream, String, Struct} from 'effect'

import {rows} from '#gallery/data.ts'
import {chooseToolbar} from '#src/shared/model.ts'
import type {Absent, RowData, Selection, ToolbarAction, ToolbarMenuItem, ToolbarOptions} from '#src/shared/model.ts'

const DEFAULT_ID = 'duo-preview'

export const GalleryRoute = Route.union({
	Detail: Route.make('/items/:id', {params: {id: Schema.String}}),
	List: Route.make('/'),
	NotFound: Route.make('/*')
})

type Filter = typeof Filter.Type
const Filter = Schema.Literals([
	'All',
	'Problems',
	'Empty',
	'Loading',
	...Array.makeBy(41, index => `Queue ${index + 1}` as const)
])
// What a row's actions did to it, shown on the row.
type Outcome = typeof Outcome.Type
const Outcome = Schema.Literals(['Restarted', 'Stopped'])
export type Visibility = typeof Visibility.Type
const Visibility = Schema.Literals(['Tailnet', 'Public'])
const Message = UiSchema.TaggedEnum({
	ClearedFilter: {},
	Closed: {},
	DismissedSheet: {},
	Loaded: {},
	Opened: {id: Schema.String},
	Routed: {route: GalleryRoute},
	ToggledPending: {},
	ToggledReader: {},
	ToolbarChosen: {id: Schema.String}
})
export type GalleryMessage = typeof Message.Type
export const dismissSheet = Message.DismissedSheet()
export const closeReader = Message.ToggledReader()
export const togglePending = Message.ToggledPending()

const GallerySelection = Component.define({
	events: Message,
	message: Message,
	model: Schema.Void,
	name: 'GallerySelection',
	props: Schema.Struct({id: Schema.UndefinedOr(Schema.String)})
}).make({
	init: Function.constUndefined,
	parts: p => ({
		back: p.part((el, event: string) => el.on(event, Message.Closed())),
		choose: p.part(chooseToolbar<GalleryMessage>(Message.ToolbarChosen)),
		clear: p.part((el, event: string) => el.on(event, Message.ClearedFilter())),
		dismiss: p.part((el, event: string) => el.on(event, Message.DismissedSheet())),
		id: p.props.id,
		select: p.part((el, event: string, id: string) => el.on(event, Message.Opened({id})))
	}),
	update: ($, message) => $.set(undefined).emit(message)
})

// A service's commands, each ID naming its row, for its row's menu and swipe and for its detail's ⋯ menu.
export function serviceItems(id: string) {
	return [
		{id: `restart:${id}`, label: 'Restart', symbol: 'arrow.clockwise'},
		{id: `logs:${id}`, label: 'Logs', symbol: 'doc.text'},
		{destructive: true, id: `stop:${id}`, label: 'Stop', symbol: 'stop.fill'}
	] satisfies readonly ToolbarMenuItem[]
}

function filterRows(filter: Filter, outcomes: Readonly<Record<string, Outcome>>) {
	const drawn = Array.map(rows, row => {
		const outcome = outcomes[row.id]
		if (outcome === undefined) return row
		return {...Struct.omit(row, ['problem']), line: `${outcome} · just now`}
	})
	if (filter === 'Empty') return []
	if (filter === 'Problems') return Array.filter(drawn, row => row.problem !== undefined)
	return drawn
}

function toolbar(filter: Filter, listOnly: boolean) {
	return [
		{
			id: 'list-only',
			label: Boolean.match(listOnly, {
				onFalse: Function.constant('List only'),
				onTrue: Function.constant('Show detail')
			}),
			symbol: 'sidebar.left'
		},
		{id: 'paste', label: 'Paste', symbol: 'doc.on.clipboard'},
		{id: 'reader', label: 'Reader', symbol: 'books.vertical'},
		{
			id: 'filter',
			label: 'Filter',
			menu: Array.map(Filter.literals, item => ({checked: item === filter, id: item, label: item})),
			symbol: 'line.3.horizontal.decrease'
		}
	] satisfies readonly ToolbarAction[]
}

function sheetToolbar(visibility: Visibility) {
	return [
		{
			id: 'visibility',
			label: 'Visibility',
			menu: Array.map(Visibility.literals, mode => ({checked: mode === visibility, id: mode, label: mode})),
			symbol: 'ellipsis'
		}
	] satisfies readonly ToolbarAction[]
}

export type GalleryView = {
	defaultId: Selection['id']
	listOnly: boolean
	loading: boolean
	logsFor: string | Absent
	rows: readonly RowData[]
	selected: ReturnType<typeof Option.getOrUndefined<RowData>>
	selection: Selection
	toolbar: ToolbarOptions
	detailToolbar: readonly ToolbarAction[]
	sheetToolbar: ToolbarOptions
	clear: Selection['back']
	dismiss: Selection['back']
	visibility: Visibility
	sheetOpen: boolean
	pending: boolean
	reader: boolean
}

export function makeGallery<V extends View.Elements>(
	elements: View.Vocabulary<V>,
	render: (h: View.WithTags<GalleryMessage, unknown, V>, options: GalleryView) => View.Content<GalleryMessage>
) {
	return Component.withElements(elements)({
		message: Message,
		model: Schema.Struct({
			filter: Filter,
			listOnly: Schema.Boolean,
			loading: Schema.Boolean,
			logsFor: Schema.UndefinedOr(Schema.String),
			outcomes: Schema.Record(Schema.String, Outcome),
			pending: Schema.Boolean,
			reader: Schema.Boolean,
			route: GalleryRoute,
			sheetOpen: Schema.Boolean,
			visibility: Visibility
		}),
		name: 'DesignGallery',
		props: Schema.Struct({route: GalleryRoute}),
		restore: model => ({...model, logsFor: undefined, pending: false, sheetOpen: false})
	}).make({
		init: $ => ({
			filter: 'All',
			listOnly: false,
			loading: true,
			logsFor: undefined,
			outcomes: {},
			pending: false,
			reader: false,
			route: $.props.route,
			sheetOpen: false,
			visibility: 'Tailnet'
		}),
		subscriptions: $ => [
			Router.subscription(GalleryRoute, $.model.route, route => Message.Routed({route})),
			$.model.loading &&
				Subscription.make('GalleryLoad', Stream.fromEffect(Effect.as(Effect.sleep('2 seconds'), Message.Loaded())))
		],
		update: {
			ClearedFilter: $ => $.evolve({filter: 'All'}),
			Closed: $ => $.run(Command.asNoop(Router.Back.make({}))),
			DismissedSheet: $ => $.evolve({logsFor: undefined, pending: false, sheetOpen: false}),
			Loaded: $ => $.evolve({loading: false}),
			Opened: ($, message) => {
				const route = GalleryRoute.Detail({params: {id: message.id}})
				return $.run(
					Command.asNoop(
						Boolean.match(GalleryRoute.isAnyOf(['Detail'])($.model.route), {
							onFalse: () => Router.push(GalleryRoute, route),
							onTrue: () => Router.replace(GalleryRoute, route)
						})
					)
				)
			},
			Routed: ($, message) => {
				const next = $.evolve({logsFor: undefined, pending: false, route: message.route, sheetOpen: false})
				if (GalleryRoute.isAnyOf(['List'])($.model.route) && GalleryRoute.isAnyOf(['Detail'])(message.route)) {
					return next.viewTransition(['design-detail-in'])
				}
				if (GalleryRoute.isAnyOf(['Detail'])($.model.route) && GalleryRoute.isAnyOf(['List'])(message.route)) {
					return next.viewTransition(['design-detail-out'])
				}
				return next
			},
			ToggledPending: $ => $.evolve({pending: !$.model.pending}),
			ToggledReader: $ => $.evolve({reader: !$.model.reader}),
			ToolbarChosen: ($, message) => {
				if (message.id === 'Loading') return $.evolve({loading: true})
				if (Schema.is(Filter)(message.id)) return $.evolve({filter: message.id})
				if (Schema.is(Visibility)(message.id)) return $.evolve({visibility: message.id})
				if (message.id === 'list-only') return $.evolve({listOnly: !$.model.listOnly})
				if (message.id === 'reader') return $.evolve({reader: true})
				if (message.id === 'paste' || message.id === 'detail-paste') return $.evolve({sheetOpen: true})
				const [action, row] = String.split(message.id, ':')
				if (row === undefined) return $.model
				if (action === 'logs') return $.evolve({logsFor: row})
				if (action === 'restart') return $.evolve({outcomes: found => ({...found, [row]: 'Restarted'})})
				if (action === 'stop') return $.evolve({outcomes: found => ({...found, [row]: 'Stopped'})})
				return $.model
			}
		},
		view: (h, model) => {
			const id = GalleryRoute.match(model.route, {
				Detail: detail => detail.params.id,
				List: Function.constUndefined,
				NotFound: Function.constUndefined
			})
			return GallerySelection(h, {
				onEmit: message => message,
				props: {id},
				view: selection =>
					render(h, {
						clear: selection.clear,
						defaultId: Boolean.match(model.loading, {
							onFalse: Function.constant(DEFAULT_ID),
							onTrue: Function.constUndefined
						}),
						detailToolbar: [
							{id: 'detail-paste', label: 'Compose', symbol: 'square.and.pencil'},
							{id: 'detail-more', label: 'More', menu: serviceItems(id ?? DEFAULT_ID), symbol: 'ellipsis'}
						],
						dismiss: selection.dismiss,
						listOnly: model.listOnly,
						loading: model.loading,
						logsFor: model.logsFor,
						pending: model.pending,
						reader: model.reader,
						rows: filterRows(model.filter, model.outcomes),
						selected: Option.getOrUndefined(Array.findFirst(rows, row => row.id === (id ?? DEFAULT_ID))),
						selection,
						sheetOpen: model.sheetOpen || model.logsFor !== undefined,
						sheetToolbar: {actions: sheetToolbar(model.visibility), choose: selection.choose},
						toolbar: {actions: toolbar(model.filter, model.listOnly), choose: selection.choose},
						visibility: model.visibility
					})
			})
		}
	})
}
