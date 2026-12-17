import {Array, Function, Option, Record, Schema, Stream, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'
import type {Mount, View} from 'effect/ui'

import {ownKey, pageKeys} from '@deslop/components/keys'
import {accountMenu, chooseRow, chooseToolbar, searchEdit, signOutChoice} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {observe} from '@deslop/runtime/client/atom'
import {observeRead, observeSearch} from '@deslop/runtime/client/shell'
import {signOutAccount} from '@deslop/runtime/client/sign-out'
import {isSavedRead, savedNotice} from '@deslop/runtime/client/snapshot'
import {selection, slide} from '@deslop/runtime/client/workspace'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {
	Action,
	ReadDrop,
	Run,
	Settle,
	StashReads,
	StashRoute,
	activated,
	articleOf,
	dropped,
	navigation,
	parentOf,
	queryOf,
	queryParam,
	rangeOf,
	sourceTag,
	tagOf
} from './reads.ts'

import {
	HomeView,
	Message,
	Model,
	SearchField,
	availablePicture,
	begin,
	changeSearch,
	fetchedPicture,
	initialModel,
	viewOf,
	keptFile,
	landed,
	loadPicture,
	paneOf,
	retryPictures,
	shareRow,
	landedShares,
	shownNotes,
	shownShares,
	stackedPictures,
	tagMatches,
	tagPreviews,
	tagRowId,
	valueOf,
	waitingNotes,
	withoutRemoved,
	writing
} from '#home/screen.ts'
import {matchText, savedMatches} from '#home/shared.ts'
import {NoteId} from '#notes/contract.ts'
import type {TagName} from '#notes/contract.ts'
import {RowChoice, admittedToStash, libraryRow, rowMessage} from '#notes/screen.ts'
import {captureId, openTarget} from '#notes/shared.ts'
import {excerpt, ruleSections} from '#rules/screen.ts'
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
	shownArticleTags,
	shownTag,
	articleSearch
} from '#saved/screen.ts'

type Step = Component.Step<Model, Message, never>

// Sends a write; its note's row waits until the write fails or the note changes, and every other row stays usable. A deleted save leaves at once, so the detail that showed it goes Back with it.
function start($: Step, action: Action) {
	const send = Command.map(Run.make({action}), answer => Message.Settled({action, ...answer}))
	const leaving = Action.isAnyOf(['Remove'])(action) && Option.contains(articleOf($.model.route), action.id)
	return Option.match(begin($.model, action), {
		onNone: () => $.model,
		onSome: next =>
			leaving
				? $.set(next).run(send, navigation.issue('back', $.model.route, parentOf($.model.route)))
				: $.set(next).run(send)
	})
}

// The route without its search's `q`, the only part typing changes.
function withoutQuery(route: StashRoute) {
	return StashRoute.match(route, {
		Article: found => StashRoute.Article({params: found.params, search: {...found.search, q: Option.none()}}),
		Home: found => StashRoute.Home({search: {...found.search, q: Option.none()}}),
		NotFound: found => found,
		Tag: found => StashRoute.Tag({params: found.params, search: {...found.search, q: Option.none()}})
	})
}

// The address keeps the search typed as `q`, replacing its entry so typing never fills Back. It patches on every keystroke: the route it holds can lag one still on its way.
function keepQuery(step: Step, route: StashRoute, text: string) {
	if (StashRoute.isAnyOf(['NotFound'])(route)) return step
	return step.run(
		Command.asNoop(
			Router.patchSearch(
				StashRoute,
				route,
				{q: Option.getOrUndefined(Option.map(queryParam(text), Option.some))},
				{history: 'replace', scroll: false}
			)
		)
	)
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
		const view = viewOf(model.route)
		// A delete takes its save off every list at once; a failed one puts it back where the read lists it.
		const notes = shownNotes(model)
		const query = String.trim(model.search.text)
		const searching = String.isNonEmpty(query)

		const matches = withoutRemoved(
			isSavedRead(model.notes) && searching ? AsyncResult.success(savedMatches(notes, query)) : model.search.result,
			model.waiting
		)
		const tag = tagOf(model.route)
		const shown = shownTag(model)
		const notFound = StashRoute.isAnyOf(['NotFound'])(model.route)
		function previews(found: TagName) {
			return {previews: tagPreviews(notes, model.thumbnails, {count: 3, now: p.props.now, tag: found}), tag: found}
		}
		return {
			...reading(model, p.props.now),
			actionProblem: model.problem,
			askDelete: p.part((el, event: string, id: NoteId) => el.on(event, Message.AskDelete({id}))),
			canCapture: admittedToStash(model.account) && AsyncResult.isSuccess(model.notes),
			// A page chosen in the iPhone's tab bar, by its id.
			choosePage: p.part(chooseToolbar(HomeView, input => Message.ShowAs({view: input.id}))),
			// The row a native list's selection opens, or none after Back.
			chosen: p.part(chooseRow<Message>({back: Message.Back(), open: selected})),
			// Escape in the web's search field closes it, as does leaving it empty.
			closeSearch: p.part((el, event: string) =>
				el.on(event, ownKey('Escape', Message.CloseSearch()), {preventDefault: true})
			),
			confirmDelete: p.part((el, event: string, id: NoteId) => el.on(event, Message.ConfirmDelete({id}))),
			deleting: model.deleting,
			// The tag the detail shows, the chosen one or the newest, with its rules over the range.
			detail: Option.map(shown, found => ({
				...ruleSections(AsyncResult.value(model.page), valueOf(model.feed), notes, found, range, {
					excerpts: model.excerpts,
					expanded: model.expanded,
					now: p.props.now
				}),
				tag: found
			})),
			dismissDelete: p.part((el, event: string) => el.on(event, Message.DismissDelete())),
			// OK on the alert that says why an action failed.
			dismissProblem: p.part((el, event: string) => el.on(event, Message.DismissedProblem())),
			// The home's lists are built only while the field is empty and their view shows, and the search's only while it holds text.
			home: {
				deleting: pipe(
					notes,
					Array.findFirst(note => Option.contains(model.deleting, note.id)),
					Option.map(note => libraryRow(note, p.props.now))
				),
				notes,
				range,
				refused: searching ? [] : Array.map(shownShares(model), shareRow),
				results: searching
					? Option.some({
							read: paneOf(matches),
							rows: Array.map(valueOf(matches), note => libraryRow(note, p.props.now)),
							tags: Array.map(tagMatches(notes, query), previews)
						})
					: Option.none(),
				// Every save, newest first, built only while its view shows.
				rows: searching || view !== 'saves' ? [] : Array.map(notes, note => libraryRow(note, p.props.now)),
				// Every save for the web, which lists them beside the tags in its sidebar; built only when its list draws.
				saves: () => Array.map(notes, note => libraryRow(note, p.props.now)),
				// Every tag over its newest pictures, the busiest first.
				tags: searching || view !== 'tags' ? [] : Array.map(valueOf(model.tags), found => previews(found.name))
			},
			leaveSearch: p.part((el, event: string) =>
				el.on(event, () => (String.isEmpty(model.search.text) ? Message.CloseSearch() : undefined))
			),
			loadPicture: p.part((el, event: string, key: string) => el.on(event, Message.LoadPicture({key}))),
			matchText: matchText(query),
			notesRead: paneOf(model.notes),
			openArticle: p.part((el, event: string, id: NoteId) => el.on(event, Message.OpenArticle({id}))),
			openHome: p.part((el, event: string) => el.on(event, Message.Home())),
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
			openSource: p.part((el, event: string, id: NoteId, from: TagName) =>
				el.on(event, Message.OpenSource({id, tag: from}))
			),
			openTag: p.part((el, event: string, found: TagName) => el.on(event, Message.Open({tag: found}))),
			pageRead: paneOf(model.page),
			parent: {href: StashRoute.print(parentOf(model.route)), tag: sourceTag(model.route)},
			pending: writing(model),
			// The file this device keeps for a row's picture, by the picture's key.
			picture: (note: Parameters<typeof availablePicture>[1]) => availablePicture(model.thumbnails, note),
			pictureFailed: p.part((el, event: string, key: string) =>
				el.on(event, Message.Thumbnail({file: Option.none(), key}))
			),
			pictureUnavailable: (key: string) => model.thumbnails[key] === 'failed',
			reads: notFound ? Array.empty() : [model.account, model.notes],
			retryNote: p.part((el, event: string, id: NoteId) =>
				el.on(event, Message.Run({action: Action.cases.Retry.make({id})}))
			),
			returned: model.returned,
			routeMissing: notFound,
			rowChoice: p.part(chooseToolbar(RowChoice, chosen => rowMessage(chosen.id))),
			saved: Option.getOrUndefined(savedNotice(model.notes)),
			searchField: p.part(el => el.ref(SearchField.ref)),
			searchInput: p.part(searchEdit(text => Message.SearchText({text}))),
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
			source: articleSearch(model),
			// A row's pictures to stack, at most three, without those this device could not keep.
			stack: (note: Parameters<typeof stackedPictures>[1]) => stackedPictures(model.thumbnails, note),
			// Every tag with its count of saves, the busiest first, for the web's sidebar.
			tagItems: valueOf(model.tags),
			thumbnail: (key: string) => keptFile(model.thumbnails, key),
			toggleSource: p.part((el, event: string, key: string, id: NoteId) =>
				el.on(event, Message.ToggleSource({id, key}))
			),
			// Saves or tags, the page the iPhone's tab bar shows and its search searches.
			view,
			// The notes whose rows wait on a write.
			waiting: waitingNotes(model),
			// Whether the web's list is on screen, so `/` opens the search only there.
			watchList: p.part((el, layout: Mount.Issued<Message, never, unknown, never>) => el.onMount(layout)),
			// Each ended write, for its haptic.
			writes: model.writes
		}
	},
	subscriptions: $ => {
		const admitted = admittedToStash($.model.account)
		// A saved copy is read before Gateway answers and while it cannot be reached, so the feed, pages and articles it kept open offline.
		const readable = admitted || isSavedRead($.model.notes)
		const query = String.trim($.model.search.text)
		const tag = shownTag($.model)
		// `/` opens the web's search over saved notes, or returns to it once open, such as after it found nothing; Escape goes Back while a tag or save is open.
		const searchable = Array.isReadonlyArrayNonEmpty(valueOf($.model.notes))

		return [
			pageKeys<Message>({
				'/': searchable && $.model.listShown ? Option.some(Message.OpenSearch()) : Option.none(),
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
			...Array.map(readable ? Array.dedupe(Record.values($.model.expanded)) : [], id =>
				Subscription.make(
					`excerpt:${id}`,
					observeRead(
						StashReads.useSync(reads => reads.article(id)),
						result =>
							Message.Excerpt({
								id,
								text: Option.match(AsyncResult.value(result), {
									onNone: () => (AsyncResult.isInitial(result) ? 'Loading…' : 'Excerpt unavailable'),
									onSome: body => excerpt(body, id)
								})
							})
					)
				)
			),
			// Each tag's page of the opened save, so it lists the rules it added; another save reads them afresh, as its model starts without them.
			...Array.map(readable ? Option.getOrElse(shownArticleTags($.model), Array.empty) : [], found =>
				Subscription.make(
					`rules:${Option.getOrElse(shownArticle($.model), Function.constant(''))}:${found}`,
					observeRead(
						StashReads.useSync(reads => reads.page(found)),
						result => Message.RulePage({result, tag: found})
					)
				)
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
			Subscription.make('drop', admitted && AsyncResult.isSuccess($.model.notes), available =>
				Stream.map(dropped({available}), offer => Message.Dropped({offer}))
			),
			Subscription.make(
				'activation',
				Stream.map(activated, () => Message.Wake())
			),
			// A failed picture can recover while the notes stream stays connected.
			Record.some($.model.thumbnails, result => result === 'failed') &&
				Subscription.make(
					'pictures',
					pipe(
						Stream.tick('30 seconds'),
						Stream.drop(1),
						Stream.map(() => Message.RetryPictures())
					)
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
		CloseSearch: $ => keepQuery($.set(showing($.model, changeSearch($.model, ''))), $.model.route, ''),
		ConfirmDelete: ($, input) =>
			Option.contains($.model.deleting, input.id)
				? start($.evolve({deleting: Option.none()}), Action.cases.Remove.make({id: input.id}))
				: $.model,
		DismissDelete: $ => $.evolve({deleting: Option.none()}),
		DismissedProblem: $ => $.evolve({problem: Option.none()}),
		DropRead: ($, input) =>
			Option.match(input.input, {
				onNone: () => $.evolve({problem: input.problem}),
				onSome: droppedItem => start($, Action.cases.Capture.make({id: NoteId.make(captureId()), input: droppedItem}))
			}),
		Dropped: ($, input) => $.run(Command.map(ReadDrop.make({offer: input.offer}), Message.DropRead)),
		Excerpt: ($, input) =>
			Array.contains(Record.values($.model.expanded), input.id)
				? $.evolve({excerpts: {...$.model.excerpts, [input.id]: input.text}})
				: $.model,
		Feed: ($, input) => $.set(showing($.model, {...$.model, feed: input.result})),
		Home: $ =>
			$.run(
				navigation.issue(
					'select',
					$.model.route,
					StashRoute.Home({search: {q: queryParam($.model.search.text), range: Option.some(rangeOf($.model.route))}})
				)
			),
		ListShown: ($, input) => (input.shown === $.model.listShown ? $.model : $.evolve({listShown: input.shown})),
		LoadPicture: loadPicture,
		Notes: ($, input) => {
			const next = $.set(showing($.model, landed($.model, input.result)))
			// A share queued while offline keeps its capture id. Never replay a screen action on reconnect.
			return AsyncResult.isSuccess(input.result) && !AsyncResult.isSuccess($.model.notes)
				? next.run(Command.map(Settle.make({recheck: false}), refused => Message.Refused({refused})))
				: next
		},
		Open: ($, input) => {
			if (Option.contains(tagOf($.model.route), input.tag)) return $.model
			const route = StashRoute.Tag({
				params: {tag: input.tag},
				search: {q: queryParam($.model.search.text), range: Option.some(rangeOf($.model.route))}
			})
			return $.run(navigation.issue('select', $.model.route, route))
		},
		OpenArticle: ($, input) => openArticle($, input.id),
		OpenSearch: $ => $.run(SearchField.focus),
		OpenSource: ($, input) => openArticle($, input.id, Option.some(input.tag)),
		Page: ($, input) => {
			if (!Option.contains(shownTag($.model), input.tag)) return $.model
			return $.evolve({page: input.result})
		},
		Refused: ($, input) =>
			Option.match(input.refused, {onNone: () => $.model, onSome: refused => $.set(landedShares($.model, refused))}),
		RetryPictures: $ => $.evolve({thumbnails: retryPictures($.model)}),
		Route: ($, input) => {
			// A search the address brings, through Back, Forward or a link, replaces the one typed; the address's echo of what was typed never does, since typing only replaces the address's `q`.
			const brought = Option.getOrElse(queryOf(input.route), Function.constant(''))
			const adopted =
				// Typing changes only the address's `q`, so an address that differs in more came from elsewhere.
				StashRoute.print(withoutQuery($.model.route)) !== StashRoute.print(withoutQuery(input.route)) &&
				brought !== String.trim($.model.search.text)
					? changeSearch($.model, brought)
					: $.model
			const next = $.set(
				showing($.model, {
					...adopted,
					capturing: Option.none(),
					duplicate: Option.filter($.model.duplicate, id => Option.contains(articleOf(input.route), id)),
					returned: Option.filter(articleOf($.model.route), () =>
						Option.exists(sourceTag($.model.route), tag => Option.contains(tagOf(input.route), tag))
					),
					route: input.route
				})
			)
			return slide(next, isDetail, $.model.route, input.route)
		},
		// A page of the opened save's tags, kept while that save stays open.
		RulePage: ($, input) =>
			Option.match(AsyncResult.value(input.result), {
				onNone: () => $.model,
				onSome: page =>
					Option.exists(shownArticleTags($.model), tags => Array.contains(tags, input.tag))
						? $.evolve({rulePages: {...$.model.rulePages, [input.tag]: page}})
						: $.model
			}),
		Run: ($, input) => start($, input.action),
		SavedSignOut: ($, input) => $.evolve({savedSignOut: input.value}),
		Search: ($, input) => {
			if (input.revision !== $.model.search.revision) return $.model
			// What a search finds can open another tag beside it, whose rules are read afresh.
			return $.set(showing($.model, {...$.model, search: {...$.model.search, result: input.result}}))
		},
		SearchText: ($, input) =>
			keepQuery($.set(showing($.model, changeSearch($.model, input.text))), $.model.route, input.text),
		Settled: settled,
		// A switch of list leaves any search, and the detail it opens on follows the new list.
		ShowAs: ($, input) => {
			if (input.view === viewOf($.model.route)) return $.model
			const home = StashRoute.Home({
				search: {
					range: Option.some(rangeOf($.model.route)),
					view: input.view === 'tags' ? Option.some(input.view) : Option.none()
				}
			})
			return $.set(showing($.model, changeSearch($.model, ''))).run(navigation.issue('change', $.model.route, home))
		},
		Tags: ($, input) => $.evolve({tags: input.result}),
		Thumbnail: ($, input) => $.evolve({thumbnails: fetchedPicture($.model, input)}),
		ToggleSource: ($, input) => {
			const expanded = Record.has($.model.expanded, input.key)
				? Record.remove($.model.expanded, input.key)
				: {...$.model.expanded, [input.key]: input.id}
			return $.evolve({
				excerpts: Array.contains(Record.values(expanded), input.id)
					? $.model.excerpts
					: Record.remove($.model.excerpts, input.id),
				expanded
			})
		},
		Wake: $ =>
			$.evolve({thumbnails: retryPictures($.model)}).run(
				Command.map(Settle.make({recheck: true}), refused => Message.Refused({refused}))
			)
	}
})

export type StashScreen = AppScreen<Component.Headless.Parts<typeof Screen>> & {
	// The account's menu, the list's one toolbar item; its pages are the web's sidebar and the iPhone's tab bar.
	readonly account: ToolbarOptions
}

const app = shellApp({
	every: '1 minute',
	name: 'Stash',
	props: Schema.Struct({route: StashRoute}),
	screen: Screen,
	workspace: navigation.layer
})

// Sign out is the shell's: the toolbar's choice of it signs out rather than reaching the screen, and waits for a pending write.
export function StashApp<V extends View.Elements, R>(
	elements: View.Vocabulary<V>,
	view: (h: View.WithTags<never, unknown, V>, screen: StashScreen) => View.Content<never, R>
) {
	return app(elements, (h, screen) => {
		const account = accountMenu({
			account: screen.signOutAccount,
			app: 'Stash',
			pending: screen.pending || screen.accountSignOut.pending
		})
		return view(h, {
			...screen,
			account: {actions: account, choose: signOutChoice(screen.choosePage, screen.accountSignOut.pressWhen)}
		})
	})
}
