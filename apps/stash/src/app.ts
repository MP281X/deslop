import {Array, Option, Record, Schema, Stream, pipe} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'
import type {View} from 'effect/ui'

import {deleteQuestion} from '@deslop/components/components'
import {lostPicture, wantPictures} from '@deslop/components/model'
import {TileId} from '@deslop/components/wall'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {observe} from '@deslop/runtime/client/atom'
import {paneNotice, paneRead} from '@deslop/runtime/client/pane'
import {observeRead} from '@deslop/runtime/client/shell'
import {chooseTile, isTileOpen} from '@deslop/runtime/client/wall'
import {NOWHERE, goBack, leadsNowhere, openItem} from '@deslop/runtime/client/workspace'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'
import {WallRoute} from '@deslop/runtime/shared/wall'

import {Action, Pictures, ReadDrop, Run, Settle, StashReads, activated, dropped} from './reads.ts'

import {
	Message,
	Model,
	admittedToStash,
	begin,
	fetchedPictures,
	initialModel,
	keptFile,
	landed,
	loadPictures,
	lostKey,
	retryPictures,
	savesOf,
	settle,
	actedTile,
	Asked,
	askedAction
} from '#home/screen.ts'
import type {Step} from '#home/screen.ts'
import {NoteId} from '#notes/contract.ts'
import {captureId} from '#notes/shared.ts'

const WALL = WallRoute.Home({search: {tile: Option.none()}})

// A plain press, as the screen's message.
function press(message: Message) {
	return (el: View.ContainerBuilder<Message>, event: string) => el.on(event, message)
}

function isShown(model: Model, id: TileId, now: DateTime.Utc) {
	return Array.some(savesOf(model, now), save => save.id === id)
}

// Asked twice, as by a double click, it still goes back once.
function close($: Step) {
	return $.evolve({hasListBehind: false}).run(goBack($.model, WALL, {tile: Option.none()}))
}

function open($: Step, tile: TileId) {
	return $.run(openItem($.model.route, isTileOpen, {tile: Option.some(tile)}))
}

// Sends a write; its tile waits until the write fails or the save changes, and every other tile stays usable.
function start($: Step, action: Action) {
	return Option.match(begin($.model, action), {
		onNone: () => $,
		onSome: next => $.set(next).run(Command.map(Run.make({action}), answer => Message.Settled({action, ...answer})))
	})
}

// The shares the phone still holds, looked at again.
function settleShares($: Step, options: {readonly recheck: boolean}) {
	return $.run(Command.map(Settle.make({recheck: options.recheck}), refused => Message.Refused({refused})))
}

const Screen = Component.define({
	message: Message,
	model: Model,
	name: 'Stash',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: WallRoute})
}).make({
	init: $ => $.set(initialModel($.props.route)),
	parts: (p, model) => {
		const saves = savesOf(model, p.props.now)
		const opened = Option.flatMap(model.route.search.tile, id => Array.findFirst(saves, save => save.id === id))
		return {
			// Asks before a save is deleted.
			ask: p.part((el, event: string, action: Action) => el.on(event, Message.Ask({action}))),
			// Asks before the save a native tile names is deleted.
			askNamed: p.part((el, event: string, named: (payload: unknown) => Option.Option<string>) =>
				el.on(event, payload =>
					pipe(
						named(payload),
						Option.flatMap(id => askedAction(saves, Asked.make({act: 'delete', id: TileId.make(id)}))),
						Option.map(action => Message.Ask({action})),
						Option.getOrUndefined
					)
				)
			),
			canWrite: admittedToStash(model.account) && AsyncResult.isSuccess(model.notes),
			// The tile a native wall opens.
			chosen: p.part(chooseTile<Message>({close: Message.Close(), open: tile => Message.Open({tile})})),
			dismissProblem: p.part(press(Message.DismissProblem())),
			file: (key: string) => keptFile(model.thumbnails, key),
			isLost: (key: string) => model.thumbnails[key] === 'failed',
			isWaiting: (id: TileId) => Array.some(model.waiting, found => found.id === id),
			// A picture the native wall could not draw stands aside.
			lostPicture: p.part(
				lostPicture(lost =>
					Option.map(lostKey(model.thumbnails, lost.picture), key =>
						Message.Thumbnails({fetched: [{file: Option.none(), key}]})
					)
				)
			),
			// Why the saves are not current: a saved copy of them, or a connection lost since they last answered. What was asked meanwhile, such as a link dropped, goes once it is back.
			notice: pipe(
				paneNotice([model.notes], 'Stash'),
				Option.map(why => (p.isRunning(Run) ? `${why} Your change waits.` : why)),
				Option.getOrUndefined
			),
			opened,
			pictureFailed: p.part((el, event: string, key: string) =>
				el.on(event, Message.Thumbnails({fetched: [{file: Option.none(), key}]}))
			),
			problemText: model.problem,
			// What is asked before a save is deleted, while it is still there to delete.
			question: pipe(
				model.asking,
				Option.flatMap(action => Array.findFirst(saves, save => Option.contains(actedTile(action), save.id))),
				Option.map(save =>
					deleteQuestion(save.title, {
						confirm: p.part(press(Message.Confirm())),
						dismiss: p.part(press(Message.DismissQuestion()))
					})
				)
			),
			read: paneRead([model.notes], {app: 'Stash', noun: 'notes'}),
			reads: [model.account, model.notes],
			routeMissing: WallRoute.isAnyOf(['NotFound'])(model.route),
			run: p.part((el, event: string, action: Action) => el.on(event, Message.Run({action}))),
			// What a native viewer asks of the save it showed, which another may have replaced since.
			runAsked: p.part((el, event: string, asked: (payload: unknown) => Option.Option<Asked>) =>
				el.on(event, payload =>
					pipe(
						asked(payload),
						Option.flatMap(found => askedAction(saves, found)),
						Option.map(action => Message.Run({action})),
						Option.getOrUndefined
					)
				)
			),
			saves,
			selection: {
				back: p.part(press(Message.Close())),
				select: p.part((el, event: string, tile: string) => el.on(event, Message.Open({tile: TileId.make(tile)})))
			},
			wantPictures: p.part(wantPictures(keys => Message.LoadPictures({keys}))),
			writes: model.writes,
			writing: p.isRunning(Run)
		}
	},
	subscriptions: $ => [
		Router.subscription(WallRoute, $.model.route, route => Message.Route({route})),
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
		Subscription.make('drop', admittedToStash($.model.account) && AsyncResult.isSuccess($.model.notes), available =>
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
	],
	update: {
		Account: ($, input) => $.evolve({account: input.result}),
		Ask: ($, input) => $.evolve({asking: Option.some(input.action)}),
		Close: close,
		Confirm: $ =>
			Option.match($.model.asking, {
				onNone: () => $,
				onSome: action => close(start($.evolve({asking: Option.none()}), action))
			}),
		DismissProblem: $ => $.evolve({problem: Option.none()}),
		DismissQuestion: $ => $.evolve({asking: Option.none()}),
		DropRead: ($, input) =>
			Option.match(input.input, {
				onNone: () => $.evolve({problem: input.problem}),
				onSome: item => start($, Action.cases.Capture.make({id: NoteId.make(captureId()), input: item}))
			}),
		Dropped: ($, input) => $.run(Command.map(ReadDrop.make({offer: input.offer}), Message.DropRead)),
		LoadPictures: ($, input) => loadPictures($, input.keys),
		Notes: ($, input) => {
			const model = landed($.model, {notes: input.result, refused: $.model.refused})
			const isLost = leadsNowhere(
				// One shown before may have gone, or be a share that now goes by its note's id.
				Option.filter($.model.route.search.tile, id => !isShown($.model, id, $.props.now)),
				{after: input.result, before: $.model.notes},
				(_, id) => isShown(model, id, $.props.now)
			)
			const landing = $.set(isLost ? {...model, problem: Option.some(NOWHERE)} : model)
			// A share queued while offline keeps its capture id. Never replay a screen action on reconnect.
			const next =
				AsyncResult.isSuccess(input.result) && !AsyncResult.isSuccess($.model.notes)
					? settleShares(retryPictures(landing), {recheck: false})
					: landing
			return isLost ? next.run(goBack($.model, WALL, {tile: Option.none()})) : next
		},
		Open: ($, input) => open($, input.tile),
		Refused: ($, input) =>
			Option.match(input.refused, {
				onNone: () => $.model,
				onSome: refused => $.set(landed($.model, {notes: $.model.notes, refused}))
			}),
		RetryPictures: retryPictures,
		Route: ($, input) =>
			$.evolve({
				hasListBehind: isTileOpen(input.route) && ($.model.hasListBehind || !isTileOpen($.model.route)),
				route: input.route
			}),
		// Asked in the save's viewer, which closes: its tile on the wall then says what becomes of it.
		Run: ($, input) => close(start($, input.action)),
		SavedSignOut: ($, input) => $.evolve({savedSignOut: input.value}),
		Settled: ($, input) => {
			const next = $.set(settle($.model, input.action, input.problem))
			// A share let go leaves the phone's queue, which is read again: also one whose note went before the phone knew it had landed.
			if (Action.isAnyOf(['Delete', 'Discard'])(input.action)) return settleShares(next, {recheck: false})
			// A drop Stash already kept opens the save it found.
			return pipe(
				input.saved,
				Option.filter(id => Action.isAnyOf(['Capture'])(input.action) && id !== input.action.id),
				Option.match({onNone: () => next, onSome: id => open(next, TileId.make(id))})
			)
		},
		Thumbnails: ($, input) => $.evolve({thumbnails: fetchedPictures($.model.thumbnails, input.fetched)}),
		Wake: $ => settleShares(retryPictures($), {recheck: true})
	}
})

export type StashScreen = AppScreen<Component.Headless.Parts<typeof Screen>>

export const StashApp = shellApp({
	every: '1 minute',
	name: 'Stash',
	props: Schema.Struct({route: WallRoute}),
	screen: Screen
})
