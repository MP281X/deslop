import {Command, Component, Router, Subscription, UiSchema} from '@effect/ui'
import type {View} from '@effect/ui'

import {Array, Boolean, Function, Option, Predicate, Schema, Stream, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {chooseToolbar} from '@deslop/components/model'
import type {ToolbarAction} from '@deslop/components/model'
import {blockingFailure, isDeniedCause} from '@deslop/runtime/client/live-stream'
import {selection, shellApp, slide} from '@deslop/runtime/client/shell'
import type {AppScreen} from '@deslop/runtime/client/shell'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {
	Action,
	BackToQueue,
	ReadDraft,
	Run,
	StashRoute,
	StoreDraft,
	Wake,
	activated,
	noteOf,
	readStash,
	showsDetail
} from './reads.ts'

import {Kind, NoteId, TagName} from '#notes/contract.ts'
import type {NoteItem} from '#notes/contract.ts'
import {NotesModel, allNotes, gatedReads, notesFields, notesScreen, select} from '#notes/screen.ts'

const Message = UiSchema.TaggedEnum({
	Account: {result: notesFields.account},
	Back: {},
	Body: {id: NoteId, result: notesFields.body},
	Choose: {id: Schema.String},
	ClearFilters: {},
	Compose: {open: Schema.Boolean},
	DismissProblem: {},
	DismissSaveProblem: {},
	Draft: {text: Schema.String},
	FilterTag: {tag: Schema.UndefinedOr(TagName)},
	Media: {id: NoteId, result: notesFields.media},
	Notes: {result: notesFields.notes},
	Open: {id: Schema.String},
	Problem: {text: Schema.UndefinedOr(Schema.String)},
	Restored: {text: Schema.String},
	Route: {route: StashRoute},
	Run: {action: Action},
	Settled: {action: Action, problem: Schema.UndefinedOr(Schema.String)},
	Wake: {}
})

type Message = typeof Message.Type

type Step = Component.Step<NotesModel, Message, never>

function run(action: Action) {
	return pipe(
		Run.make({action}),
		Command.map(problem => Message.Settled({action, problem}))
	)
}

function noteAction(note: NoteItem, verb: string) {
	if (verb === 'regenerate') return Action.cases.Regenerate.make({id: note.id})
	if (verb === 'share') {
		return Action.cases.Share.make({text: Option.getOrUndefined(note.url) ?? (note.summary || note.title)})
	}
	if (verb === 'open-link') {
		return pipe(
			note.url,
			Option.map(url => Action.cases.OpenLink.make({url})),
			Option.getOrUndefined
		)
	}
	return undefined
}

// A row's menu item names its note as `verb:id`; the open note's own buttons name only the verb.
function readerAction(model: NotesModel, id: string) {
	return pipe(
		String.match(/^([a-z-]+):(.+)$/u)(id),
		Option.flatMap(found => Option.all({noteId: Array.get(found, 2), verb: Array.get(found, 1)})),
		Option.flatMap(found =>
			pipe(
				allNotes(model),
				Array.findFirst(note => note.id === found.noteId),
				Option.map(note => noteAction(note, found.verb))
			)
		),
		Option.getOrElse(() =>
			pipe(
				Option.fromUndefinedOr(model.selected),
				Option.map(note => noteAction(note, id)),
				Option.getOrUndefined
			)
		)
	)
}

// Starts what the person asked of a note, unless another action is under way.
function start($: Step, action: Action) {
	if ($.model.pending) return $.model
	if (Action.isAnyOf(['Capture'])(action)) {
		if (!$.model.composing || String.isEmpty(String.trim(action.text))) return $.model
		return $.evolve({pending: true, save: {problem: undefined}}).run(run(action))
	}
	return $.evolve({pending: true, problem: undefined}).run(run(action))
}

function compose($: Step, open: boolean) {
	return $.evolve({composing: open, save: undefined})
}

// The queue narrowed by a source choice, or none when the choice names none.
function filtered($: Step, id: string) {
	if (id === 'source-all') return $.set(select({...$.model, kind: undefined}))
	const kind = String.slice('source-'.length)(id)
	if (String.startsWith('source-')(id) && Schema.is(Kind)(kind)) return $.set(select({...$.model, kind}))
	return undefined
}

// What a toolbar or menu choice does, from the notes on screen.
function chosen($: Step, id: string) {
	if (id === 'compose') return compose($, true)
	if (id === 'compose-cancel') return compose($, false)
	if (id === 'compose-save') return start($, Action.cases.Capture.make({text: $.model.draft}))
	if (id === 'paste') return start($, Action.cases.Paste.make({}))
	const narrowed = filtered($, id)
	if (narrowed !== undefined) return narrowed
	const action = readerAction($.model, id)
	if (action === undefined) return $.model
	return start($, action)
}

const Screen = Component.define({
	message: Message,
	model: NotesModel,
	name: 'Stash',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: StashRoute})
}).make({
	init: $ =>
		$.set({
			account: AsyncResult.initial(),
			body: AsyncResult.initial(),
			composing: false,
			draft: '',
			kind: undefined,
			media: AsyncResult.initial(),
			notes: AsyncResult.initial(),
			pending: false,
			problem: undefined,
			revision: 0,
			route: $.props.route,
			save: undefined,
			selected: undefined,
			tag: undefined
		}).run(Command.map(ReadDraft.make({}), text => Message.Restored({text}))),
	parts: (p, model) => {
		const notFound = StashRoute.isAnyOf(['NotFound'])(model.route)
		const notes = notesScreen(model, p.props.now)
		return {
			...notes,
			choose: p.part(chooseToolbar<Message>(Message.Choose)),
			clearFilters: p.part((el, event: string) => el.on(event, Message.ClearFilters())),
			dismiss: p.part((el, event: string) =>
				el.on(
					event,
					Message.Compose({open: false}),
					Boolean.match(event === 'cancel', {
						onFalse: Function.constUndefined,
						onTrue: () => ({preventDefault: true as const})
					})
				)
			),
			dismissProblem: p.part((el, event: string) => el.on(event, Message.DismissProblem())),
			dismissSaveProblem: p.part((el, event: string) => el.on(event, Message.DismissSaveProblem())),
			draftInput: p.part((el, event: string) =>
				el.on(event, payload => {
					if (Predicate.hasProperty(payload, 'value') && Predicate.isString(payload.value)) {
						return Message.Draft({text: payload.value})
					}
					return undefined
				})
			),
			filter: p.part((el, event: string, tag?: TagName) =>
				el.on(
					event,
					Message.FilterTag({
						tag: Boolean.match(tag === model.tag, {onFalse: () => tag, onTrue: Function.constUndefined})
					})
				)
			),
			openLink: p.part((el, event: string, url: string) =>
				el.on(event, Message.Run({action: Action.cases.OpenLink.make({url})}))
			),
			paste: p.part((el, event: string) => el.on(event, Message.Choose({id: 'paste'}))),
			// A blocking refusal or outage on the account, or a refusal of the notes, is what the shell judges; a route that is not one comes first.
			reads: Boolean.match(notFound, {onFalse: () => gatedReads(model), onTrue: () => []}),
			routeMissing: notFound || notes.detailMissing,
			save: p.part((el, event: string) =>
				el.on(event, Message.Run({action: Action.cases.Capture.make({text: model.draft})}))
			),
			selection: selection(p, {
				back: Message.Back(),
				id: noteOf(model.route) ?? 'note',
				open: showsDetail(model.route),
				select: id => Message.Open({id})
			}),
			// The notes failed to refresh while the old ones stay shown.
			stale: AsyncResult.isFailure(model.notes) && Option.isNone(blockingFailure(model.notes))
		}
	},
	subscriptions: $ => {
		const admitted =
			Option.isSome(AsyncResult.value($.model.account)) &&
			!(AsyncResult.isFailure($.model.account) && isDeniedCause($.model.account.cause))
		const item = pipe(
			Option.fromUndefinedOr($.model.selected),
			Option.filter(() => admitted),
			Option.getOrUndefined
		)
		return [
			Router.subscription(StashRoute, $.model.route, route => Message.Route({route})),
			Subscription.make(
				'account',
				readStash(
					reads => reads.account,
					result => Message.Account({result})
				)
			),
			Subscription.make(
				'activation',
				Stream.map(activated, () => Message.Wake())
			),
			admitted &&
				Subscription.make(
					'notes',
					readStash(
						reads => reads.notesAtom,
						result => Message.Notes({result})
					)
				),
			item !== undefined &&
				Subscription.make('body', [item.id, $.model.revision], () =>
					readStash(
						reads => reads.bodyAtoms(item),
						result => Message.Body({id: item.id, result})
					)
				),
			item !== undefined &&
				Subscription.make('media', [item.id, $.model.revision], () =>
					readStash(
						reads => reads.mediaAtoms(item),
						result => Message.Media({id: item.id, result})
					)
				)
		]
	},
	update: {
		Account: ($, input) => {
			if (!(AsyncResult.isFailure(input.result) && isDeniedCause(input.result.cause))) {
				return $.evolve({account: input.result})
			}
			return $.evolve({
				account: input.result,
				body: AsyncResult.initial(),
				media: AsyncResult.initial(),
				notes: AsyncResult.initial(),
				selected: undefined
			})
		},
		Back: $ => $.run(Command.asNoop(BackToQueue.make({narrowOnly: false}))),
		Body: ($, input) => {
			if (
				$.model.selected?.id !== input.id ||
				(AsyncResult.isInitial(input.result) && !AsyncResult.isInitial($.model.body))
			) {
				return $.model
			}
			if (AsyncResult.isFailure(input.result) && !isDeniedCause(input.result.cause)) {
				return $.evolve({
					body: AsyncResult.failureWithPrevious(input.result.cause, {previous: Option.some($.model.body)})
				})
			}
			return $.evolve({body: input.result})
		},
		Choose: ($, input) => chosen($, input.id),
		ClearFilters: $ => $.set(select({...$.model, kind: undefined, tag: undefined})),
		Compose: ($, input) => compose($, input.open),
		DismissProblem: $ => $.evolve({problem: undefined}),
		DismissSaveProblem: $ => $.evolve({save: undefined}),
		Draft: ($, input) => $.evolve({draft: input.text}).run(Command.asNoop(StoreDraft.make({text: input.text}))),
		FilterTag: ($, input) => {
			const next = $.set(select({...$.model, tag: input.tag}))
			if (showsDetail($.model.route)) return next.run(Command.asNoop(BackToQueue.make({narrowOnly: true})))
			return next
		},
		Media: ($, input) => {
			if ($.model.selected?.id !== input.id) return $.model
			return $.evolve({media: input.result})
		},
		Notes: ($, input) => $.set(select({...$.model, notes: input.result})),
		Open: ($, input) => {
			if (!StashRoute.isAnyOf(['Home'])($.model.route) || !Schema.is(NoteId)(input.id)) return $.model
			const route = StashRoute.Home({search: {note: input.id, pane: 'detail'}})
			const navigate = Boolean.match(showsDetail($.model.route), {
				onFalse: () => Router.push(StashRoute, route),
				onTrue: () => Router.replace(StashRoute, route)
			})
			return compose($, false).run(Command.asNoop(navigate))
		},
		Problem: ($, input) => {
			if (input.text === undefined) return $.model
			return $.evolve({problem: input.text})
		},
		Restored: ($, input) => $.evolve({draft: input.text}),
		Route: ($, input) => {
			const next = $.set(select({...$.model, route: input.route}))
			if (showsDetail(input.route) !== showsDetail($.model.route)) {
				return slide(next, showsDetail, $.model.route, input.route)
			}
			return next.viewTransition(['design-layout'])
		},
		Run: ($, input) => start($, input.action),
		Settled: ($, input) => {
			const next = $.evolve({pending: false})
			if (!Action.isAnyOf(['Capture'])(input.action)) return next.evolve({problem: input.problem})
			if (input.problem !== undefined) {
				if ($.model.save === undefined) return next
				return next.evolve({save: {problem: input.problem}})
			}
			const close = compose(next.evolve({problem: undefined}), false)
			if ($.model.draft !== input.action.text) return close
			return close.evolve({draft: ''}).run(Command.asNoop(StoreDraft.make({text: ''})))
		},
		Wake: $ => $.run(Command.map(Wake.make({refresh: true}), text => Message.Problem({text})))
	}
})

export type StashScreen = Omit<AppScreen<Component.Headless.Parts<typeof Screen>>, 'queueActions'> & {
	readonly queueActions: readonly ToolbarAction[]
}
export type Reader = NonNullable<StashScreen['detail']>

const app = shellApp({
	every: '1 minute',
	missing: 'Page not found',
	name: 'Stash',
	props: Schema.Struct({route: StashRoute}),
	screen: Screen
})

export function StashApp<V extends View.Elements, R>(
	elements: View.Vocabulary<V>,
	view: (h: View.WithTags<never, unknown, V>, screen: StashScreen) => View.Content<never, R>
) {
	return app(elements, (h, screen) =>
		view(h, {
			...screen,
			choose: (el, event, idOf) =>
				screen.accountSignOut.press(
					screen.choose(el, event, idOf),
					event,
					payload => !screen.pending && idOf(payload) === 'sign-out'
				),
			queueActions: screen.queueActions(screen.accountSignOut.pending)
		})
	)
}
