import {Command, Component, Router, Subscription, UiSchema} from '@effect/ui'
import type {View} from '@effect/ui'

import {Array, Boolean, Effect, Function, Option, Predicate, Schema, Stream, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {chooseToolbar} from '@deslop/components/model'
import type {ToolbarAction} from '@deslop/components/model'
import {observe} from '@deslop/runtime/client/atom'
import {blockingFailure, isDeniedCause} from '@deslop/runtime/client/live-stream'
import {observeRead, selection, shellApp, slide} from '@deslop/runtime/client/shell'
import type {AppScreen} from '@deslop/runtime/client/shell'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {
	Action,
	BackToQueue,
	clipboardCaptureFields,
	ReadDraft,
	ReadPaste,
	Run,
	StashReads,
	StashRoute,
	StoreDraft,
	Wake,
	activated,
	clipboardCaptures,
	dropped,
	noteOf,
	showsDetail
} from './reads.ts'

import {Kind, NoteDetail, NoteId, TagName} from '#notes/contract.ts'
import type {NoteItem} from '#notes/contract.ts'
import {
	NotesModel,
	allNotes,
	changeSearch,
	detailRead,
	gallerySource,
	gatedReads,
	notesFields,
	notesScreen,
	queueNotes,
	queueRead,
	searchQuery,
	searchRead,
	select,
	selectedNote
} from '#notes/screen.ts'
import {CaptureAttempt, CaptureOffer, Clipboard, composeAttempt, pasteAttempt, openTarget} from '#notes/shared.ts'

const Message = UiSchema.TaggedEnum({
	Account: {result: notesFields.account},
	Back: {},
	Choose: {id: Schema.String},
	ClearFilters: {},
	ClearSearch: {},
	ClipboardAccepted: clipboardCaptureFields,
	Compose: {open: Schema.Boolean},
	ConfirmDelete: {},
	Credentials: {generation: Schema.Int},
	Detail: {result: notesFields.detail, revision: Schema.Int},
	DismissDelete: {},
	DismissProblem: {},
	DismissSaveProblem: {},
	Draft: {text: Schema.String},
	Dropped: {offer: CaptureOffer},
	FilterTag: {tag: Schema.UndefinedOr(TagName)},
	Gallery: {result: notesFields.gallery, revision: Schema.Int, source: Schema.String},
	Notes: {result: notesFields.notes},
	Open: {id: Schema.String},
	Pasted: {generation: Schema.Int, input: Schema.optional(Clipboard), problem: Schema.optional(Schema.String)},
	Problem: {text: Schema.UndefinedOr(Schema.String)},
	Restored: {text: Schema.String},
	Route: {route: StashRoute},
	Run: {action: Action},
	SavedSignOut: {value: Schema.Boolean},
	Search: {result: notesFields.search.fields.result, revision: Schema.Int},
	SearchText: {text: Schema.String},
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
		return Action.cases.Share.make({text: Option.getOrUndefined(openTarget(note)) ?? (note.summary || note.title)})
	}
	if (verb === 'open-link') {
		return pipe(
			openTarget(note),
			Option.map(url => Action.cases.OpenLink.make({url})),
			Option.getOrUndefined
		)
	}
	return undefined
}

// A row's menu item names its note as `verb:id`; the open note's own buttons name only the verb.
function readerChoice(model: NotesModel, id: string) {
	return pipe(
		String.match(/^([a-z-]+):(.+)$/u)(id),
		Option.flatMap(found => Option.all({noteId: Array.get(found, 2), verb: Array.get(found, 1)})),
		Option.flatMap(found =>
			pipe(
				queueNotes(model),
				Array.findFirst(note => note.id === found.noteId),
				Option.orElse(() => Array.findFirst(allNotes(model), note => note.id === found.noteId)),
				Option.orElse(() =>
					Option.filter(Option.fromUndefinedOr(selectedNote(model)), note => note.id === found.noteId)
				),
				Option.map(note => ({note, verb: found.verb}))
			)
		),
		Option.orElse(() => Option.map(Option.fromUndefinedOr(selectedNote(model)), note => ({note, verb: id}))),
		Option.getOrUndefined
	)
}

// Starts what the person asked of a note, unless another action is under way.
function start($: Step, action: Action) {
	if ($.model.pending) return $.model
	if ($.model.deletion !== undefined && !Action.isAnyOf(['Delete'])(action)) return $.model
	return $.evolve({pending: true, problem: undefined}).run(run(action))
}

function startCapture($: Step, attempt: CaptureAttempt) {
	const pending = $.evolve({attempt, pending: true, problem: undefined})
	if (Schema.is(CaptureAttempt.cases.Compose)(attempt)) {
		return pending.evolve({save: {problem: undefined}}).run(run(Action.cases.Capture.make({attempt})))
	}
	return pending.run(run(Action.cases.Capture.make({attempt})))
}

function save($: Step) {
	if (
		$.model.pending ||
		$.model.generation === undefined ||
		!$.model.composing ||
		String.isEmpty(String.trim($.model.draft))
	) {
		return $.model
	}
	return startCapture($, composeAttempt($.model.draft, $.model.generation, $.model.attempt))
}

function paste($: Step, offer?: CaptureOffer) {
	const generation: NotesModel['generation'] = $.model.generation
	if ($.model.pending || $.model.deletion !== undefined || generation === undefined) return $.model
	return $.evolve({attempt: undefined, pending: true, problem: undefined}).run(
		Command.map(ReadPaste.make({offer}), result => Message.Pasted({generation, ...result}))
	)
}

function compose($: Step, open: boolean) {
	return $.evolve({composing: open})
}

// The queue narrowed by a source choice, or none when the choice names none.
function filtered($: Step, id: string) {
	if (id === 'source-all') return $.set(select({...$.model, kind: undefined}))
	const kind = String.slice('source-'.length)(id)
	if (String.startsWith('source-')(id) && Schema.is(Kind)(kind)) return $.set(select({...$.model, kind}))
	return undefined
}

function requestDelete($: Step, note: NoteItem) {
	if ($.model.composing || $.model.deletion !== undefined || $.model.generation === undefined || $.model.pending) {
		return $.model
	}
	return $.evolve({deletion: {generation: $.model.generation, id: note.id, name: note.title}})
}

// What a toolbar or menu choice does, from the notes on screen.
function chosen($: Step, id: string) {
	if (id === 'compose') return compose($, true)
	if (id === 'compose-cancel') return compose($, false)
	if (id === 'compose-save') return save($)
	if (id === 'paste') return paste($)
	if (id === 'paste-retry') {
		if (!$.model.pending && Schema.is(CaptureAttempt.cases.Paste)($.model.attempt)) {
			return startCapture($, $.model.attempt)
		}
		return $.model
	}
	const narrowed = filtered($, id)
	if (narrowed !== undefined) return narrowed
	const choice = readerChoice($.model, id)
	if (choice === undefined) return $.model
	if (choice.verb === 'delete') return requestDelete($, choice.note)
	const action = noteAction(choice.note, choice.verb)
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
			attempt: undefined,
			composing: false,
			detail: AsyncResult.initial(),
			draft: '',
			gallery: AsyncResult.initial(),
			generation: undefined,
			kind: undefined,
			notes: AsyncResult.initial(),
			pending: false,
			problem: undefined,
			revision: 0,
			route: $.props.route,
			save: undefined,
			search: {result: AsyncResult.initial(), revision: 0, text: ''},
			selectedId: noteOf($.props.route),
			tag: undefined
		}).run(Command.map(ReadDraft.make({}), text => Message.Restored({text}))),
	parts: (p, model) => {
		const notFound = StashRoute.isAnyOf(['NotFound'])(model.route)
		const notes = notesScreen(model, p.props.now)
		return {
			...notes,
			choose: p.part(chooseToolbar<Message>(Message.Choose)),
			clearFilters: p.part((el, event: string) => el.on(event, Message.ClearFilters())),
			clearSearch: p.part((el, event: string) => el.on(event, Message.ClearSearch())),
			confirmDelete: p.part((el, event: string) => el.on(event, Message.ConfirmDelete())),
			deletion: model.deletion,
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
			dismissDelete: p.part((el, event: string) => el.on(event, Message.DismissDelete())),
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
			retryPaste: p.part((el, event: string) => el.on(event, Message.Choose({id: 'paste-retry'}))),
			routeMissing: notFound || notes.detailMissing,
			save: p.part((el, event: string) => el.on(event, Message.Choose({id: 'compose-save'}))),
			savedQueue: isSavedRead(model.notes),
			searchInput: p.part((el, event: string) =>
				el.on(event, payload => {
					if (Predicate.hasProperty(payload, 'value') && Predicate.isString(payload.value)) {
						return Message.SearchText({text: payload.value})
					}
					return undefined
				})
			),
			selection: selection(p, {
				back: Message.Back(),
				id: noteOf(model.route) ?? 'note',
				open: showsDetail(model.route),
				select: id => Message.Open({id})
			}),
			// The current queue read failed to refresh while its old rows stay shown.
			stale: AsyncResult.isFailure(queueRead(model)) && Option.isNone(blockingFailure(queueRead(model)))
		}
	},
	subscriptions: $ => {
		const admitted =
			Option.isSome(AsyncResult.value($.model.account)) &&
			!(AsyncResult.isFailure($.model.account) && isDeniedCause($.model.account.cause))
		const id = $.model.selectedId
		const query = searchQuery($.model)
		const source = gallerySource($.model)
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
				'credentials',
				Stream.unwrap(
					Effect.map(StashReads, reads => observe(reads.credentials, generation => Message.Credentials({generation})))
				)
			),
			admitted &&
				$.model.generation !== undefined &&
				!$.model.pending &&
				!$.model.composing &&
				$.model.deletion === undefined &&
				$.model.attempt === undefined &&
				Subscription.make('clipboard', $.model.generation, generation =>
					Stream.map(clipboardCaptures(generation), Message.ClipboardAccepted)
				),
			Subscription.make('drop', admitted, available =>
				Stream.map(dropped(available), offer => Message.Dropped({offer}))
			),
			Subscription.make(
				'activation',
				Stream.map(activated, () => Message.Wake())
			),
			admitted &&
				id !== undefined &&
				Subscription.make('detail', $.model.revision, revision =>
					observeRead(
						StashReads.useSync(reads => reads.detailAtoms(id)),
						result => Message.Detail({result, revision})
					)
				),
			Subscription.make(
				'saved-sign-out',
				Stream.unwrap(StashReads.useSync(reads => observe(reads.savedSignOut, value => Message.SavedSignOut({value}))))
			),
			StashRoute.isAnyOf(['Home'])($.model.route) &&
				Subscription.make(
					'notes',
					observeRead(
						StashReads.useSync(reads => reads.notesAtom),
						result => Message.Notes({result})
					)
				),
			admitted &&
				String.isNonEmpty(query) &&
				Subscription.make('search', $.model.search.revision, revision =>
					observeRead(
						StashReads.useSync(reads => reads.searchAtom(query)),
						result => Message.Search({result, revision})
					)
				),
			admitted &&
				id !== undefined &&
				source !== undefined &&
				Subscription.make('gallery', [$.model.revision, source] as const, key =>
					observeRead(
						StashReads.useSync(reads => reads.galleryAtoms({id, source: key[1]})),
						result => Message.Gallery({result, revision: key[0], source: key[1]})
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
				attempt: undefined,
				deletion: undefined,
				detail: AsyncResult.initial(),
				gallery: AsyncResult.initial(),
				notes: AsyncResult.initial(),
				revision: $.model.revision + 1,
				search: {...$.model.search, result: AsyncResult.initial(), revision: $.model.search.revision + 1},
				selectedId: noteOf($.model.route)
			})
		},
		Back: $ => $.run(Command.asNoop(BackToQueue.make({narrowOnly: false}))),
		Choose: ($, input) => chosen($, input.id),
		ClearFilters: $ => $.set(changeSearch({...$.model, kind: undefined, tag: undefined}, '')),
		ClearSearch: $ => $.set(changeSearch($.model, '')),
		ClipboardAccepted: ($, input) => {
			if (
				$.model.generation !== input.generation ||
				$.model.pending ||
				$.model.composing ||
				$.model.deletion !== undefined ||
				$.model.attempt !== undefined
			) {
				return $.model
			}
			if (input.input !== undefined) return startCapture($, pasteAttempt(input.input, input.generation))
			if (input.problem !== undefined) return $.evolve({problem: input.problem})
			return $.model
		},
		Compose: ($, input) => compose($, input.open),
		ConfirmDelete: $ => {
			if ($.model.deletion === undefined || $.model.deletion.generation !== $.model.generation) return $.model
			return start($, Action.cases.Delete.make({generation: $.model.deletion.generation, id: $.model.deletion.id}))
		},
		Credentials: ($, input) => {
			if ($.model.generation === input.generation) return $.model
			return $.evolve({attempt: undefined, deletion: undefined, generation: input.generation, pending: false})
		},
		Detail: ($, input) => {
			if ($.model.revision !== input.revision) return $.model
			const updated = {...$.model, detail: detailRead($.model.detail, input.result)}
			const next = Boolean.match(gallerySource(updated) === gallerySource($.model), {
				onFalse: () => ({...updated, gallery: AsyncResult.initial()}),
				onTrue: () => updated
			})
			if (
				!AsyncResult.isSuccess(input.result) ||
				noteOf($.model.route) === undefined ||
				noteOf($.model.route) !== $.model.selectedId
			) {
				return $.set(next)
			}
			return Option.match(
				NoteDetail.match(input.result.value, {
					Joined: found => Option.some(StashRoute.Home({search: {note: found.into, pane: 'detail'}})),
					Missing: () => Option.none<StashRoute>(),
					Present: () => Option.none<StashRoute>(),
					Removed: () => Option.some(StashRoute.Home({search: {}}))
				}),
				{
					onNone: () => $.set(next),
					onSome: target =>
						$.set(select({...next, route: target})).run(Command.asNoop(Router.replace(StashRoute, target)))
				}
			)
		},
		DismissDelete: $ =>
			Boolean.match($.model.pending, {onFalse: () => $.evolve({deletion: undefined}), onTrue: () => $.model}),
		DismissProblem: $ => {
			if (!$.model.composing && $.model.problem === undefined) return $.evolve({save: undefined})
			return $.evolve({
				attempt: Boolean.match(Schema.is(CaptureAttempt.cases.Paste)($.model.attempt), {
					onFalse: () => $.model.attempt,
					onTrue: Function.constUndefined
				}),
				problem: undefined
			})
		},
		DismissSaveProblem: $ => $.evolve({save: undefined}),
		Draft: ($, input) => {
			const next = $.evolve({draft: input.text})
			if (Schema.is(CaptureAttempt.cases.Compose)($.model.attempt) && $.model.attempt.text !== input.text) {
				return next
					.evolve({attempt: undefined, save: undefined})
					.run(Command.asNoop(StoreDraft.make({text: input.text})))
			}
			return next.run(Command.asNoop(StoreDraft.make({text: input.text})))
		},
		Dropped: ($, input) => paste($, input.offer),
		FilterTag: ($, input) => {
			const next = $.set(select({...$.model, tag: input.tag}))
			if (showsDetail($.model.route)) return next.run(Command.asNoop(BackToQueue.make({narrowOnly: true})))
			return next
		},
		Gallery: ($, input) => {
			if ($.model.revision !== input.revision || gallerySource($.model) !== input.source) return $.model
			return $.evolve({gallery: detailRead($.model.gallery, input.result)})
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
		Pasted: ($, input) => {
			if (!$.model.pending || $.model.generation !== input.generation) return $.model
			if (input.input === undefined) return $.evolve({pending: false, problem: input.problem})
			return startCapture($, pasteAttempt(input.input, input.generation))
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
		SavedSignOut: ($, input) => $.evolve({savedSignOut: input.value}),
		Search: ($, input) => $.set(searchRead($.model, input.revision, input.result)),
		SearchText: ($, input) => $.set(changeSearch($.model, input.text)),
		Settled: ($, input) => {
			if (Action.isAnyOf(['Delete'])(input.action)) {
				if (input.action.generation !== $.model.generation) return $.model
				return $.evolve({deletion: undefined, pending: false, problem: input.problem})
			}
			const next = $.evolve({pending: false})
			if (!Action.isAnyOf(['Capture'])(input.action)) return next.evolve({problem: input.problem})
			if (input.action.attempt.generation !== $.model.generation) return $.model
			if (Schema.is(CaptureAttempt.cases.Paste)(input.action.attempt)) {
				if (input.problem === undefined) return next.evolve({attempt: undefined, problem: undefined})
				return next.evolve({problem: input.problem})
			}
			if (input.problem !== undefined) {
				return next.evolve({save: {problem: input.problem}})
			}
			const close = compose(next.evolve({attempt: undefined, problem: undefined, save: undefined}), false)
			if ($.model.draft !== input.action.attempt.text) return close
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
