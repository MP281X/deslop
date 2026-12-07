import {Array, Boolean, DateTime, Function, Layer, Option, Order, Schema, Stream, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'
import type {View} from 'effect/ui'

import {chooseToolbar} from '@deslop/components/model'
import type {ToolbarAction} from '@deslop/components/model'
import {blockingFailure, isDeniedCause} from '@deslop/runtime/client/live-stream'
import {observeRead, readState, selection, shellApp, slide} from '@deslop/runtime/client/shell'
import type {AppScreen} from '@deslop/runtime/client/shell'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {DateTimeUtcFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import {
	Action,
	ReadPaste,
	Run,
	Settle,
	StashReads,
	StashRoute,
	activated,
	clipboardCaptures,
	dropped,
	homeOf,
	rangeOf,
	tagOf
} from './reads.ts'

import {
	Message,
	Model,
	changeSearch,
	failedOf,
	feedOf,
	initialModel,
	noteRow,
	readShare,
	readingCount,
	tagMatches,
	valueOf
} from '#home/screen.ts'
import {NoteId, TagName} from '#notes/contract.ts'
import {captureId, openTarget} from '#notes/shared.ts'
import {tagPage} from '#rules/screen.ts'

type Step = Component.Step<Model, Message, never>

const isTag = StashRoute.isAnyOf(['Tag'])

// The tag whose page the detail pane shows: the one chosen, else the one the feed changed last, else the newest note's, so the open Duo's second screen is never empty.
function shownTag(model: Model) {
	return (
		tagOf(model.route) ??
		Array.match(valueOf(model.feed), {
			onEmpty: () =>
				pipe(
					valueOf(model.notes),
					Array.findFirst(note => Array.isReadonlyArrayNonEmpty(note.tags)),
					Option.flatMap(note => Array.head(note.tags)),
					Option.getOrUndefined
				),
			onNonEmpty: changes =>
				Array.max(
					changes,
					Order.mapInput(DateTime.Order, change => change.createdAt)
				).tag
		})
	)
}

// A different tag's page starts unread, with no citation open.
function showing(model: Model, next: Model) {
	if (shownTag(next) === shownTag(model)) return next
	return {...next, citing: undefined, page: AsyncResult.initial()} satisfies Model
}

function start($: Step, action: Action) {
	if ($.model.pending) return $.model
	return $.evolve({pending: true, problem: undefined}).run(
		Command.map(Run.make({action}), problem => Message.Settled({action, problem}))
	)
}

function settle($: Step) {
	return $.run(Command.map(Settle.make({}), refused => Message.Refused({refused})))
}

const Screen = Component.define({
	message: Message,
	model: Model,
	name: 'Stash',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: StashRoute})
}).make({
	init: $ => $.set(initialModel($.props.route)),
	parts: (p, model) => {
		const now = p.props.now
		const range = rangeOf(model.route)
		const notes = valueOf(model.notes)
		const query = String.trim(model.search.text)
		const tag = tagOf(model.route)
		const shown = shownTag(model)
		const notFound = StashRoute.isAnyOf(['NotFound'])(model.route)
		const loading = AsyncResult.isInitial(model.notes)
		// A read the page stands on that failed with nothing to show: the notes, and the feed on the home or the rules on a tag's page.
		const failed = Option.contains(
			readState([
				model.notes,
				...Boolean.match(tag === undefined, {onFalse: () => [model.page], onTrue: () => [model.feed]})
			]),
			'failed'
		)
		return {
			// A rule's citation lists the notes it cites, or hides them again.
			cite: p.part((el, event: string, key: string) => el.on(event, Message.Cite({key}))),
			clearSearch: p.part((el, event: string) => el.on(event, Message.ClearSearch())),
			// The page the detail pane shows, the chosen tag's or the newest, and whether its reads failed with nothing to show.
			detail: Option.getOrUndefined(
				Option.map(Option.fromUndefinedOr(shown), found => ({
					...tagPage(AsyncResult.value(model.page), notes, found, now, model.citing, model.focus),
					failed: Option.contains(readState([model.notes, model.page]), 'failed')
				}))
			),
			failed,
			home: {
				failed: Array.map(failedOf(notes), note => noteRow(note, now)),
				feed: feedOf(valueOf(model.feed), range, now),
				feedLoading: AsyncResult.isInitial(model.feed),
				loading,
				notes,
				range,
				// Unknown while the notes are read or failed to be, so the ring stays empty rather than claiming all of them.
				read: Boolean.match(loading || failed, {onFalse: () => readShare(notes), onTrue: Function.constant(0)}),
				reading: readingCount(notes),
				refused: model.refused,
				results: Boolean.match(String.isEmpty(query), {
					onFalse: () => ({
						failed: Option.contains(readState([model.search.result]), 'failed'),
						loading: AsyncResult.isInitial(model.search.result),
						rows: Array.map(valueOf(model.search.result), note => noteRow(note, now)),
						tags: tagMatches(notes, query)
					}),
					onTrue: Function.constUndefined
				})
			},
			now,
			// A note opens its original post.
			openNote: p.part((el, event: string, id: string) =>
				el.on(event, () =>
					pipe(
						notes,
						Array.findFirst(note => note.id === id),
						Option.flatMap(openTarget),
						Option.map(url => Message.Run({action: Action.cases.OpenLink.make({url})})),
						Option.getOrUndefined
					)
				)
			),
			// A tag opens its page, at the rule `focus` when a row of the feed names one.
			openTag: p.part((el, event: string, id: string, focus?: {readonly heading: string; readonly rule: string}) =>
				el.on(event, Message.Open({focus, id}))
			),
			paste: p.part((el, event: string) => el.on(event, Message.Paste())),
			pending: model.pending,
			problem: model.problem,
			// A refusal or outage on the account or the notes is what the shell judges; a route that is not one comes first.
			reads: Boolean.match(notFound, {onFalse: () => [model.account, model.notes], onTrue: Array.empty}),
			retryNote: p.part((el, event: string, id: NoteId) =>
				el.on(event, Message.Run({action: Action.cases.Retry.make({id})}))
			),
			retryShare: p.part((el, event: string, id: string) =>
				el.on(event, Message.Run({action: Action.cases.RetryShare.make({id})}))
			),
			routeMissing: notFound,
			searchInput: p.part((el, event: string) =>
				el.on(event, payload => {
					if (Schema.is(Schema.Struct({value: Schema.String}))(payload)) {
						return Message.SearchText({text: payload.value})
					}
					return undefined
				})
			),
			searchText: model.search.text,
			selection: selection(p, {
				back: Message.Back(),
				id: tag,
				open: isTag(model.route),
				select: id => Message.Open({id})
			}),
			stale:
				isSavedRead(model.notes) || (AsyncResult.isFailure(model.notes) && Option.isNone(blockingFailure(model.notes))),
			tag: Option.getOrUndefined(
				Option.map(Option.fromUndefinedOr(tag), found =>
					tagPage(AsyncResult.value(model.page), notes, found, now, model.citing, model.focus)
				)
			),
			toolbar: {
				actions: [{disabled: model.pending, id: 'sign-out', label: 'Sign out'}] satisfies readonly ToolbarAction[],
				choose: p.part(chooseToolbar<Message>(Message.Choose))
			}
		}
	},
	subscriptions: $ => {
		const admitted =
			Option.isSome(AsyncResult.value($.model.account)) &&
			!(AsyncResult.isFailure($.model.account) && isDeniedCause($.model.account.cause))
		const query = String.trim($.model.search.text)
		const tag = shownTag($.model)
		return [
			Router.subscription(StashRoute, $.model.route, route => Message.Route({route})),
			Subscription.make(
				'account',
				observeRead(
					StashReads.useSync(reads => reads.account),
					result => Message.Account({result})
				)
			),
			Subscription.make(
				'notes',
				observeRead(
					StashReads.useSync(reads => reads.notes),
					result => Message.Notes({result})
				)
			),
			admitted &&
				Subscription.make(
					'feed',
					observeRead(
						StashReads.useSync(reads => reads.feed),
						result => Message.Feed({result})
					)
				),
			admitted &&
				tag !== undefined &&
				Subscription.make('page', tag, found =>
					observeRead(
						StashReads.useSync(reads => reads.page(found)),
						result => Message.Page({result, tag: found})
					)
				),
			admitted &&
				String.isNonEmpty(query) &&
				Subscription.make('search', $.model.search.revision, revision =>
					observeRead(
						StashReads.useSync(reads => reads.search(query)),
						result => Message.Search({result, revision})
					)
				),
			admitted &&
				!$.model.pending &&
				Subscription.make(
					'clipboard',
					Stream.map(clipboardCaptures, input => Message.ClipboardAccepted({input}))
				),
			Subscription.make('drop', admitted, available =>
				Stream.map(dropped(available), offer => Message.Dropped({offer}))
			),
			Subscription.make(
				'activation',
				Stream.map(activated, () => Message.Wake())
			)
		]
	},
	update: {
		Account: ($, input) => $.evolve({account: input.result}),
		Back: $ =>
			$.evolve({hasListBehind: false}).run(
				Boolean.match($.model.hasListBehind, {
					onFalse: () => homeOf($.model.route),
					onTrue: () => Command.asNoop(Router.Back.make({}))
				})
			),
		Choose: ($, input) => {
			if (input.id === 'home') return $.evolve({hasListBehind: false}).run(homeOf($.model.route))
			if (!Schema.is(TimeFrame)(input.id)) return $.model
			return $.run(
				Command.asNoop(
					Router.PatchSearch.make({history: 'replace', patch: {range: input.id}, route: $.model.route, scroll: false})
				)
			)
		},
		Cite: ($, input) =>
			$.evolve({
				citing: Boolean.match($.model.citing === input.key, {
					onFalse: Function.constant(input.key),
					onTrue: Function.constUndefined
				})
			}),
		ClearSearch: $ => $.set(changeSearch($.model, '')),
		ClipboardAccepted: ($, input) =>
			start($, Action.cases.Capture.make({id: NoteId.make(captureId()), input: input.input})),
		Dropped: ($, input) => $.run(Command.map(ReadPaste.make({offer: input.offer}), Message.Pasted)),
		Feed: ($, input) => $.set(showing($.model, {...$.model, feed: input.result})),
		Notes: ($, input) => $.set(showing($.model, {...$.model, notes: input.result})),
		Open: ($, input) => {
			if (!Schema.is(TagName)(input.id)) return $.model
			if (tagOf($.model.route) === input.id) return $.evolve({focus: input.focus})
			const route = StashRoute.Tag({params: {tag: input.id}, search: {range: rangeOf($.model.route)}})
			return $.evolve({focus: input.focus, hasListBehind: $.model.hasListBehind || !isTag($.model.route)}).run(
				Command.asNoop(
					Boolean.match(isTag($.model.route), {
						onFalse: () => Router.push(StashRoute, route),
						onTrue: () => Router.replace(StashRoute, route)
					})
				)
			)
		},
		Page: ($, input) => {
			if (shownTag($.model) !== input.tag) return $.model
			return $.evolve({page: input.result})
		},
		Paste: $ => $.run(Command.map(ReadPaste.make({}), Message.Pasted)),
		Pasted: ($, input) => {
			if (input.input === undefined) return $.evolve({problem: input.problem})
			return start($, Action.cases.Capture.make({id: NoteId.make(captureId()), input: input.input}))
		},
		Refused: ($, input) => $.evolve({refused: input.refused}),
		Route: ($, input) => {
			const next = $.set(showing($.model, {...$.model, route: input.route}))
			return slide(next, isTag, $.model.route, input.route)
		},
		Run: ($, input) => start($, input.action),
		Search: ($, input) => {
			if (input.revision !== $.model.search.revision) return $.model
			return $.evolve({search: {...$.model.search, result: input.result}})
		},
		SearchText: ($, input) => $.set(changeSearch($.model, input.text)),
		Settled: ($, input) => {
			const next = $.evolve({pending: false, problem: input.problem})
			if (Action.isAnyOf(['RetryShare'])(input.action)) return settle(next)
			return next
		},
		Wake: settle
	}
})

export type StashScreen = AppScreen<Component.Headless.Parts<typeof Screen>>

const app = shellApp({
	every: '1 minute',
	missing: 'Page not found',
	name: 'Stash',
	props: Schema.Struct({route: StashRoute}),
	screen: Screen,
	workspace: Layer.empty
})

// Sign out is the shell's: the toolbar's choice of it signs out rather than reaching the screen.
export function StashApp<V extends View.Elements, R>(
	elements: View.Vocabulary<V>,
	view: (h: View.WithTags<never, unknown, V>, screen: StashScreen) => View.Content<never, R>
) {
	return app(elements, (h, screen) =>
		view(h, {
			...screen,
			toolbar: {
				...screen.toolbar,
				choose: (el, event, idOf) =>
					screen.accountSignOut.press(
						screen.toolbar.choose(el, event, idOf),
						event,
						payload => !screen.pending && idOf(payload) === 'sign-out'
					)
			}
		})
	)
}
