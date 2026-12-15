import {Array, Layer, Option, Schema, Stream, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'
import type {Mount, View} from 'effect/ui'

import {pageKeys} from '@deslop/components/keys'
import {accountMenu, chooseRow, chooseToolbar, signOutChoice} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {observe} from '@deslop/runtime/client/atom'
import {observeRead, observeSearch} from '@deslop/runtime/client/shell'
import {signOutAccount} from '@deslop/runtime/client/sign-out'
import {isSavedRead, savedNotice} from '@deslop/runtime/client/snapshot'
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
	articleOf,
	dropped,
	rangeOf,
	tagOf
} from './reads.ts'

import {
	Message,
	Model,
	SavesView,
	SearchField,
	availablePicture,
	begin,
	changeSearch,
	fetchedPicture,
	initialModel,
	keptFile,
	landed,
	loadPicture,
	paneOf,
	retryPictures,
	shareRow,
	tagMatches,
	tagRowId,
	valueOf,
	waitingNotes,
	writing
} from '#home/screen.ts'
import {NoteId} from '#notes/contract.ts'
import type {TagName} from '#notes/contract.ts'
import {RowChoice, admittedToStash, daysOf, libraryRow, rowMessage} from '#notes/screen.ts'
import {captureId, openTarget} from '#notes/shared.ts'
import type {CaptureOffer} from '#notes/shared.ts'
import {ruleSections} from '#rules/screen.ts'
import {
	back,
	isDetail,
	openArticle,
	reading,
	selected,
	settled,
	showing,
	shownArticle,
	shownRead,
	shownTag
} from '#saved/screen.ts'

type Step = Component.Step<Model, Message, never>

// Sends a write; its note's row waits until the write fails or the note changes, and every other row stays usable.
function start($: Step, action: Action) {
	return Option.match(begin($.model, action), {
		onNone: () => $.model,
		onSome: next => $.set(next).run(Command.map(Run.make({action}), answer => Message.Settled({action, ...answer})))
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
			...reading(model, p.props.now),
			actionProblem: model.problem,
			askDelete: p.part((el, event: string, id: NoteId) => el.on(event, Message.AskDelete({id}))),
			canCapture: admittedToStash(model.account) && AsyncResult.isSuccess(model.notes),
			choosePhoto: p.part((el, event: string, offer: (file: Blob) => CaptureOffer) =>
				el.on(event, payload => {
					if (!Schema.is(Schema.Struct({files: Schema.Tuple([Schema.instanceOf(Blob)])}))(payload)) {
						return undefined
					}
					return Message.Dropped({offer: offer(Array.headNonEmpty(payload.files))})
				})
			),
			// The row a native list's selection opens, or none after Back.
			chosen: p.part(chooseRow<Message>({back: Message.Back(), open: selected})),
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
				days: searching ? [] : daysOf(notes, p.props.now),
				deleting: pipe(
					notes,
					Array.findFirst(note => Option.contains(model.deleting, note.id)),
					Option.map(note => libraryRow(note, p.props.now))
				),
				notes,
				range,
				refused: searching ? [] : Array.map(model.refused, shareRow),
				results: searching
					? Option.some({
							failed: AsyncResult.isFailure(model.search.result),
							loading: AsyncResult.isInitial(model.search.result),
							rows: Array.map(valueOf(model.search.result), note => libraryRow(note, p.props.now)),
							tags: tagMatches(notes, query)
						})
					: Option.none(),
				// Every tag with its symbol, the busiest first.
				tags: valueOf(model.tags)
			},
			loadPicture: p.part((el, event: string, key: string) => el.on(event, Message.LoadPicture({key}))),
			notesRead: paneOf(model.notes),
			now: p.props.now,
			openArticle: p.part((el, event: string, id: NoteId) => el.on(event, Message.OpenArticle({id}))),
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
			// The file this device keeps for a row's picture, by the picture's key.
			picture: (note: Parameters<typeof availablePicture>[1]) => availablePicture(model.thumbnails, note),
			pictureFailed: p.part((el, event: string, key: string) =>
				el.on(event, Message.Thumbnail({file: Option.none(), key}))
			),
			reads: notFound ? Array.empty() : [model.account, model.notes],
			retryNote: p.part((el, event: string, id: NoteId) =>
				el.on(event, Message.Run({action: Action.cases.Retry.make({id})}))
			),
			routeMissing: notFound,
			rowChoice: p.part(chooseToolbar(RowChoice, chosen => rowMessage(chosen.id))),
			saved: Option.getOrUndefined(savedNotice(model.notes)),
			searchField: p.part((el, layout: Mount.Issued<Message, never, unknown, never>) =>
				el.ref(SearchField.ref).onMount(layout)
			),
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
				id: pipe(
					tag,
					Option.map(tagRowId),
					Option.orElse(() => Option.map(articleOf(model.route), id => `save:${id}`))
				),
				open: isDetail(model.route),
				select: id => Option.getOrElse(selected(id), Message.Back)
			}),
			shownRead: shownRead(model),
			signOutAccount: signOutAccount({account: model.account, saved: model.savedSignOut}),
			thumbnail: (key: string) => keptFile(model.thumbnails, key),
			toolbarChoose: p.part(chooseToolbar(TimeFrame, Message.Choose)),
			// Rows or pictures, which the web's header switches between.
			view: model.view,
			viewChoose: p.part(chooseToolbar(SavesView, input => Message.ShowAs({view: input.id}))),
			// The notes whose rows wait on a write.
			waiting: waitingNotes(model),
			// Each ended write, for its haptic.
			writes: model.writes
		}
	},
	subscriptions: $ => {
		const admitted = admittedToStash($.model.account)
		// A saved copy is read before Auth answers and while it cannot be reached, so the feed, pages and articles it kept open offline.
		const readable = admitted || isSavedRead($.model.notes)
		const query = String.trim($.model.search.text)
		const tag = shownTag($.model)
		// The web draws the search over saved notes or a search in progress, and Back while a tag or save is open.
		const searchable = Array.isReadonlyArrayNonEmpty(valueOf($.model.notes)) || String.isNonEmpty(query)

		return [
			pageKeys<Message>({
				'/': searchable && $.model.searchVisible ? Option.some(Message.PressedSearch()) : Option.none(),
				Escape: isDetail($.model.route) ? Option.some(Message.Back()) : Option.none()
			}),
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
			readable &&
				Subscription.make(
					'feed',
					observeRead(
						StashReads.useSync(reads => reads.feed),
						result => Message.Feed({result})
					)
				),
			...pipe(
				shownArticle($.model),
				Option.filter(() => readable),
				Option.map(id =>
					Subscription.make('article', id, found =>
						observeRead(
							StashReads.useSync(reads => reads.article(found)),
							result => Message.Article({id: found, result})
						)
					)
				),
				Option.toArray
			),
			...pipe(
				tag,
				Option.filter(() => readable),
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
		Article: ($, input) =>
			Option.contains(shownArticle($.model), input.id) ? $.evolve({article: input.result}) : $.model,
		AskDelete: ($, input) => $.evolve({deleting: Option.some(input.id)}),
		Back: back,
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
		LoadPicture: loadPicture,
		Notes: ($, input) => $.set(showing($.model, landed($.model, input.result))),
		Open: ($, input) => {
			if (Option.contains(tagOf($.model.route), input.tag)) return $.model
			const route = StashRoute.Tag({params: {tag: input.tag}, search: {range: Option.some(rangeOf($.model.route))}})
			return $.evolve({hasListBehind: $.model.hasListBehind || !isDetail($.model.route)}).run(
				Command.asNoop(isDetail($.model.route) ? Router.replace(StashRoute, route) : Router.push(StashRoute, route))
			)
		},
		OpenArticle: ($, input) => openArticle($, input.id),
		Page: ($, input) => {
			if (!Option.contains(shownTag($.model), input.tag)) return $.model
			return $.evolve({page: input.result})
		},
		Pasted: ($, input) =>
			Option.match(input.input, {
				onNone: () => $.evolve({problem: input.problem}),
				onSome: pasted => start($, Action.cases.Capture.make({id: NoteId.make(captureId()), input: pasted}))
			}),
		PressedSearch: $ => $.run(SearchField.focus),
		Refused: ($, input) => Option.match(input.refused, {onNone: () => $.model, onSome: refused => $.evolve({refused})}),
		Route: ($, input) => {
			const next = $.set(
				showing($.model, {
					...$.model,
					capturing: Option.none(),
					duplicate: Option.filter($.model.duplicate, id => Option.contains(articleOf(input.route), id)),
					route: input.route
				})
			)
			return slide(next, isDetail, $.model.route, input.route)
		},
		Run: ($, input) => start($, input.action),
		SavedSignOut: ($, input) => $.evolve({savedSignOut: input.value}),
		Search: ($, input) => {
			if (input.revision !== $.model.search.revision) return $.model
			return $.evolve({search: {...$.model.search, result: input.result}})
		},
		SearchText: ($, input) => $.set(changeSearch($.model, input.text)),
		SearchVisible: ($, input) =>
			input.visible === $.model.searchVisible ? $.model : $.evolve({searchVisible: input.visible}),
		Settled: settled,
		ShowAs: ($, input) => $.evolve({view: input.view}),
		Tags: ($, input) => $.evolve({tags: input.result}),
		Thumbnail: ($, input) => $.evolve({thumbnails: fetchedPicture($.model, input)}),
		Wake: $ =>
			$.evolve({thumbnails: retryPictures($.model)}).run(
				Command.map(Settle.make({}), refused => Message.Refused({refused}))
			)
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
