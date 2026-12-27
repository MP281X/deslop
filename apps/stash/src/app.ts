import {Array, Equal, Option, Predicate, Record, Schema, Stream, String, Struct, pipe} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'
import type {View} from 'effect/ui'

import {deleteQuestion} from '@deslop/components/components'
import {chooseRow} from '@deslop/components/model'
import {PaneRead} from '@deslop/components/panes'
import {TileId} from '@deslop/components/wall'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {paneNotice, paneRead} from '@deslop/runtime/client/pane'
import {observeRead} from '@deslop/runtime/client/shell'
import {chooseTile, isTileOpen} from '@deslop/runtime/client/wall'
import {goBack, openItem} from '@deslop/runtime/client/workspace'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'
import {WallRoute} from '@deslop/runtime/shared/wall'

import {Action, Run, Settle, StashReads, activated, dropped} from './reads.ts'

import {
	Message,
	Model,
	admittedToStash,
	begin,
	initialModel,
	nearOf,
	noteOf,
	kindsOf,
	windowOf,
	shownOf,
	kindOf,
	kindSearch,
	settle,
	actedTile,
	Asked,
	EVERYTHING,
	askedAction
} from '#home/screen.ts'
import type {Step} from '#home/screen.ts'
import {NoteId} from '#notes/contract.ts'
import {captureUrl} from '#notes/shared.ts'

const WALL = WallRoute.Home({search: {tile: Option.none()}})

// A plain press, as the screen's message.
function press(message: Message) {
	return (el: View.ContainerBuilder<Message>, event: string) => el.on(event, message)
}

// Asked twice, as by a double click, it still goes back once.
function close($: Step) {
	return $.evolve({hasListBehind: false}).run(goBack($.model, WALL, {tile: Option.none()}))
}

function open($: Step, tile: TileId) {
	return $.run(openItem($.model.route, isTileOpen, {tile: Option.some(tile)}))
}

// The wall of another kind; the browser's Back goes to the one before. Under an open save it stays, so closing that goes back to it.
function choose($: Step, kind: string) {
	return kind === kindOf($.model) || isTileOpen($.model.route)
		? $
		: $.run(
				Command.asNoop(Router.patchSearch(WallRoute, $.model.route, kindSearch(kind), {history: 'push', scroll: false}))
			)
}

// Sends a write; its tile waits until it is answered, and every other tile stays usable.
function start($: Step, action: Action) {
	return Option.match(begin($.model, action), {
		onNone: () => $,
		onSome: next => $.set(next).run(Command.map(Run.make({action}), answer => Message.Settled({action, ...answer})))
	})
}

// The shares the phone still holds, looked at again.
function settleShares($: Step) {
	return $.run(Command.map(Settle.make({}), refused => Message.Refused({refused})))
}

// The same window drives subscriptions and retained text, including while the viewer closes.
function windowed(model: Model, now: DateTimeUtcFromFiniteMillis) {
	const ids = Array.flatMap(windowOf(shownOf(model, now), model), save => Option.toArray(noteOf(save)))
	return {...model, pages: Record.filter(model.pages, (_, id) => Array.contains(ids, id))}
}

const Screen = Component.define({
	message: Message,
	model: Model,
	name: 'Stash',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: WallRoute})
}).make({
	init: $ => $.set(initialModel($.props.route)),
	parts: (p, model) => {
		const read = paneRead([model.notes], {app: 'Stash', noun: 'notes'})
		const saves = shownOf(model, p.props.now)
		const near = nearOf(saves, model, p.props.now)
		const opened = Array.findFirst(near, save => Option.contains(model.route.search.tile, save.id))
		// An opened save, once its note is there too.
		const shown = Option.liftPredicate(
			[
				model.notes,
				...pipe(
					opened,
					Option.flatMap(noteOf),
					Option.flatMap(id => Record.get(model.pages, id)),
					Option.toArray
				)
			],
			() =>
				PaneRead.is('Ready')(read) &&
				(Option.isNone(model.route.search.tile) || Option.exists(opened, save => PaneRead.is('Ready')(save.read)))
		)
		return {
			// Asks before a save is deleted.
			ask: p.part((el, event: string, action: Action) => el.on(event, Message.Ask({action}))),
			// Asks before the save a native tile names is deleted.
			askNamed: p.part((el, event: string, named: (payload: unknown) => Option.Option<string>) =>
				el.on(event, payload => {
					const id = Option.getOrUndefined(named(payload))
					if (Predicate.isUndefined(id)) return undefined
					return pipe(
						askedAction(saves, Asked.make({act: 'delete', id: TileId.make(id)})),
						Option.map(action => Message.Ask({action})),
						Option.getOrUndefined
					)
				})
			),
			canWrite: admittedToStash(model.account) && AsyncResult.isSuccess(model.notes),
			// A press on the bar over the wall.
			choose: p.part((el, event: string, kind: string) => el.on(event, Message.Choose({kind}))),
			// The same of the iPhone's bar, which names the kind itself.
			chooseKind: p.part(chooseRow<Message>({open: kind => Option.some(Message.Choose({kind}))})),
			// The tile a native wall opens.
			chosen: p.part(chooseTile<Message>({close: Message.Close(), open: tile => Message.Open({tile})})),
			dismissProblem: p.part(press(Message.DismissProblem())),
			isLost: (key: string) => Array.contains(model.lost, key),
			isWaiting: (id: TileId) => Array.some(model.waiting, action => Option.contains(actedTile(action), id)),
			// What the wall shows, of all its bar offers.
			kind: kindOf(model),
			kinds: kindsOf(model.notes),
			near,
			// Why the saves are not current: a saved copy of them, or a connection lost since they last answered. What was asked meanwhile, such as a link dropped, goes once it is back.
			notice: pipe(
				paneNotice([model.notes], 'Stash'),
				Option.map(why => (p.isRunning(Run) ? `${why} Your change waits.` : why)),
				Option.getOrUndefined
			),
			opened,
			pictureFailed: p.part((el, event: string, key: string) => el.on(event, Message.PictureFailed({key}))),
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
			read,
			reads: [model.account, model.notes],
			routeMissing:
				WallRoute.isAnyOf(['NotFound'])(model.route) ||
				(AsyncResult.isSuccess(model.notes) &&
					Option.exists(
						model.route.search.tile,
						id => !String.startsWith(id, 'share:') && !Array.some(saves, save => save.id === id)
					)),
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
			shown,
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
			'notes',
			observeRead(
				StashReads.useSync(reads => reads.notes),
				result => Message.Notes({result})
			)
		),
		// What the opened save says, and those a swipe from it, there before they are turned to.
		...pipe(
			windowOf(shownOf($.model, $.props.now), $.model),
			Array.flatMap(save => Option.toArray(noteOf(save))),
			Array.map(note =>
				Subscription.make(`page:${note}`, note, id =>
					observeRead(
						StashReads.useSync(reads => reads.page(id)),
						result => Message.Page({id, result})
					)
				)
			)
		),
		Subscription.make('drop', admittedToStash($.model.account) && AsyncResult.isSuccess($.model.notes), available =>
			Stream.map(dropped({available}), link => Message.Dropped({link}))
		),
		Subscription.make(
			'activation',
			Stream.map(activated, () => Message.Wake())
		),
		// A failed picture can recover while the notes stream stays connected.
		Array.isReadonlyArrayNonEmpty($.model.lost) &&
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
				pipe(
					Stream.tick('1 minute'),
					Stream.drop(1),
					Stream.map(() => Message.Wake())
				)
			)
	],
	update: {
		Account: ($, input) => $.evolve({account: input.result}),
		Ask: ($, input) => $.evolve({asking: Option.some(input.action)}),
		Choose: ($, input) => choose($, input.kind),
		Close: close,
		Confirm: $ =>
			Option.match($.model.asking, {
				onNone: () => $,
				onSome: action => close(start($.evolve({asking: Option.none()}), action))
			}),
		DismissProblem: $ => $.evolve({problem: Option.none()}),
		DismissQuestion: $ => $.evolve({asking: Option.none()}),
		// A new save has no tag before it is read, so everything shows.
		Dropped: ($, input) =>
			Predicate.isUndefined(captureUrl(input.link))
				? $.evolve({problem: Option.some('Drop a web link.')})
				: choose(
						start($, Action.cases.Capture.make({id: NoteId.make(SecureRandom.uuidV4Unsafe()), link: input.link})),
						EVERYTHING.id
					),
		Notes: ($, input) => {
			const model = windowed(
				{
					...$.model,
					notes: input.result,
					// Another account starts over.
					pages: Option.isNone(AsyncResult.value(input.result)) ? {} : $.model.pages
				},
				$.props.now
			)
			const landing = $.set(model)
			// A share queued while offline keeps its capture id. Never replay a screen action on reconnect.
			const next =
				AsyncResult.isSuccess(input.result) && !AsyncResult.isSuccess($.model.notes)
					? settleShares(landing.evolve({lost: []}))
					: landing
			// A saved copy is drawn before the server answers, so a save it lacks fades in rather than jumps.
			const [before, after] = Array.map([$.model, model], found =>
				Array.map(shownOf(found, $.props.now), Struct.get('id'))
			)
			return isTileOpen(model.route) || Option.isNone(AsyncResult.value($.model.notes)) || Equal.equals(before, after)
				? next
				: next.viewTransition(['design-layout'])
		},
		Open: ($, input) => open($, input.tile),
		Page: ($, input) => $.set(windowed({...$.model, pages: {...$.model.pages, [input.id]: input.result}}, $.props.now)),
		PictureFailed: ($, input) => $.evolve({lost: Array.append($.model.lost, input.key)}),
		Refused: ($, input) => $.evolve({refused: Option.getOrElse(input.refused, () => $.model.refused)}),
		RetryPictures: $ => $.evolve({lost: []}),
		Route: ($, input) =>
			$.set(
				windowed(
					{
						...$.model,
						hasListBehind: isTileOpen(input.route) && ($.model.hasListBehind || !isTileOpen($.model.route)),
						last: Option.orElse(input.route.search.tile, () => $.model.last),
						route: input.route
					},
					$.props.now
				)
			),
		// A native delete already asked. Close only if it still shows the save that was confirmed.
		Run: ($, input) => {
			const next = start($, input.action)
			return Action.isAnyOf(['Delete', 'Discard'])(input.action) &&
				Equal.equals(actedTile(input.action), $.model.route.search.tile)
				? close(next)
				: next
		},
		Settled: ($, input) => {
			const next = $.set(settle($.model, input.action, input.problem))
			// A share let go leaves the phone's queue, which is read again: also one whose note went before the phone knew it had landed.
			if (Action.isAnyOf(['Delete', 'Discard'])(input.action)) return settleShares(next)
			// A drop Stash already kept opens the save it found.
			return pipe(
				input.saved,
				Option.filter(id => Action.isAnyOf(['Capture'])(input.action) && id !== input.action.id),
				Option.match({onNone: () => next, onSome: id => open(next, TileId.make(id))})
			)
		},
		Wake: $ => settleShares($.evolve({lost: []}))
	}
})

export type StashScreen = AppScreen<Component.Headless.Parts<typeof Screen>>

export const StashApp = shellApp({name: 'Stash', props: Schema.Struct({route: WallRoute}), screen: Screen})
