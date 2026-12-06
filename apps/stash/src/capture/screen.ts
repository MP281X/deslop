import {Array, Boolean, Function, Match, Option, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, UiSchema} from 'effect/ui'

import type {Step} from '#app'
import {Action, BackToQueue, clipboardCaptureFields, ReadPaste, Run, StashRoute, showsDetail} from '#reads'

import {Kind, NoteDetail, TagName} from '#notes/contract.ts'
import type {NotesModel} from '#notes/screen.ts'
import {
	allNotes,
	detailRead,
	notesFields,
	queueNotes,
	retryPaste,
	saveDisabled,
	select,
	selectedNote
} from '#notes/screen.ts'
import {CaptureAttempt, CaptureOffer, Clipboard, composeAttempt, openTarget} from '#notes/shared.ts'

export const Message = UiSchema.TaggedEnum({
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
	Open: {id: Schema.String, native: Schema.optionalKey(Schema.Literal(true))},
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

export type Message = typeof Message.Type

function run(action: Action) {
	return pipe(
		Run.make({action}),
		Command.map(problem => Message.Settled({action, problem}))
	)
}

// Starts what the person asked of a note, unless another action is under way.
export function start($: Step, action: Action) {
	if ($.model.pending) return $.model
	if ($.model.deletion !== undefined && !Action.isAnyOf(['Delete'])(action)) return $.model
	return $.evolve({pending: true, problem: undefined}).run(run(action))
}

export function startCapture($: Step, attempt: CaptureAttempt) {
	const pending = $.evolve({attempt, pending: true, problem: undefined})
	if (Schema.is(CaptureAttempt.cases.Compose)(attempt)) {
		return pending.evolve({save: {problem: undefined}}).run(run(Action.cases.Capture.make({attempt})))
	}
	return pending.run(run(Action.cases.Capture.make({attempt})))
}

export function paste($: Step, offer?: CaptureOffer) {
	const generation: NotesModel['generation'] = $.model.generation
	if ($.model.pending || $.model.deletion !== undefined || generation === undefined) return $.model
	return $.evolve({attempt: undefined, pending: true, problem: undefined}).run(
		Command.map(ReadPaste.make({offer}), result => Message.Pasted({generation, ...result}))
	)
}

export function compose($: Step, open: boolean) {
	return $.evolve({composing: open})
}

// A narrowed queue closes the open note on a narrow screen, so the list shows.
export function narrowed($: Step, next: Step) {
	if (showsDetail($.model.route)) return next.run(Command.asNoop(BackToQueue.make({narrowOnly: true})))
	return next
}

// What a toolbar or menu choice does, from the notes on screen.
export function chosen($: Step, id: string) {
	if (id === 'compose') return compose($, true)
	if (id === 'compose-cancel') return compose($, false)
	if (id === 'compose-save') {
		if (!$.model.composing || $.model.generation === undefined || saveDisabled($.model)) return $.model
		return startCapture($, composeAttempt($.model.draft, $.model.generation, $.model.attempt))
	}
	if (id === 'paste') return paste($)
	if (id === 'paste-retry') {
		return Option.match(retryPaste($.model), {onNone: () => $.model, onSome: attempt => startCapture($, attempt)})
	}
	// The queue narrowed by a source choice, or none when the choice names none.
	if (id === 'source-all') return $.set(select({...$.model, kind: undefined}))
	const kind = String.slice(id, 'source-'.length)
	if (String.startsWith(id, 'source-') && Schema.is(Kind)(kind)) return $.set(select({...$.model, kind}))

	// A row's menu item names its note as `verb:id`; the open note's own buttons name only the verb.
	const choice = pipe(
		String.match(id, /^([a-z-]+):(.+)$/u),
		Option.flatMap(found => Option.all({noteId: Array.get(found, 2), verb: Array.get(found, 1)})),
		Option.flatMap(found =>
			pipe(
				queueNotes($.model),
				Array.findFirst(note => note.id === found.noteId),
				Option.orElse(() => Array.findFirst(allNotes($.model), note => note.id === found.noteId)),
				Option.orElse(() =>
					Option.filter(Option.fromUndefinedOr(selectedNote($.model)), note => note.id === found.noteId)
				),
				Option.map(note => ({note, verb: found.verb}))
			)
		),
		Option.orElse(() => Option.map(Option.fromUndefinedOr(selectedNote($.model)), note => ({note, verb: id}))),
		Option.getOrUndefined
	)
	if (choice === undefined) return $.model
	return pipe(
		Match.value(choice.verb),
		Match.when('delete', () => {
			if ($.model.composing || $.model.deletion !== undefined || $.model.generation === undefined || $.model.pending) {
				return $.model
			}
			return $.evolve({deletion: {generation: $.model.generation, id: choice.note.id, name: choice.note.title}})
		}),
		Match.when('regenerate', () => start($, Action.cases.Regenerate.make({id: choice.note.id}))),
		Match.when('share', () =>
			start(
				$,
				Action.cases.Share.make({
					text: Option.getOrUndefined(openTarget(choice.note)) ?? (choice.note.summary || choice.note.title)
				})
			)
		),
		Match.when('open-link', () =>
			Option.match(openTarget(choice.note), {
				onNone: () => $.model,
				onSome: url => start($, Action.cases.OpenLink.make({url}))
			})
		),
		Match.orElse(() => $.model)
	)
}

// The note's reply in the model; a link to a note that isn't saved says so, in place of a silent fallback to the notes.
export function withDetail(model: NotesModel, result: NotesModel['detail']): NotesModel {
	return {
		...model,
		detail: detailRead(model.detail, result),
		problem: Boolean.match(AsyncResult.isSuccess(result) && NoteDetail.isAnyOf(['Missing'])(result.value), {
			onFalse: () => model.problem,
			onTrue: Function.constant('That note isn’t saved in Stash.')
		})
	}
}
