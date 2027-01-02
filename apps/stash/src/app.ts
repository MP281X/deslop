import {Array, DateTime, Equal, Option, Predicate, Record, Stream, String, Struct, pipe} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'

import {chooseRow} from '@deslop/components/model'
import {PaneRead} from '@deslop/components/panes'
import {TileId} from '@deslop/components/wall'
import {Failure, actionParts, answered, begun, caughtUp, isShownDone} from '@deslop/runtime/client/actions'
import {Session, screenProps, shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {screenReads} from '@deslop/runtime/client/pane'
import {hear, press, pressOn} from '@deslop/runtime/client/parts'
import {watchRead} from '@deslop/runtime/client/shell'
import {chooseTile, isTileOpen} from '@deslop/runtime/client/wall'
import {goBack, openItem, watchPlace} from '@deslop/runtime/client/workspace'
import {WallRoute} from '@deslop/runtime/shared/wall'

import {Action, Run, Settle, StashReads, activated, dropped} from './reads.ts'

import {
	Asked,
	EVERYTHING,
	Message,
	Model,
	actedTile,
	askedAction,
	failedTitle,
	initialModel,
	isAwaited,
	isShareGone,
	kindOf,
	kindSearch,
	kindsOf,
	landed,
	nearOf,
	noteOf,
	notesOf,
	shownOf,
	windowOf
} from '#home/screen.ts'
import type {Save} from '#home/screen.ts'
import {NoteId} from '#notes/contract.ts'
import {captureUrl} from '#notes/shared.ts'

type Step = Component.Step<Model, Message, never, Run | Settle | Router.PatchSearch | Router.Replace | Router.Retry>
type Now = {readonly props: {readonly now: DateTime.Utc}}

const isDelete = Action.isAnyOf(['Delete', 'Discard'])

function close($: Step) {
	const route = WallRoute.Home({search: {...$.model.route.search, tile: Option.none()}})
	return $.evolve({behind: []}).run(goBack($.model.behind, page => !isTileOpen(page), route))
}

function open($: Step, tile: TileId) {
	return $.run(openItem($.model.route, isTileOpen, {tile: Option.some(tile)}))
}

// The open save under another address, in place of the one there.
function renamed($: Step, tile: TileId) {
	const route = WallRoute.Home({search: {...$.model.route.search, tile: Option.some(tile)}})
	return $.evolve({last: Option.some(tile), route}).run(Command.asNoop(Router.replace(WallRoute, route)))
}

// The wall of another kind; the browser's Back goes to the one before. Under an open save it stays, so closing that goes back to it.
function choose($: Step, kind: string) {
	return kind === kindOf($.model) || isTileOpen($.model.route)
		? $
		: $.run(
				Command.asNoop(Router.patchSearch(WallRoute, $.model.route, kindSearch(kind), {history: 'push', scroll: false}))
			)
}

// A save that comes, goes or takes another place fades there rather than jumps, unless one is open over the wall or nothing was there before.
function changed($: Now & Step, model: Partial<Model>) {
	const next = {...$.model, ...model}
	const step = $.set(next)
	if (isTileOpen(next.route) || Option.isNone(AsyncResult.value($.model.notes))) return step
	const before = shownOf($.model, $.props.now)
	const after = shownOf(next, $.props.now)
	if (before === after) return step
	if (before.length === after.length && Array.every(before, (save, at) => save.id === after[at]?.id)) return step
	return step.viewTransition(['design-layout'])
}

// A save that goes takes its open viewer with it.
function act($: Now & Step, action: Action) {
	if (isShownDone($.model, item => Equal.equals(item, action))) return $
	const next = changed($, begun($.model, action)).run(
		Command.match(Run.make({action}), {
			onFailure: error =>
				Message.Answered({
					action,
					failure: Failure.of(error, {app: 'Stash', title: failedTitle($.model, action)}),
					saved: Option.none()
				}),
			onSuccess: saved => Message.Answered({action, failure: Option.none(), saved})
		})
	)
	return isDelete(action) && Option.contains($.model.route.search.tile, actedTile(action)) ? close(next) : next
}

// The shares the phone still holds, looked at again.
function settleShares($: Step) {
	return $.run(Command.map(Settle.make({}), refused => Message.Refused({refused})))
}

type Parts = Component.PartsHelper<Message, unknown, never>

function wallParts(p: Parts) {
	return {
		open: pressOn(p, (id: string) => Message.Open({tile: TileId.make(id)})),
		pictureFailed: pressOn(p, (key: string) => Message.PictureFailed({key}))
	}
}

const cachedWallParts = new WeakMap<
	readonly Save[],
	{readonly generation: number; readonly kind: string; readonly lost: readonly string[]; readonly wall: WallParts}
>()

type WallParts = {
	readonly kind: string
	readonly lost: readonly string[]
	readonly open: ReturnType<typeof wallParts>['open']
	readonly pictureFailed: ReturnType<typeof wallParts>['pictureFailed']
}

// The wall's tile state and handlers stay the same for as long as the list, kind, lost pictures and account generation do, so `h.lazy` skips redrawing the wall on unrelated updates.
function wallPartsOf(
	p: Parts,
	saves: readonly Save[],
	options: {readonly generation: number; readonly kind: string; readonly lost: readonly string[]}
) {
	const cached = cachedWallParts.get(saves)
	if (
		Predicate.isNotUndefined(cached) &&
		cached.generation === options.generation &&
		cached.kind === options.kind &&
		cached.lost === options.lost
	) {
		return cached.wall
	}
	const wall: WallParts = {...wallParts(p), kind: options.kind, lost: options.lost}
	cachedWallParts.set(saves, {generation: options.generation, kind: options.kind, lost: options.lost, wall})
	return wall
}

const Screen = Component.define({message: Message, model: Model, name: 'Stash', props: screenProps(WallRoute)}).make({
	init: $ => initialModel($.props.route),
	parts: (p, model) => {
		const reads = screenReads([model.notes], {app: 'Stash', noun: 'saves'})
		const saves = shownOf(model, p.props.now)
		const near = nearOf(saves, model, p.props.now)
		const tile = model.route.search.tile
		const opened = Array.findFirst(near, save => Option.contains(tile, save.id))
		const kind = kindOf(model)
		const wall = wallPartsOf(p, saves, {generation: p.props.session.generation, kind, lost: model.lost})
		return {
			...reads,
			...actionParts(p, model, {
				message: Message,
				nameOf: action =>
					pipe(
						saves,
						Array.findFirst(save => save.id === actedTile(action)),
						Option.map(Struct.get('title'))
					)
			}),
			act: pressOn(p, (action: Action) => Message.Act({action})),
			ask: pressOn(p, (action: Action) => Message.Ask({action})),
			// Asks before the save a native tile names is deleted.
			askNamed: hear(p, (id: string) =>
				Option.map(askedAction(saves, Asked.make({act: 'delete', id: TileId.make(id)})), action =>
					Message.Ask({action})
				)
			),
			canWrite: Session.admitted(p.props.session) && AsyncResult.isSuccess(model.notes),
			// A press on the bar over the wall, and the same of the iPhone's, which names the kind itself.
			choose: pressOn(p, (chosen: string) => Message.Choose({kind: chosen})),
			chooseKind: p.part(chooseRow<Message>({open: chosen => Option.some(Message.Choose({kind: chosen}))})),
			// The tile a native wall opens.
			chosen: p.part(chooseTile<Message>({close: Message.Close(), open: id => Message.Open({tile: id})})),
			isLost: (key: string) => Array.contains(model.lost, key),
			// What the wall shows, of all its bar offers.
			kind,
			kinds: kindsOf(model.notes),
			near,
			// What was asked while the saves are not current goes once the server is back.
			notice: Option.map(reads.notice, why => (p.isRunning(Run) ? `${why} Your change waits.` : why)),
			opened,
			pictureFailed: wall.pictureFailed,
			routeMissing:
				WallRoute.isAnyOf(['NotFound'])(model.route) ||
				(AsyncResult.isSuccess(model.notes) &&
					Option.exists(
						tile,
						id =>
							!String.startsWith(id, 'share:') &&
							!Array.some(saves, save => save.id === id) &&
							!isShownDone(model, action => actedTile(action) === id)
					)),
			// What a native viewer asks of the save it showed, which another may have replaced since.
			runAsked: hear(p, (asked: Asked) => Option.map(askedAction(saves, asked), action => Message.Act({action}))),
			saves,
			selection: {back: press(p, Message.Close()), select: wall.open},
			// An opened save, once its note is there too.
			shown: pipe(
				reads.shown,
				Option.filter(() => Option.isNone(tile) || Option.exists(opened, save => PaneRead.is('Ready')(save.read))),
				Option.map(shown => [
					...shown,
					...pipe(
						opened,
						Option.flatMap(noteOf),
						Option.flatMap(id => Record.get(model.pages, id)),
						Option.toArray
					)
				])
			),
			wall,
			writing: p.isRunning(Run)
		}
	},
	subscriptions: $ => [
		watchPlace(WallRoute, Message.Place),
		watchRead('notes', StashReads, reads => reads.notes, Message.Notes),
		// What the opened save says, and those a swipe from it, only while a save is open so closing leaves no idle streams behind.
		...(isTileOpen($.model.route)
			? pipe(
					windowOf(shownOf($.model, $.props.now), $.model),
					Array.flatMap(save => Option.toArray(noteOf(save))),
					Array.map(id =>
						watchRead(
							`page:${id}`,
							StashReads,
							reads => reads.page(id),
							page => Message.Page({id, ...page})
						)
					)
				)
			: []),
		Subscription.make('drop', Session.admitted($.props.session) && AsyncResult.isSuccess($.model.notes), available =>
			Stream.map(dropped({available}), link => Message.Dropped({link}))
		),
		Subscription.make(
			'activation',
			Stream.map(activated, () => Message.Wake())
		),
		// What Stash took and its list never spoke of, such as a retry that failed again at once, stands as the list has it.
		Array.some($.model.shown, Struct.get('answered')) &&
			Subscription.make(
				'answered',
				pipe(
					Stream.tick('2 seconds'),
					Stream.drop(1),
					Stream.map(() => Message.Wake())
				)
			)
	],
	update: {
		Act: ($, input) => act($, input.action),
		Answered: ($, input) => {
			const action = input.action
			const next = changed($, answered($.model, input))
			// A share let go leaves the phone's queue, which is read again: also one whose note went before the phone knew it had landed.
			if (isDelete(action)) return settleShares(next)
			// A drop Stash already kept opens the save it found.
			return pipe(
				input.saved,
				Option.filter(id => Action.isAnyOf(['Capture'])(action) && id !== action.id),
				Option.match({
					onNone: () => (isShareGone(next.model, $.props.now) ? close(next) : next),
					onSome: id => {
						const step = next.evolve({
							shown: Array.filter(next.model.shown, item => !Equal.equals(item.action, action))
						})
						return Option.contains($.model.route.search.tile, actedTile(action))
							? renamed(step, TileId.make(id))
							: open(step, TileId.make(id))
					}
				})
			)
		},
		Ask: ($, input) => $.evolve({asking: Option.some(input.action)}),
		Choose: ($, input) => choose($, input.kind),
		Close: close,
		Confirm: $ => Option.match($.model.asking, {onNone: () => $, onSome: action => act($, action)}),
		DismissFailure: $ => $.evolve({failure: Option.none()}),
		DismissQuestion: $ => $.evolve({asking: Option.none()}),
		// A new save has no tag before it is read, so everything shows.
		Dropped: ($, input) =>
			Predicate.isUndefined(captureUrl(input.link))
				? $.evolve({failure: Option.some(Failure.make({cause: 'Drop a web link.'}))})
				: choose(
						act(
							$,
							Action.cases.Capture.make({
								at: DateTime.nowUnsafe(),
								id: NoteId.make(SecureRandom.uuidV4Unsafe()),
								link: input.link
							})
						),
						EVERYTHING.id
					),
		Notes: ($, input) => {
			if (
				Array.isReadonlyArrayEmpty($.model.shown) &&
				notesOf(input.result) === notesOf($.model.notes) &&
				AsyncResult.isSuccess(input.result) === AsyncResult.isSuccess($.model.notes)
			) {
				return $.evolve({notes: input.result})
			}
			const step = changed($, {
				notes: input.result,
				shown: caughtUp($.model, item => isAwaited({...$.model, notes: input.result}, item))
			})
			// A share opened on its way is a note once Stash has it.
			const next = Option.match(landed(step.model), {onNone: () => step, onSome: tile => renamed(step, tile)})
			// A share queued while offline keeps its capture id. Never replay a screen action on reconnect.
			if (AsyncResult.isSuccess(input.result) && !AsyncResult.isSuccess($.model.notes)) {
				return settleShares(Array.isReadonlyArrayEmpty(next.model.lost) ? next : next.evolve({lost: []}))
			}
			return next
		},
		Open: ($, input) => open($, input.tile),
		// What a save said last stays while it is asked again.
		Page: ($, input) =>
			AsyncResult.isInitial(input.result) && Record.has($.model.pages, input.id)
				? $
				: $.evolve({
						// Only what the viewer can turn to is held.
						pages: pipe(
							windowOf(shownOf($.model, $.props.now), $.model),
							Array.flatMap(save => Option.toArray(noteOf(save))),
							ids => Struct.pick($.model.pages, ids),
							Record.set(input.id, input.result)
						)
					}),
		PictureFailed: ($, input) => $.evolve({lost: Array.append($.model.lost, input.key)}),
		Place: ($, place) => $.evolve({...place, last: Option.orElse(place.route.search.tile, () => $.model.last)}),
		Refused: ($, input) => {
			const refused = Option.getOrElse(input.refused, () => $.model.refused)
			const step = $.evolve({refused, shown: caughtUp($.model, item => isAwaited({...$.model, refused}, item))})
			return isShareGone(step.model, $.props.now) ? close(step) : step
		},
		Wake: $ => settleShares(Array.isReadonlyArrayEmpty($.model.lost) ? $ : $.evolve({lost: []}))
	}
})

export type StashScreen = AppScreen<Component.Headless.Parts<typeof Screen>>

export const StashApp = shellApp({name: 'Stash', route: WallRoute, screen: Screen})
