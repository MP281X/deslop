import {Boolean, Effect, Function, Option, Predicate, Schema, Stream, String} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'
import type {View} from 'effect/ui'

import {chooseToolbar} from '@deslop/components/model'
import type {ToolbarAction} from '@deslop/components/model'
import {observe} from '@deslop/runtime/client/atom'
import {blockingFailure, isDeniedCause} from '@deslop/runtime/client/live-stream'
import {observeRead, selection, shellApp, slide} from '@deslop/runtime/client/shell'
import type {AppScreen} from '@deslop/runtime/client/shell'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {Message, start, startCapture, paste, compose, chosen, narrowed} from './capture/screen.ts'
import {
	Action,
	BackToQueue,
	ReadDraft,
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

import {NoteDetail, NoteId, TagName} from '#notes/contract.ts'
import {
	NotesModel,
	initialNotes,
	changeSearch,
	detailRead,
	gallerySource,
	gatedReads,
	notesScreen,
	queueRead,
	searchQuery,
	searchRead,
	select
} from '#notes/screen.ts'
import {CaptureAttempt, pasteAttempt} from '#notes/shared.ts'

export type Step = Component.Step<NotesModel, Message, never>

const Screen = Component.define({
	message: Message,
	model: NotesModel,
	name: 'Stash',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: StashRoute})
}).make({
	init: $ => $.set(initialNotes($.props.route)).run(Command.map(ReadDraft.make({}), text => Message.Restored({text}))),
	parts: (p, model) => {
		const notFound = StashRoute.isAnyOf(['NotFound'])(model.route)
		return {
			...notesScreen(model, p.props.now),
			choose: p.part(chooseToolbar<Message>(Message.Choose)),
			clearFilters: p.part((el, event: string) => el.on(event, Message.ClearFilters())),
			clearSearch: p.part((el, event: string) => el.on(event, Message.ClearSearch())),
			clipboardReady: model.generation !== undefined && model.deletion === undefined,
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
				el.on(event, payload => {
					if (event === 'change' && Predicate.hasProperty(payload, 'value')) {
						if (Schema.is(TagName)(payload.value)) return Message.FilterTag({tag: payload.value})
						return Message.FilterTag({tag: undefined})
					}
					if (tag === model.tag) return Message.FilterTag({tag: undefined})
					return Message.FilterTag({tag})
				})
			),
			interactiveNote: model.selectedId !== undefined && model.selectedId === model.interactiveNote,
			openLink: p.part((el, event: string, url: string) =>
				el.on(event, Message.Run({action: Action.cases.OpenLink.make({url})}))
			),
			openNativeNote: p.part((el, event: string, id: string) => el.on(event, Message.Open({id, native: true}))),
			paste: p.part((el, event: string) => el.on(event, Message.Choose({id: 'paste'}))),
			// A blocking refusal or outage on the account, or a refusal of the notes, is what the shell judges; a route that is not one comes first.
			reads: Boolean.match(notFound, {onFalse: () => gatedReads(model), onTrue: () => []}),
			retryPaste: p.part((el, event: string) => el.on(event, Message.Choose({id: 'paste-retry'}))),
			routeMissing: notFound,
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
		Back: $ => {
			if ($.model.composing) {
				return Boolean.match($.model.pending, {onFalse: () => compose($, false), onTrue: () => $.model})
			}
			return $.run(Command.asNoop(BackToQueue.make({narrowOnly: false})))
		},
		Choose: ($, input) => {
			if (input.id !== 'all-notes') return chosen($, input.id)
			// The app's icon opens every note: no source, tag or search narrows them.
			return narrowed($, $.set(changeSearch({...$.model, kind: undefined, tag: undefined}, '')))
		},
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
					Missing: () => Option.some(StashRoute.Home({search: {}})),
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
		FilterTag: ($, input) => narrowed($, $.set(select({...$.model, tag: input.tag}))),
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
			const step = compose($, false)
			if (input.native) return step.evolve({interactiveNote: input.id}).run(Command.asNoop(navigate))
			return step.run(Command.asNoop(navigate))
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
