import {Array, Boolean, Filter, Function, Option, Predicate, Schema, String, pipe} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {
	PaletteAction,
	RowData,
	Selection,
	SymbolName,
	ToolbarAction,
	ToolbarMenuItem
} from '@deslop/components/model'
import {blockingFailure, isDeniedCause, needsSignInCause} from '@deslop/runtime/client/live-stream'
import {SAVED_VIEW, isSavedRead} from '@deslop/runtime/client/snapshot'
import {UserId} from '@deslop/runtime/shared/auth'
import {ageOf, monthOf} from '@deslop/runtime/shared/format'

import {AuthReadFailure, Reader, readValue} from '#reads'

import {PeopleReadError, Person} from './contract.ts'
import type {Account} from './contract.ts'

import type {SessionLabel} from '#sessions/screen.ts'

const PeopleRead = AsyncResult.Schema({
	error: Schema.Union([AuthReadFailure, PeopleReadError]),
	success: Schema.Array(Person)
})
export type PeopleRead = typeof PeopleRead.Type

type AdmissionSource = typeof AdmissionSource.Type
const AdmissionSource = Schema.Literals(['row', 'detail'])
export type AdmissionTarget = typeof AdmissionTarget.Type
const AdmissionTarget = Schema.Struct({id: UserId, source: AdmissionSource})
export type Admission = typeof Admission.Type
const Admission = Schema.Struct({
	...AdmissionTarget.fields,
	error: Schema.optionalKey(Schema.String),
	pending: Schema.Boolean
})

// The people an admin sees, the filter on them, the answer to a request for access and the person they are asked to confirm denying, with the messages that fill them.
export const peopleFields = {
	admission: Schema.optional(Admission),
	denying: Schema.optional(AdmissionTarget),
	people: PeopleRead,
	waitingOnly: Schema.Boolean
}
export const peopleMessages = {
	Admission: {error: Schema.optionalKey(Schema.String), id: UserId, viewer: UserId},
	CancelDeny: {},
	Choose: {id: Schema.String, source: AdmissionSource},
	ConfirmDeny: {},
	People: {result: PeopleRead, viewer: UserId},
	Select: {id: UserId}
}

export type Mark = typeof Mark.Type
export const Mark = Schema.TaggedUnion({
	Avatar: {initial: Schema.String, url: Schema.optional(Schema.String)},
	Device: {device: Schema.Literals(['phone', 'computer'])},
	Glyph: {symbol: Schema.Literals(['clock'] satisfies readonly SymbolName[])}
})

// A row, its mark and, for a person waiting to join, the answers to their request.
export type AuthRow = {
	item: RowData
	mark: Mark
	session?: SessionLabel
	answers?: readonly AdmissionItem[]
	current?: boolean
	// Its answer is on its way: the row shows progress and takes no more.
	pending?: boolean
}

// A titled card of entries, or an untitled one.
export type Group = {title: string; entries: readonly Entry[]}

// What a detail pane holds: the person's headline, its cards and the notices below them.
export type Detail = {person?: AuthRow; groups: readonly Group[]; notes: readonly Entry[]}

// Until the first read settles, a person not yet known shows no placeholder cards.
export function withoutColdPlaceholders(detail: Detail, cold: boolean): Detail {
	if (!cold || detail.person !== undefined) return detail
	return {
		...detail,
		groups: Array.filter(detail.groups, card => Array.some(card.entries, entry => entry.kind !== 'skeleton'))
	}
}

export type RetryTarget = typeof RetryTarget.Type
const RetryTarget = Schema.Union([Reader, Schema.Literal('sign-out')])

export type Notice = {kind: 'notice'; text: string; retry?: RetryTarget}
export type Entry =
	| {kind: 'row'; row: AuthRow}
	| {kind: 'skeleton'; id: string}
	| {kind: 'empty'; text: string; filtered?: boolean}
	| Notice

export function empty(text: string) {
	return {kind: 'empty', text} satisfies Entry
}

export function notice(text: string, retry?: RetryTarget) {
	return {kind: 'notice', text, ...(retry !== undefined && {retry})} satisfies Notice
}

export function admissionError(error: unknown) {
	if (Predicate.hasProperty(error, 'message') && String.isString(error.message)) return error.message
	return 'Couldn’t answer the access request'
}

// A request still waiting hides the person open beside it; a filter with nothing waiting hides no one.
export function personHidden(people: PeopleRead, waitingOnly: boolean, id: UserId) {
	return (
		waitingOnly &&
		Option.exists(
			readValue(people),
			rows =>
				Array.some(rows, person => person.role === 'Waiting') &&
				!Array.some(rows, person => person.id === id && person.role === 'Waiting')
		)
	)
}

function admissionNotice(id: UserId, source: AdmissionSource, admission?: Admission) {
	if (admission?.source !== source || admission.id !== id || admission.error === undefined) return undefined
	return notice(admission.error)
}

export function row(item: AuthRow) {
	return {kind: 'row', row: item} satisfies Entry
}

export function loading(reader: Reader, count: number) {
	return Array.makeBy(count, index => ({id: `loading-${reader}-${index}`, kind: 'skeleton'}) satisfies Entry)
}

export function problem(result: AsyncResult.AsyncResult<unknown, unknown>, reader: Reader) {
	if (isSavedRead(result)) return [notice(SAVED_VIEW, reader)]
	const failure = Option.getOrUndefined(blockingFailure(result))
	if (failure !== undefined) {
		if (needsSignInCause(failure)) return [notice('Signing in…')]
		if (isDeniedCause(failure)) return [notice('Access denied')]
		return [notice(`Couldn’t load ${reader}`, reader)]
	}
	if (AsyncResult.isFailure(result)) return [notice(`Couldn’t refresh ${reader}`, reader)]
	return []
}

export function group(title: string, entries: readonly Entry[]) {
	return {entries, title} satisfies Group
}

function lineOf(parts: readonly unknown[]) {
	return pipe(parts, Array.filter(String.isString), Array.join(' · '))
}

export function personRow(person: Account, membership?: Person, now?: DateTime.Utc) {
	const username = Option.isSome(person.fullName) && `@${person.name}`
	const waiting = person.role === 'Waiting'
	return {
		item: {
			id: person.id,
			line: lineOf([
				username,
				pipe(
					person.id,
					String.startsWith('github:'),
					Boolean.match({onFalse: Function.constant('Tailnet'), onTrue: Function.constant('GitHub')})
				),
				person.role === 'Admin' && 'admin'
			]),
			problem: Boolean.match(waiting, {
				onFalse: Function.constUndefined,
				onTrue: () => ({reason: lineOf([username, 'Waiting for approval']), status: 'warning' as const})
			}),
			title: Option.getOrElse(person.fullName, () => person.name),
			trailing: Option.getOrUndefined(
				Option.flatMap(Option.fromUndefinedOr(membership), member => {
					if (waiting && now !== undefined) {
						return pipe(
							member.requestedAt,
							Option.orElse(() => member.since),
							Option.map(at => ageOf(at, now))
						)
					}
					return Option.map(member.since, monthOf)
				})
			)
		},
		mark: Mark.cases.Avatar.make({
			initial: String.toUpperCase(String.slice(person.name, 0, 1)),
			url: pipe(
				String.match(person.id, /^github:([1-9]\d*)$/u),
				Option.map(id => `https://avatars.githubusercontent.com/u/${id[1]}?s=96`),
				Option.getOrUndefined
			)
		})
	} satisfies AuthRow
}

export type AdmissionItem = ToolbarMenuItem & {symbol: SymbolName}

// Each ID names the person it answers, so a row's menu and the detail's buttons run the same way.
function admissionItems(person: Account, pending: boolean) {
	return [
		{destructive: true, disabled: pending, id: `deny:${person.id}`, label: `Deny @${person.name}`, symbol: 'xmark'},
		{disabled: pending, id: `approve:${person.id}`, label: `Approve @${person.name}`, symbol: 'checkmark'}
	] satisfies readonly AdmissionItem[]
}

export function admissionOf(id: string) {
	return pipe(
		id,
		String.match(/^(approve|deny):(.+)$/u),
		Option.flatMap(found =>
			Option.map(Schema.decodeUnknownOption(UserId)(found[2]), user => ({allow: found[1] === 'approve', id: user}))
		)
	)
}

// The sheet that asks before a waiting person is denied, for as long as they are still waiting.
export function denialOf(people: PeopleRead, target?: AdmissionTarget) {
	return pipe(
		readValue(people),
		Option.flatMap(rows => Array.findFirst(rows, person => person.id === target?.id && person.role === 'Waiting')),
		Option.map(person => ({label: `Deny @${person.name}?`})),
		Option.getOrUndefined
	)
}

// The people an admin lists, the viewer in their own account's words: those in, then those waiting for approval.
export function peopleGroups(
	people: PeopleRead,
	waitingOnly: boolean,
	viewer: Account,
	now: DateTime.Utc,
	notices: readonly Entry[],
	admission?: Admission
): readonly Group[] {
	return Option.match(readValue(people), {
		onNone: () =>
			Boolean.match(Array.isReadonlyArrayEmpty(notices), {onFalse: () => [group('', notices)], onTrue: () => []}),
		onSome: rows => {
			const shown = Boolean.match(waitingOnly, {
				onFalse: () => rows,
				onTrue: () => Array.filter(rows, person => person.role === 'Waiting')
			})
			if (Array.isReadonlyArrayEmpty(shown)) {
				return [
					group('', [
						Boolean.match(waitingOnly, {
							onFalse: () => empty('No people'),
							onTrue: () => ({...empty('No requests for approval'), filtered: true})
						}),
						...notices
					])
				]
			}
			function entriesOf(waiting: boolean) {
				return pipe(
					shown,
					Array.filter(person => (person.role === 'Waiting') === waiting),
					Array.flatMap(person => {
						const made = personRow(
							Boolean.match(person.id === viewer.id, {onFalse: () => person, onTrue: () => viewer}),
							person,
							now
						)
						if (!waiting) return [row(made)]
						const entry = row({...made, answers: admissionItems(person, admission?.pending === true)})
						const failure = admissionNotice(person.id, 'row', admission)
						if (failure === undefined) return [entry]
						return [entry, failure]
					})
				)
			}
			return Array.filter(
				[group('People', entriesOf(false)), group('Waiting', entriesOf(true)), group('', notices)],
				found => Array.isReadonlyArrayNonEmpty(found.entries)
			)
		}
	})
}

// The groups with those waiting for approval last.
export function waitingLast(groups: readonly Group[]): readonly Group[] {
	return Array.flatten(
		Array.partition(
			groups,
			Filter.fromPredicate(found => found.title === 'Waiting')
		)
	)
}

// The first request still waiting, as the row to open from the top of the list.
export function firstRequest(groups: readonly Group[]) {
	return pipe(
		groups,
		Array.findFirst(found => found.title === 'Waiting'),
		Option.flatMap(found => Array.findFirst(found.entries, entry => entry.kind === 'row'))
	)
}

export function filterAction(waitingOnly: boolean) {
	return {
		id: 'people',
		label: 'People options',
		menu: [
			{checked: !waitingOnly, id: 'all', label: 'All people', palette: true},
			{checked: waitingOnly, id: 'waiting', label: 'Waiting for approval', palette: true}
		],
		symbol: 'line.3.horizontal.decrease'
	} satisfies ToolbarAction
}

// Each person as a command, to open from the palette.
export function peopleCommands(groups: readonly Group[], select: Selection['select']): readonly PaletteAction[] {
	return Array.flatMap(groups, section =>
		Array.flatMap(section.entries, entry => {
			if (entry.kind !== 'row') return []
			const item = entry.row.item
			return [{id: `person:${item.id}`, label: item.title, press: (el, event) => select(el, event, item.id)}]
		})
	)
}

export type Found = {actions: readonly ToolbarAction[]; detail: Detail}

// One person's detail for an admin: their headline, and the answer to their request for access.
export function personDetail(
	people: PeopleRead,
	id: UserId,
	tail: {readonly account: readonly Entry[]; readonly signOut: readonly Entry[]},
	admission?: Admission
): Found {
	const person = pipe(
		readValue(people),
		Option.flatMap(rows => Array.findFirst(rows, candidate => candidate.id === id)),
		Option.getOrUndefined
	)
	if (person === undefined) {
		if (AsyncResult.isInitial(people)) {
			return {actions: [], detail: {groups: [group('', loading('people', 1))], notes: tail.signOut}}
		}
		const issues = problem(people, 'people')
		if (Array.isReadonlyArrayNonEmpty(issues)) {
			return {actions: [], detail: {groups: [], notes: [...issues, ...tail.signOut]}}
		}
		return {actions: [], detail: {groups: [], notes: [notice('Person not found'), ...tail.signOut]}}
	}
	const waiting = person.role === 'Waiting'
	const actions = Boolean.match(waiting, {
		onFalse: () => [],
		onTrue: () => admissionItems(person, admission?.pending === true)
	})
	const notes = Option.match(Option.fromUndefinedOr(admissionNotice(id, 'detail', admission)), {
		onNone: () =>
			Boolean.match(waiting, {onFalse: () => [notice('Only your browser sessions are visible')], onTrue: Array.empty}),
		onSome: Array.of
	})
	return {
		actions,
		detail: {
			groups: [],
			notes: [...notes, ...problem(people, 'people'), ...tail.signOut, ...tail.account],
			person: personRow(person)
		}
	}
}
