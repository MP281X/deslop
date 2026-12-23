import {Array, Effect, Equal, Function, Option, Predicate, Record, Schema, Stream, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Mount, Router, Subscription} from 'effect/ui'

import {ownKey, pageKeys} from '@deslop/components/keys'
import {chooseRow, chooseToolbar, lostPicture, searchEdit, wantPictures} from '@deslop/components/model'
import {
	OPEN_SETTLES,
	deleteAnswered,
	deleteRow,
	offeredUndo,
	openSettled,
	undoAnswered,
	undoDelete,
	undoExpired,
	undoRow
} from '@deslop/components/undo'
import {headLine} from '@deslop/components/verdict'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {observe} from '@deslop/runtime/client/atom'
import {undoEnding, undoOffer} from '@deslop/runtime/client/deletes'
import {observeRead, observeSearch} from '@deslop/runtime/client/shell'
import {signedIn} from '@deslop/runtime/client/sign-out'
import {isSavedRead, readFreshness, savedNotice} from '@deslop/runtime/client/snapshot'
import {selection, slide} from '@deslop/runtime/client/workspace'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import type {WriteFailure} from './reads.ts'
import {
	Action,
	Delete,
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
	tagOf,
	Pictures
} from './reads.ts'

import {
	Message,
	Model,
	SearchField,
	availableIcon,
	availablePicture,
	begin,
	changeSearch,
	fetchedPictures,
	initialModel,
	lostKey,
	landed,
	loadPictures,
	paneOf,
	retryPictures,
	settle,
	landedShares,
	shownNotes,
	symbolOf,
	valueOf,
	rereadingNotes,
	unseenRetries,
	unstuck,
	waitingNotes,
	withTag,
	writing,
	written
} from '#home/screen.ts'
import {matchText} from '#home/shared.ts'
import {NoteId, SAVED_AGAIN} from '#notes/contract.ts'
import type {NoteItem, TagName} from '#notes/contract.ts'
import {RowChoice, admittedToStash, libraryRow, rowMessage, tagMessage} from '#notes/screen.ts'
import type {RowList, RowParts} from '#notes/screen.ts'
import {captureId, openTarget} from '#notes/shared.ts'
import {
	back,
	homeOf,
	isDetail,
	leftOpen,
	listedNotes,
	noteRowId,
	openArticle,
	phoneRowsOf,
	reading,
	selected,
	settled,
	showInstead,
	showing,
	shownArticle
} from '#saved/screen.ts'

type Step = Component.Step<Model, Message, never>

// Sends a write; its note's row waits until the write fails or the note changes, and every other row stays usable.
function start($: Step, action: Action) {
	return Option.match(begin($.model, action), {
		onNone: () => $.model,
		onSome: next =>
			$.set(showing($.model, next)).run(
				Command.map(Run.make({action}), answer => Message.Settled({action, attempt: next.asked, ...answer}))
			)
	})
}

// What a delete or an Undo came to, with why it failed when that is news.
function toldDelete(
	$: Step,
	answered: {readonly deletions: Model['deletions']; readonly failed: boolean},
	failure: Option.Option<WriteFailure>
) {
	const problem = pipe(
		failure,
		Option.filter(() => answered.failed),
		Option.map(Struct.get('text'))
	)
	return $.set(showing($.model, {...$.model, deletions: answered.deletions, ...written($.model, problem)}))
}

// The note whose page Undo opens again: the first one closed among those on offer, else the one open now.
function reopened(model: Model) {
	return Option.exists(offeredUndo(model.deletions), offer => Array.some(offer.items, Struct.get('open')))
		? model.closed
		: articleOf(model.route)
}

// Asks the server for a note an Undo brought back.
function restore(undone: {readonly attempt: number; readonly row: NoteItem}) {
	return Command.map(Delete.make({...Struct.pick(undone.row, ['createdAt', 'id']), undo: true}), failure =>
		Message.Restored({attempt: undone.attempt, failure})
	)
}

// The route without its search's `q`, the only part typing changes.
function withoutQuery(route: StashRoute) {
	return StashRoute.match(route, {
		Article: found => StashRoute.Article({params: found.params, search: {...found.search, q: Option.none()}}),
		Home: found => StashRoute.Home({search: {...found.search, q: Option.none()}}),
		NotFound: found => found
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

// A search typed or a tag applied on a note narrows the home's list, so a folded screen shows what it found. The note gives way to the list at once, so the next keystroke stays there, and stays shown beside it while it still matches. Back pops the note to the list it came from, whose address takes the search once it lands, so no list entry is left behind another. Clearing the search leaves the note open.
function searchFor($: Step, text: string) {
	const searched = changeSearch($.model, text)
	if (!isDetail($.model.route) || String.isEmpty(String.trim(text))) {
		return keepQuery($.set(showing($.model, searched)), $.model.route, text)
	}
	const home = StashRoute.Home({search: {q: queryParam(text), tag: tagOf($.model.route)}})
	return $.set(showing($.model, {...searched, retyped: true, route: home})).run(
		navigation.issue('back', $.model.route, home)
	)
}

// The rail's choice, or a tag in the open note, narrows the home's notes to that tag, or shows them all; any search gives way, since a search looks through every note. The address's `q` and `tag` are replaced, so choosing never fills Back. Chosen beside an open note, the note gives way to the list, which keeps showing it while it carries the tag.
function chooseTag($: Step, tag: Option.Option<TagName>) {
	if (StashRoute.isAnyOf(['NotFound'])($.model.route)) return $.model
	const cleared = $.set(showing($.model, changeSearch($.model, '')))
	if (isDetail($.model.route)) {
		return cleared.run(navigation.issue('select', $.model.route, StashRoute.Home({search: {q: Option.none(), tag}})))
	}
	return cleared.run(
		Command.asNoop(
			Router.patchSearch(
				StashRoute,
				$.model.route,
				{q: undefined, tag: Option.getOrUndefined(Option.map(tag, Option.some))},
				{history: 'replace', scroll: false}
			)
		)
	)
}

// What the rows of each mounted screen last drew with, given again until the search or the tag their links carry changes.
const rowLists = new WeakMap<object, RowList>()

function rowListOf(mounted: object, search: RowList['search'], parts: () => RowParts) {
	const last = rowLists.get(mounted)
	if (Predicate.isNotUndefined(last) && Equal.equals(last.search, search)) return last
	const list = {...(last ?? parts()), found: Option.map(search.q, matchText), search} satisfies RowList
	rowLists.set(mounted, list)
	return list
}

const Screen = Component.define({
	message: Message,
	model: Model,
	name: 'Stash',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: StashRoute})
}).make({
	init: $ => $.set(initialModel($.props.route)),
	parts: (p, model) => {
		const notFound = StashRoute.isAnyOf(['NotFound'])(model.route)
		const home = homeOf(model, p.props.now)
		const rows = rowListOf(model.mounted, {q: queryParam(model.search.text), tag: home.rail.chosen}, () => ({
			openArticle: p.part((el, event: string, id: NoteId) => el.on(event, Message.OpenArticle({id}))),
			pictureFailed: p.part((el, event: string, key: string) =>
				el.on(event, Message.Thumbnails({fetched: [{file: Option.none(), key}]}))
			)
		}))
		return {
			...reading(model, p.props.now),
			actionProblem: model.problem,
			// A tag a search named or a note carries becomes the search's filter, on the home's list.
			applyTag: p.part((el, event: string, tag: TagName) => el.on(event, Message.ApplyTag({tag}))),
			canCapture: admittedToStash(model.account) && AsyncResult.isSuccess(model.notes),
			// The row a native list's selection opens, or none after Back.
			chosen: p.part(chooseRow<Message>({back: Message.Back(), open: selected})),
			// Escape in the web's search field closes it, as does leaving it empty.
			closeSearch: p.part((el, event: string) =>
				el.on(event, ownKey('Escape', Message.CloseSearch()), {preventDefault: true})
			),
			// The viewer's close, its ✕, a swipe down, Escape or a click outside the picture.
			closeViewer: p.part((el, event: string) => el.on(event, Message.CloseViewer())),
			// OK on the alert that says why an action failed.
			dismissProblem: p.part((el, event: string) => el.on(event, Message.DismissedProblem())),
			// The tag rail's choice: a tag narrows the notes to it, none shows them all.
			filter: p.part((el, event: string, tag: Option.Option<TagName>) => el.on(event, Message.Filter({tag}))),
			home,
			icon: (note: Parameters<typeof availableIcon>[1]) => availableIcon(model.thumbnails, note),
			leaveSearch: p.part((el, event: string) =>
				el.on(event, () => (String.isEmpty(model.search.text) ? Message.CloseSearch() : undefined))
			),
			// A picture the sidebar could not draw stands aside.
			lostPicture: p.part(
				lostPicture(lost =>
					Option.map(lostKey(model.thumbnails, lost.picture), key =>
						Message.Thumbnails({fetched: [{file: Option.none(), key}]})
					)
				)
			),
			matchText: Option.getOrElse(rows.found, () => matchText('')),
			notesRead: paneOf(model.notes),
			parent: StashRoute.print(parentOf(model.route)),
			pending: writing(model),
			// The listed notes as the iPhone draws them.
			phoneRows: () => phoneRowsOf(home.listed, model.thumbnails),
			// The tag the iPhone's side bar narrows the notes to, or all of them.
			pickTag: p.part(chooseRow<Message>({open: tagMessage})),
			picture: (note: Parameters<typeof availablePicture>[1]) => availablePicture(model.thumbnails, note),
			pictureFailed: rows.pictureFailed,
			reads: notFound ? Array.empty() : [model.account, model.notes],
			// The notes being read again since Read again, which keep their place and their Read again, disabled.
			rereading: rereadingNotes(model),
			retryNote: p.part((el, event: string, id: NoteId) =>
				el.on(event, Message.Run({action: Action.cases.Retry.make({id})}))
			),
			// Counts the taps on the row of the note already open.
			returns: model.returns,
			routeMissing: notFound,
			rowChoice: p.part(chooseToolbar(RowChoice, chosen => rowMessage(chosen.id))),
			rows,
			// Why the notes are not current: a saved copy of them, or a connection lost since they last answered.
			saved: pipe(
				savedNotice(model.notes),
				Option.orElse(() =>
					pipe(
						Option.liftPredicate(model.notes, AsyncResult.isFailure),
						Option.filter(read => Option.isSome(read.previousSuccess) && !isSavedRead(read)),
						Option.map(read => `Offline · ${headLine(readFreshness(read, {live: false}), [])}`)
					)
				),
				Option.getOrUndefined
			),
			searchField: p.part(el => el.ref(SearchField.ref)),
			searchInput: p.part(searchEdit(text => Message.SearchText({text}))),
			searchText: model.search.text,
			selection: selection(p, {
				back: Message.Back(),
				id: Option.map(articleOf(model.route), noteRowId),
				open: isDetail(model.route),
				select: id => Option.getOrElse(selected(id), Message.Back)
			}),
			signedIn: signedIn({account: AsyncResult.value(model.account), saved: model.savedSignOut}),
			// The symbol a tag wears.
			symbolOf: (tag: TagName) => symbolOf(model, tag),
			// The web viewer's turns, each the `src` of the picture it shows, so a new pane reopens on it.
			turnedViewer: p.part((el, mount: Mount.Issued<string, never, unknown, never>) =>
				el.onMount(Mount.map(mount, src => Message.ViewPicture({src})))
			),
			// The notes just deleted, while they can still be brought back.
			undo: undoOffer(model.deletions, {
				press: attempt => p.part((el, event: string) => el.on(event, Message.Undo({attempt}))),
				problem: model.problem,
				title: note => libraryRow(note, p.props.now).title,
				words: ['note', 'notes']
			}),
			// A picture of the open note tapped, which the viewer shows over everything.
			viewPicture: p.part((el, event: string, src: string) => el.on(event, Message.ViewPicture({src}))),
			// The notes whose rows wait, dimmed, on a write.
			waiting: waitingNotes(model),
			// Each ended write, for its haptic.
			wantPictures: p.part(wantPictures(keys => Message.LoadPictures({keys}))),
			writes: model.writes
		}
	},
	subscriptions: $ => {
		const admitted = admittedToStash($.model.account)
		// A saved copy is read before Gateway answers and while it cannot be reached, so the articles it kept open offline.
		const readable = admitted || isSavedRead($.model.notes)
		const query = String.trim($.model.search.text)
		// `/` opens the web's search over saved notes, or returns to it once open, such as after it found nothing.
		const searchable = Array.isReadonlyArrayNonEmpty(valueOf($.model.notes))

		// Escape leaves the open note, then the search its list still shows.
		const leave = isDetail($.model.route)
			? Option.some(Message.Back())
			: Option.liftPredicate(Message.CloseSearch(), () => String.isNonEmpty(query))
		return [
			pageKeys<Message>({
				'/': searchable ? Option.some(Message.OpenSearch()) : Option.none(),
				// The viewer closes before the note does.
				Escape: Option.isSome($.model.viewing) ? Option.some(Message.CloseViewer()) : leave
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
				'arrivals',
				Stream.unwrap(
					Pictures.useSync(pictures => Stream.map(pictures.arrivals, fetched => Message.Thumbnails({fetched})))
				)
			),
			Subscription.make(
				'symbols',
				observeRead(
					StashReads.useSync(reads => reads.symbols),
					result => Message.Symbols({result})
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
			// A retried note the server answered but never showed being read gets 15 seconds for the read to show before it stops reading.
			...Array.map(unseenRetries($.model), id =>
				Subscription.make('unstick', id, found =>
					Stream.fromEffect(Effect.as(Effect.sleep('15 seconds'), Message.Unstick({id: found})))
				)
			),
			...undoEnding($.model.deletions, attempt => Message.UndoExpired({attempt})),
			// A note opened in a deleted one's place can be deleted in turn a moment later, whether its text is there or not.
			...Option.toArray(
				Option.map($.model.deletions.settling, id =>
					Subscription.make(
						'openSettled',
						id,
						Function.constant(Stream.fromEffect(Effect.as(Effect.sleep(OPEN_SETTLES), Message.OpenSettled())))
					)
				)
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
		ApplyTag: ($, input) => searchFor($, withTag($.model.search.text, input.tag)),
		Article: ($, input) => {
			if (!Option.contains(shownArticle($.model), input.id)) return $.model
			return $.evolve({article: input.result})
		},
		Back: back,
		Choose: ($, input) =>
			Option.match(articleOf($.model.route), {onNone: () => openArticle($, input.id), onSome: () => $.set($.model)}),
		CloseSearch: $ => keepQuery($.set(showing($.model, changeSearch($.model, ''))), $.model.route, ''),
		CloseViewer: $ => $.evolve({viewing: Option.none()}),
		// Deletes a note at the tap and offers Undo. The open one gives its place to the next in the list, else the previous, else the empty page.
		DeleteNote: ($, input) => {
			const listed = listedNotes($.model, $.props.now)
			// Its link was saved again since the control was drawn: that save stays, and the page says so.
			if (
				Array.some(shownNotes($.model), note => note.id === input.id && !Equal.equals(note.createdAt, input.createdAt))
			) {
				return $.evolve({problem: Option.some(SAVED_AGAIN)})
			}
			return Option.match(
				// A row's own Delete is never a second press meant for the last one, so it takes a note only just opened too.
				deleteRow(input.row ? openSettled($.model.deletions) : $.model.deletions, {
					id: input.id,
					listed: shownNotes($.model),
					open: shownArticle($.model),
					// An open note the list leaves out, such as one opened by its address, is deleted among all of them.
					rows: Array.some(listed, note => note.id === input.id) ? listed : shownNotes($.model)
				}),
				{
					onNone: () => $.model,
					onSome: gone => {
						const next = {
							...$.model,
							// A save sent before this answers nothing about it.
							capturing: Option.none<NoteId>(),
							deletions: gone.deletions,
							// A read again of it answers nothing any more.
							waiting: Array.filter($.model.waiting, found => found.id !== input.id)
						}
						const send = Command.map(
							Delete.make({...Struct.pick(gone.row, ['createdAt', 'id']), undo: false}),
							failure => Message.Deleted({attempt: gone.attempt, failure})
						)
						return Option.match(gone.opens, {
							onNone: () => $.set(showing($.model, next)).run(send),
							onSome: instead => {
								const moved = showInstead(
									$,
									// Undo opens the first page a run of deletes closed.
									{...next, closed: reopened($.model)},
									Option.map(instead, Struct.get('id'))
								)
								// Whatever stands in its place now, also when its tag left with it and the list widened, waits to settle.
								return moved.evolve({deletions: {...gone.deletions, settling: shownArticle(moved.model)}}).run(send)
							}
						})
					}
				}
			)
		},
		Deleted: ($, input) =>
			toldDelete(
				$,
				deleteAnswered($.model.deletions, {
					attempt: input.attempt,
					failure: Option.map(input.failure, Struct.get('kind'))
				}),
				input.failure
			),
		DismissedProblem: $ => $.evolve({problem: Option.none()}),
		DropRead: ($, input) =>
			Option.match(input.input, {
				onNone: () => $.evolve({problem: input.problem}),
				onSome: droppedItem => start($, Action.cases.Capture.make({id: NoteId.make(captureId()), input: droppedItem}))
			}),
		Dropped: ($, input) => $.run(Command.map(ReadDrop.make({offer: input.offer}), Message.DropRead)),
		Filter: ($, input) => chooseTag($, input.tag),
		LoadPictures: ($, input) => loadPictures($, input.keys),
		Notes: ($, input) => {
			const next = $.set(showing($.model, landed($.model, input.result)))
			// A share queued while offline keeps its capture id. Never replay a screen action on reconnect.
			return AsyncResult.isSuccess(input.result) && !AsyncResult.isSuccess($.model.notes)
				? next.run(Command.map(Settle.make({recheck: false}), refused => Message.Refused({refused})))
				: next
		},
		OpenArticle: ($, input) => openArticle($, input.id),
		OpenOriginal: ($, input) =>
			pipe(
				shownNotes($.model),
				Array.findFirst(note => note.id === input.id),
				Option.flatMap(openTarget),
				Option.match({onNone: () => $.model, onSome: url => start($, Action.cases.OpenLink.make({url}))})
			),
		OpenSearch: $ => $.run(SearchField.focus),
		OpenSettled: $ => $.evolve({deletions: openSettled($.model.deletions)}),
		Refused: ($, input) =>
			Option.match(input.refused, {onNone: () => $.model, onSome: refused => $.set(landedShares($.model, refused))}),
		Restored: ($, input) => {
			const told = toldDelete(
				$,
				undoAnswered($.model.deletions, {
					attempt: input.attempt,
					failure: Option.map(input.failure, Struct.get('kind')),
					listed: valueOf($.model.notes)
				}),
				input.failure
			)
			// An Undo that failed takes the note away again, and its page goes to the next one, as when it was deleted.
			const gone = pipe(
				$.model.deletions.items,
				Array.findFirst(item => item.attempt === input.attempt),
				Option.filter(() => Option.exists(input.failure, failure => failure.kind === 'refused')),
				Option.map(item => item.row.id)
			)
			return Option.match(leftOpen($.model, told.model, {gone, now: $.props.now}), {
				onNone: () => told,
				onSome: instead => showInstead(told, {...told.model, closed: articleOf($.model.route)}, instead)
			})
		},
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
					lastOpen: Option.orElse(articleOf(input.route), () => $.model.lastOpen),
					retyped: false,
					route: input.route,
					// Another note, or the list, closes the viewer; choosing the note it already shows keeps it open.
					viewing: Equal.equals(articleOf(input.route), shownArticle($.model)) ? $.model.viewing : Option.none()
				})
			)
			// The list a search typed on a note went back to takes that search into its address.
			if ($.model.retyped && !isDetail(input.route)) return keepQuery(next, input.route, $.model.search.text)
			return slide(next, isDetail, $.model.route, input.route)
		},
		Run: ($, input) => start($, input.action),
		SavedSignOut: ($, input) => $.evolve({savedSignOut: input.value}),
		Search: ($, input) => {
			if (input.revision !== $.model.search.revision) return $.model
			// A note on its way out leaves the matches the server sends, but stays among those the same search found before, so Undo brings it back under that search.
			const leaving = pipe(
				$.model.deletions.items,
				Array.map(item => item.row.id),
				Array.intersection(valueOf($.model.search.result))
			)
			const result = AsyncResult.map(input.result, ids => Array.union(ids, leaving))
			return $.set(showing($.model, {...$.model, search: {...$.model.search, result}}))
		},
		SearchText: ($, input) => searchFor($, input.text),
		Settled: ($, input) =>
			pipe(
				input.saved,
				Option.filter(
					() => Action.isAnyOf(['Capture'])(input.action) && Option.contains($.model.capturing, input.action.id)
				),
				Option.flatMap(saved => undoRow($.model.deletions, saved)),
				Option.match({
					onNone: () => settled($, input),
					// A link saved again after its note was deleted brings it back: the save waited for the delete, so the server has done it. Only a delete never confirmed may still run, so that one is undone too.
					onSome: again => {
						const undone = Array.headNonEmpty(again.undone)
						const answered = Array.some(
							$.model.deletions.items,
							item => item.attempt === undone.attempt && item.stage === 'deleted'
						)
						const next = {
							...settle($.model, input),
							capturing: Option.none<NoteId>(),
							closed: Option.none<NoteId>(),
							deletions: answered
								? undoAnswered(again.deletions, {
										attempt: undone.attempt,
										failure: Option.none(),
										listed: valueOf($.model.notes)
									}).deletions
								: again.deletions,
							duplicate: input.saved
						}
						const opened = openArticle($.set(showing($.model, next)), undone.row.id)
						return answered ? opened : opened.run(restore(undone))
					}
				})
			),
		Symbols: ($, input) => $.evolve({symbols: input.result}),
		Thumbnails: ($, input) => $.evolve(fetchedPictures($.model, input.fetched)),
		Undo: ($, input) =>
			Option.match(undoDelete($.model.deletions, input.attempt), {
				onNone: () => $.model,
				onSome: undone => {
					const next = {
						...$.model,
						closed: Option.none<NoteId>(),
						deletions: undone.deletions,
						problem: Option.none<string>()
					}
					return Option.match(undone.opens, {
						onNone: () => $.set(showing($.model, next)),
						onSome: row => showInstead($, next, Option.some(row.id))
					}).run(...Array.map(undone.undone, restore))
				}
			}),
		UndoExpired: ($, input) =>
			$.set(showing($.model, {...$.model, deletions: undoExpired($.model.deletions, input.attempt)})),
		Unstick: ($, input) => $.evolve({waiting: unstuck($.model, input.id)}),
		ViewPicture: ($, input) => {
			const viewed = $.evolve({viewing: Option.some(input.src)})
			// The note the wide page opens on by itself becomes the chosen one, so a narrower window keeps it and its viewer.
			return Option.match(Option.isSome(articleOf($.model.route)) ? Option.none() : shownArticle($.model), {
				onNone: () => viewed,
				onSome: id => openArticle(viewed, id)
			})
		},
		Wake: $ =>
			$.evolve({thumbnails: retryPictures($.model)}).run(
				Command.map(Settle.make({recheck: true}), refused => Message.Refused({refused}))
			)
	}
})

export type StashScreen = AppScreen<Component.Headless.Parts<typeof Screen>>

export const StashApp = shellApp({
	every: '1 minute',
	name: 'Stash',
	props: Schema.Struct({route: StashRoute}),
	screen: Screen,
	workspace: navigation.layer
})
