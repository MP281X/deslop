import {Array, DateTime, Equal, Layer, Option, Order, Record, Schema, Stream, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'
import type {View} from 'effect/ui'

import {accountMenu, chooseRow, chooseToolbar, signOutChoice} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {READY} from '@deslop/components/panes'
import type {PaneRead} from '@deslop/components/panes'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {observe} from '@deslop/runtime/client/atom'
import {observeRead, observeSearch} from '@deslop/runtime/client/shell'
import {signOutAccount} from '@deslop/runtime/client/sign-out'
import {savedNotice, isSavedRead} from '@deslop/runtime/client/snapshot'
import {selection, slide} from '@deslop/runtime/client/workspace'
import {DateTimeUtcFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import {
	Action,
	ReadPaste,
	Run,
	Settle,
	StashReads,
	StashRoute,
	activated,
	dropped,
	homeOf,
	keptPictures,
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
	shownPictures,
	tagMatches,
	tagOfRowId,
	tagRowId,
	valueOf,
	waitingNotes,
	writing
} from '#home/screen.ts'
import {NoteId} from '#notes/contract.ts'
import type {TagName} from '#notes/contract.ts'
import {RowChoice, admittedToStash, failedNote, rowMessage} from '#notes/screen.ts'
import {captureId, openTarget} from '#notes/shared.ts'
import type {CaptureOffer} from '#notes/shared.ts'
import {ruleSections} from '#rules/screen.ts'

type Step = Component.Step<Model, Message, never>

const isTag = StashRoute.isAnyOf(['Tag'])

const LOADING: PaneRead = {...READY, loading: true}

// Until the feed first answers, the detail has no tag of its own yet: it waits, rather than open on the newest note's tag and leave it when the feed lands.
function feedPending(model: Model) {
	return Option.isNone(tagOf(model.route)) && AsyncResult.isInitial(model.feed) && !isSavedRead(model.notes)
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
		const searching = String.isNonEmpty(query)
		const tag = tagOf(model.route)
		const shown = shownTag(model)
		const notFound = StashRoute.isAnyOf(['NotFound'])(model.route)
		return {
			actionProblem: model.problem,
			askDelete: p.part((el, event: string, id: NoteId) => el.on(event, Message.AskDelete({id}))),
			canCapture: admittedToStash(model.account),
			choosePhoto: p.part((el, event: string, offer: (file: Blob) => CaptureOffer) =>
				el.on(event, payload => {
					if (!Schema.is(Schema.Struct({files: Schema.Tuple([Schema.instanceOf(Blob)])}))(payload)) {
						return undefined
					}
					return Message.Dropped({offer: offer(Array.headNonEmpty(payload.files))})
				})
			),
			// The row a native list's selection opens, or none after Back.
			chosen: p.part(
				chooseRow<Message>({
					back: Message.Back(),
					open: id => Option.map(tagOfRowId(id), found => Message.Open({tag: found}))
				})
			),
			confirmDelete: p.part((el, event: string, id: NoteId) => el.on(event, Message.ConfirmDelete({id}))),
			deleting: model.deleting,
			// The tag the detail shows, the chosen one or the newest, with its rules over the range.
			detail: Option.map(shown, found => ({
				...ruleSections(AsyncResult.value(model.page), valueOf(model.feed), notes, found, range, p.props.now),
				tag: found
			})),
			dismissDelete: p.part((el, event: string) => el.on(event, Message.DismissDelete())),
			// OK on the alert that says why an action failed.
			dismissProblem: p.part((el, event: string) => el.on(event, Message.DismissedProblem())),
			// The home's lists are built only while the field is empty, and the search's only while it holds text.
			home: {
				failed: searching ? [] : Array.map(failedOf(notes), note => failedNote(note, p.props.now)),
				notes,
				range,
				reading: searching ? [] : Array.map(organizingOf(notes), note => noteRow(note, p.props.now)),
				recent: searching ? [] : Array.map(recentOf(notes), note => noteRow(note, p.props.now)),
				refused: searching ? [] : Array.map(model.refused, shareRow),
				results: searching
					? Option.some({
							failed: AsyncResult.isFailure(model.search.result),
							loading: AsyncResult.isInitial(model.search.result),
							rows: Array.map(valueOf(model.search.result), note => noteRow(note, p.props.now)),
							tags: tagMatches(notes, query)
						})
					: Option.none(),
				// Every tag with its symbol, the busiest first.
				tags: valueOf(model.tags)
			},
			notesRead: paneOf(model.notes),
			now: p.props.now,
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
			pending: writing(model),
			reads: notFound ? Array.empty() : [model.account, model.notes],
			retryNote: p.part((el, event: string, id: NoteId) =>
				el.on(event, Message.Run({action: Action.cases.Retry.make({id})}))
			),
			routeMissing: notFound,
			rowChoice: p.part(chooseToolbar(RowChoice, chosen => rowMessage(chosen.id))),
			saved: Option.getOrUndefined(savedNotice(model.notes)),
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
			shownRead: feedPending(model) && Option.isNone(paneOf(model.notes).problem) ? LOADING : paneOf(model.notes),
			signOutAccount: signOutAccount({account: model.account, saved: model.savedSignOut}),
			// The file this device keeps for a row's picture, by the picture's key.
			thumbnail: (key: string) => Record.get(model.thumbnails, key),
			toolbarChoose: p.part(chooseToolbar(TimeFrame, Message.Choose)),
			// The notes whose rows wait on a write.
			waiting: waitingNotes(model),
			// Each ended write, for its haptic.
			writes: model.writes
		}
	},
	subscriptions: $ => {
		const admitted = admittedToStash($.model.account)
		const query = String.trim($.model.search.text)
		const tag = shownTag($.model)
		const pictures = shownPictures($.model, tag)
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
				'savedSignOut',
				Stream.unwrap(StashReads.useSync(reads => observe(reads.savedSignOut, value => Message.SavedSignOut({value}))))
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
					observeSearch(
						StashReads.useSync(reads => reads.search(query)),
						result => Message.Search({result, revision})
					)
				),
			Subscription.make('drop', admitted, available =>
				Stream.map(dropped({available}), offer => Message.Dropped({offer}))
			),
			Subscription.make(
				'activation',
				Stream.map(activated, () => Message.Wake())
			),
			// The shown rows' pictures, asked for again whenever the rows change; a kept one answers at once.
			Subscription.make('pictures', pictures.key, () =>
				Stream.map(keptPictures(pictures.shown), kept => Message.Thumbnail(kept))
			),
			// Shares Stash has not taken, or whose first upload may be lost, are looked at each minute until it does; one it refused for good waits to be deleted.
			Array.some($.model.refused, share => Option.isNone(share.refusal)) &&
				Subscription.make(
					'resend',
					Stream.map(Stream.tick('1 minute'), () => Message.Wake())
				)
		]
	},
	update: {
		Account: ($, input) => $.evolve({account: input.result}),
		AskDelete: ($, input) => $.evolve({deleting: Option.some(input.id)}),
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
		ConfirmDelete: ($, input) =>
			Option.contains($.model.deleting, input.id)
				? start($.evolve({deleting: Option.none()}), Action.cases.Remove.make({id: input.id}))
				: $.model,
		DismissDelete: $ => $.evolve({deleting: Option.none()}),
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
		SavedSignOut: ($, input) => $.evolve({savedSignOut: input.value}),
		Search: ($, input) => {
			if (input.revision !== $.model.search.revision) return $.model
			return $.evolve({search: {...$.model.search, result: input.result}})
		},
		SearchText: ($, input) => $.set(changeSearch($.model, input.text)),
		Settled: ($, input) => $.set(settle($.model, input.action, input.problem)),
		Tags: ($, input) => $.evolve({tags: input.result}),
		Thumbnail: ($, input) => $.evolve({thumbnails: {...$.model.thumbnails, [input.key]: input.file}}),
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
