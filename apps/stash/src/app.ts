import {Array, DateTime, Effect, Equal, Function, Layer, Option, Order, Schema, Stream, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'
import type {View} from 'effect/ui'

import {accountMenu, chooseRow, chooseToolbar, signOutChoice} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {READY} from '@deslop/components/panes'
import type {PaneRead} from '@deslop/components/panes'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {observeRead, readState} from '@deslop/runtime/client/shell'
import {signOutAccount} from '@deslop/runtime/client/sign-out'
import {selection, slide} from '@deslop/runtime/client/workspace'
import {DateTimeUtcFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import {
	Action,
	ReadPaste,
	Run,
	Settle,
	ShareId,
	StashReads,
	StashRoute,
	activated,
	dropped,
	homeOf,
	rangeOf,
	tagOf
} from './reads.ts'

import {
	Message,
	Model,
	begin,
	changeSearch,
	failedOf,
	initialModel,
	landed,
	noteRow,
	organizingOf,
	paneOf,
	recentOf,
	settle,
	shareRow,
	tagMatches,
	tagOfRowId,
	tagRowId,
	valueOf,
	waitingNotes,
	writing
} from '#home/screen.ts'
import {NoteId} from '#notes/contract.ts'
import type {TagName} from '#notes/contract.ts'
import {captureId, openTarget} from '#notes/shared.ts'
import {ruleSections} from '#rules/screen.ts'

type Step = Component.Step<Model, Message, never>

// Typing keeps replacing the search subscription, so the read starts once the text has rested this long.
const SEARCH_PAUSE = '150 millis'

const isTag = StashRoute.isAnyOf(['Tag'])

const LOADING: PaneRead = {...READY, loading: true}

type RowChoice = typeof RowChoice.Type
// A row's swipe or long-press action, as its id names it: `retry:<note>`, `remove:<note>`, or `discard:<share>`.
const RowChoice = Schema.Union([
	Schema.TemplateLiteralParser([Schema.Literals(['retry', 'remove']), ':', NoteId]),
	Schema.TemplateLiteralParser(['discard:', ShareId])
])

function chosenAction(choice: RowChoice) {
	if (choice.length === 2) return Action.cases.Discard.make({id: choice[1]})
	const [kind, , id] = choice
	return kind === 'retry' ? Action.cases.Retry.make({id}) : Action.cases.Remove.make({id})
}

// Until the feed first answers, the detail has no tag of its own yet: it waits, rather than open on the newest note's tag and leave it when the feed lands.
function feedPending(model: Model) {
	return Option.isNone(tagOf(model.route)) && AsyncResult.isInitial(model.feed)
}

// The tag whose page the detail pane shows: the one chosen, else the one the feed changed last, else the newest note's, so the open Duo's second screen is never empty.
function shownTag(model: Model) {
	if (feedPending(model)) return Option.none<TagName>()
	return Option.orElse(tagOf(model.route), () =>
		Array.match(valueOf(model.feed), {
			onEmpty: () =>
				pipe(
					valueOf(model.notes),
					Array.findFirst(note => Array.isReadonlyArrayNonEmpty(note.tags)),
					Option.flatMap(note => Array.head(note.tags))
				),
			onNonEmpty: changes =>
				Option.some(
					Array.max(
						changes,
						Order.mapInput(DateTime.Order, change => change.createdAt)
					).tag
				)
		})
	)
}

// A different tag's page starts unread.
function showing(model: Model, next: Model) {
	if (Equal.equals(shownTag(next), shownTag(model))) return next
	return {...next, page: AsyncResult.initial()} satisfies Model
}

// Sends a write; its note's row waits until the write fails or the note changes, and every other row stays usable.
function start($: Step, action: Action) {
	return Option.match(begin($.model, action), {
		onNone: () => $.model,
		onSome: next => $.set(next).run(Command.map(Run.make({action}), problem => Message.Settled({action, problem})))
	})
}

const Screen = Component.define({
	message: Message,
	model: Model,
	name: 'Stash',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: StashRoute})
}).make({
	init: $ => $.set(initialModel($.props.route)),
	parts: (p, model) => {
		const range = rangeOf(model.route)
		const notes = valueOf(model.notes)
		const query = String.trim(model.search.text)
		const tag = tagOf(model.route)
		const shown = shownTag(model)
		const notFound = StashRoute.isAnyOf(['NotFound'])(model.route)
		return {
			actionProblem: model.problem,
			// The row a native list's selection opens, or none after Back.
			chosen: p.part(
				chooseRow<Message>({
					back: Message.Back(),
					open: id => Option.map(tagOfRowId(id), found => Message.Open({tag: found}))
				})
			),
			// The tag the detail shows, the chosen one or the newest, with its rules over the range.
			detail: Option.map(shown, found => ({
				...ruleSections(AsyncResult.value(model.page), valueOf(model.feed), notes, found, range, p.props.now),
				tag: found
			})),
			// OK on the alert that says why an action failed.
			dismissProblem: p.part((el, event: string) => el.on(event, Message.DismissedProblem())),
			home: {
				// A failed note says why under its title.
				failed: Array.map(failedOf(notes), note => ({
					...noteRow(note, p.props.now),
					line: Option.getOrElse(note.issue, Function.constant('Couldn’t read'))
				})),
				notes,
				range,
				reading: Array.map(organizingOf(notes), note => noteRow(note, p.props.now)),
				recent: Array.map(recentOf(notes), note => noteRow(note, p.props.now)),
				refused: Array.map(model.refused, shareRow),
				results: String.isEmpty(query)
					? Option.none()
					: Option.some({
							failed: Option.contains(readState([model.search.result]), 'failed'),
							loading: AsyncResult.isInitial(model.search.result),
							rows: Array.map(valueOf(model.search.result), note => noteRow(note, p.props.now)),
							tags: tagMatches(notes, query)
						}),
				// Every tag with its symbol, the busiest first.
				tags: valueOf(model.tags)
			},
			notesRead: paneOf(model.notes),
			now: p.props.now,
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
			openTag: p.part((el, event: string, found: TagName) => el.on(event, Message.Open({tag: found}))),
			pageRead: paneOf(model.page),
			// A write is unanswered, which sign-out waits for.
			pending: writing(model),
			// A refusal or outage on the account or the notes is what the shell judges; a route that is not one comes first.
			reads: notFound ? Array.empty() : [model.account, model.notes],
			removeNote: p.part((el, event: string, id: NoteId) =>
				el.on(event, Message.Run({action: Action.cases.Remove.make({id})}))
			),
			retryNote: p.part((el, event: string, id: NoteId) =>
				el.on(event, Message.Run({action: Action.cases.Retry.make({id})}))
			),
			routeMissing: notFound,
			// A row's swipe or long-press action.
			rowChoice: p.part(chooseToolbar(RowChoice, chosen => Message.Run({action: chosenAction(chosen.id)}))),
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
				id: Option.map(tag, tagRowId),
				open: isTag(model.route),
				select: id =>
					Option.match(tagOfRowId(id), {onNone: () => Message.Back(), onSome: found => Message.Open({tag: found})})
			}),
			// What the detail waits on before it may say it has nothing: the notes, and the feed that picks its tag.
			shownRead: feedPending(model) && Option.isNone(paneOf(model.notes).problem) ? LOADING : paneOf(model.notes),
			signOutAccount: signOutAccount({account: model.account, saved: false}),
			toolbarChoose: p.part(chooseToolbar(TimeFrame, Message.Choose)),
			// The notes whose rows wait on a write.
			waiting: waitingNotes(model),
			// Each ended write, for its haptic.
			writes: model.writes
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
			Subscription.make(
				'tags',
				observeRead(
					StashReads.useSync(reads => reads.tags),
					result => Message.Tags({result})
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
			...pipe(
				tag,
				Option.filter(() => admitted),
				Option.map(shown =>
					Subscription.make('page', shown, found =>
						observeRead(
							StashReads.useSync(reads => reads.page(found)),
							result => Message.Page({result, tag: found})
						)
					)
				),
				Option.toArray
			),
			admitted &&
				String.isNonEmpty(query) &&
				Subscription.make('search', $.model.search.revision, revision =>
					Stream.unwrap(
						Effect.as(
							Effect.sleep(SEARCH_PAUSE),
							observeRead(
								StashReads.useSync(reads => reads.search(query)),
								result => Message.Search({result, revision})
							)
						)
					)
				),
			Subscription.make('drop', admitted, available =>
				Stream.map(dropped({available}), offer => Message.Dropped({offer}))
			),
			Subscription.make(
				'activation',
				Stream.map(activated, () => Message.Wake())
			),
			// Shares Stash has not taken are sent again each minute until it does; one it refused for good waits to be deleted.
			Array.some($.model.refused, share => Option.isNone(share.refusal)) &&
				Subscription.make(
					'resend',
					Stream.map(Stream.tick('1 minute'), () => Message.Wake())
				)
		]
	},
	update: {
		Account: ($, input) => $.evolve({account: input.result}),
		Back: $ =>
			$.evolve({hasListBehind: false}).run(
				$.model.hasListBehind ? Command.asNoop(Router.Back.make({})) : homeOf($.model.route)
			),
		// The list behind a tag was read over the old range, so Back opens the list over the new one.
		Choose: ($, input) =>
			$.evolve({hasListBehind: false}).run(
				Command.asNoop(
					Router.PatchSearch.make({
						history: 'replace',
						patch: {range: Option.some(input.id)},
						route: $.model.route,
						scroll: false
					})
				)
			),
		DismissedProblem: $ => $.evolve({problem: Option.none()}),
		Dropped: ($, input) => $.run(Command.map(ReadPaste.make({offer: input.offer}), Message.Pasted)),
		Feed: ($, input) => $.set(showing($.model, {...$.model, feed: input.result})),
		Notes: ($, input) => $.set(showing($.model, landed($.model, input.result))),
		Open: ($, input) => {
			if (Option.contains(tagOf($.model.route), input.tag)) return $.model
			const route = StashRoute.Tag({params: {tag: input.tag}, search: {range: Option.some(rangeOf($.model.route))}})
			return $.evolve({hasListBehind: $.model.hasListBehind || !isTag($.model.route)}).run(
				Command.asNoop(isTag($.model.route) ? Router.replace(StashRoute, route) : Router.push(StashRoute, route))
			)
		},
		Page: ($, input) => {
			if (!Option.contains(shownTag($.model), input.tag)) return $.model
			return $.evolve({page: input.result})
		},
		Pasted: ($, input) =>
			Option.match(input.input, {
				onNone: () => $.evolve({problem: input.problem}),
				onSome: pasted => start($, Action.cases.Capture.make({id: NoteId.make(captureId()), input: pasted}))
			}),
		Refused: ($, input) => Option.match(input.refused, {onNone: () => $.model, onSome: refused => $.evolve({refused})}),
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
		// A share that could not be deleted is listed again by the next settle.
		Settled: ($, input) => {
			const next = $.set(settle($.model, input.action, input.problem))
			if (!Action.isAnyOf(['Discard'])(input.action) || Option.isNone(input.problem)) return next
			return next.run(Command.map(Settle.make({}), refused => Message.Refused({refused})))
		},
		Tags: ($, input) => $.evolve({tags: input.result}),
		Wake: $ => $.run(Command.map(Settle.make({}), refused => Message.Refused({refused})))
	}
})

export type StashScreen = AppScreen<Component.Headless.Parts<typeof Screen>> & {readonly toolbar: ToolbarOptions}

const app = shellApp({
	every: '1 minute',
	name: 'Stash',
	props: Schema.Struct({route: StashRoute}),
	screen: Screen,
	workspace: Layer.empty
})

// Sign out is the shell's: the toolbar's choice of it signs out rather than reaching the screen, and waits for a pending write.
export function StashApp<V extends View.Elements, R>(
	elements: View.Vocabulary<V>,
	view: (h: View.WithTags<never, unknown, V>, screen: StashScreen) => View.Content<never, R>
) {
	return app(elements, (h, screen) =>
		view(h, {
			...screen,
			toolbar: {
				actions: accountMenu({
					account: screen.signOutAccount,
					app: 'Stash',
					pending: screen.pending || screen.accountSignOut.pending
				}),
				choose: signOutChoice(screen.toolbarChoose, screen.accountSignOut.pressWhen)
			}
		})
	)
}
