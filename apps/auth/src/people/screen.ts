import {Array, Option, Predicate, Schema, String, pipe} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {SymbolName, ToolbarActionOptions, ToolbarMenuItemOptions} from '@deslop/components/model'
import type {RowData} from '@deslop/components/row'
import {blockingFailure, isDeniedCause, needsSignInCause} from '@deslop/runtime/client/live-stream'
import {SAVED_VIEW, isSavedRead} from '@deslop/runtime/client/snapshot'
import {UserId} from '@deslop/runtime/shared/auth'
import {ageOf, inZone} from '@deslop/runtime/shared/format'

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
	error: Schema.OptionFromOptionalKey(Schema.String),
	pending: Schema.Boolean
})

// The people an admin sees, the answer to a request for access and the person they are asked to confirm denying, with the messages that fill them.
export const peopleFields = {
	admission: Schema.OptionFromOptional(Admission),
	denying: Schema.OptionFromOptional(AdmissionTarget),
	people: PeopleRead
}
export const peopleMessages = {
	Admission: {error: Schema.OptionFromOptionalKey(Schema.String), id: UserId, viewer: UserId},
	CancelDeny: {},
	Choose: {id: Schema.String, source: AdmissionSource},
	ConfirmDeny: {},
	People: {result: PeopleRead, viewer: UserId},
	Select: {id: UserId}
}

export type Mark = typeof Mark.Type
export const Mark = Schema.TaggedUnion({
	Avatar: {initial: Schema.String, url: Schema.OptionFromOptional(Schema.String)},
	Device: {device: Schema.Literals(['phone', 'computer'])},
	Glyph: {symbol: Schema.Literals(['clock'] satisfies readonly SymbolName[])}
})

// A row, its mark and, for a person waiting to join, the answers to their request.
export type AuthRow = {
	answers: Option.Option<readonly AdmissionItem[]>
	current: boolean
	item: RowData
	mark: Mark
	// Its answer is on its way: the row shows progress and takes no more.
	pending: boolean
	session: Option.Option<SessionLabel>
}

// A titled card of entries, or an untitled one.
export type Group = {entries: readonly Entry[]; title: string}

// What a detail pane holds: the person's headline, its cards and the notices below them.
export type Detail = {groups: readonly Group[]; notes: readonly Entry[]; person: Option.Option<AuthRow>}

// Until the first read settles, a person not yet known shows no placeholder cards.
export function withoutColdPlaceholders(detail: Detail, options: {readonly cold: boolean}): Detail {
	if (!options.cold || Option.isSome(detail.person)) return detail
	return {
		...detail,
		groups: Array.filter(detail.groups, card => Array.some(card.entries, entry => entry.kind !== 'skeleton'))
	}
}

export type RetryTarget = typeof RetryTarget.Type
const RetryTarget = Schema.Union([Reader, Schema.Literal('sign-out')])

export type Notice = {kind: 'notice'; retry: Option.Option<RetryTarget>; text: string}
export type Entry =
	| {kind: 'row'; row: AuthRow}
	| {id: string; kind: 'skeleton'}
	| {kind: 'empty'; text: string}
	| Notice

export function empty(text: string) {
	return {kind: 'empty', text} satisfies Entry
}

export function notice(text: string, retry = Option.none<RetryTarget>()) {
	return {kind: 'notice', retry, text} satisfies Notice
}

export function admissionError(error: unknown) {
	if (Predicate.hasProperty(error, 'message') && String.isString(error.message)) return error.message
	return 'Couldn’t answer the access request'
}

function admissionNotice(id: UserId, source: AdmissionSource, admission: Option.Option<Admission>) {
	return pipe(
		admission,
		Option.filter(found => found.source === source && found.id === id),
		Option.flatMap(found => found.error),
		Option.map(error => notice(error))
	)
}

// An answer is on its way, so no other answer can be given yet.
export function isPending(admission: Option.Option<Admission>) {
	return Option.exists(admission, found => found.pending)
}

export function row(item: AuthRow) {
	return {kind: 'row', row: item} satisfies Entry
}

export function loading(reader: Reader, count: number) {
	return Array.makeBy(count, index => ({id: `loading-${reader}-${index}`, kind: 'skeleton'}) satisfies Entry)
}

export function problem(result: AsyncResult.AsyncResult<unknown, unknown>, reader: Reader) {
	if (isSavedRead(result)) return [notice(SAVED_VIEW, Option.some(reader))]
	return Option.match(blockingFailure(result), {
		onNone: () => (AsyncResult.isFailure(result) ? [notice(`Couldn’t refresh ${reader}`, Option.some(reader))] : []),
		onSome: failure => {
			if (needsSignInCause(failure)) return [notice('Signing in…')]
			if (isDeniedCause(failure)) return [notice('Access denied')]
			return [notice(`Couldn’t load ${reader}`, Option.some(reader))]
		}
	})
}

export function group(title: string, entries: readonly Entry[]) {
	return {entries, title} satisfies Group
}

function lineOf(parts: readonly unknown[]) {
	return pipe(parts, Array.filter(String.isString), Array.join(' · '))
}

export function personRow(
	person: Account,
	membership: Option.Option<{readonly member: Person; readonly now: DateTime.Utc}>
) {
	const username = Option.isSome(person.fullName) && `@${person.name}`
	const waiting = person.role === 'Waiting'
	return {
		answers: Option.none(),
		current: false,
		item: {
			id: person.id,
			line: lineOf([
				username,
				String.startsWith(person.id, 'github:') ? 'GitHub' : 'Tailnet',
				person.role === 'Admin' && 'admin'
			]),
			overline: Option.none(),
			problem: waiting
				? Option.some({reason: lineOf([username, 'Waiting for approval']), status: 'warning' as const})
				: Option.none(),
			summary: Option.none(),
			title: Option.getOrElse(person.fullName, () => person.name),
			trailing: Option.flatMap(membership, listed => {
				if (waiting) {
					return pipe(
						listed.member.requestedAt,
						Option.orElse(() => listed.member.since),
						Option.map(at => ageOf(at, listed.now))
					)
				}
				return Option.map(listed.member.since, at => inZone(at, 'month'))
			})
		},
		mark: Mark.cases.Avatar.make({
			initial: String.toUpperCase(String.slice(person.name, 0, 1)),
			url: pipe(
				person.id,
				String.match(/^github:(?<user>[1-9]\d*)$/u),
				Option.map(match => `https://avatars.githubusercontent.com/u/${match.groups?.['user']}?s=96`)
			)
		}),
		pending: false,
		session: Option.none()
	} satisfies AuthRow
}

export type AdmissionItem = ToolbarMenuItemOptions & {symbol: SymbolName}

// Each ID names the person it answers, so a row's menu and the detail's buttons run the same way.
function admissionItems(person: Account, options: {readonly pending: boolean}) {
	return [
		{
			destructive: true,
			disabled: options.pending,
			id: `deny:${person.id}`,
			label: `Deny @${person.name}`,
			symbol: 'xmark'
		},
		{disabled: options.pending, id: `approve:${person.id}`, label: `Approve @${person.name}`, symbol: 'checkmark'}
	] satisfies readonly AdmissionItem[]
}

export function admissionOf(id: string) {
	return pipe(
		id,
		String.match(/^(?<decision>approve|deny):(?<user>.+)$/u),
		Option.flatMap(found =>
			Option.map(Schema.decodeUnknownOption(UserId)(found.groups?.['user']), user => ({
				allow: found.groups?.['decision'] === 'approve',
				id: user
			}))
		)
	)
}

// The sheet that asks before a waiting person is denied, for as long as they are still waiting.
export function denialOf(people: PeopleRead, target: Option.Option<AdmissionTarget>) {
	return Option.flatMap(target, asked =>
		pipe(
			readValue(people),
			Option.flatMap(rows => Array.findFirst(rows, person => person.id === asked.id && person.role === 'Waiting')),
			Option.map(person => ({label: `Deny @${person.name}?`}))
		)
	)
}

// The people an admin lists, the viewer in their own account's words, as one list with those waiting for approval first.
export function peopleGroups(
	people: PeopleRead,
	viewer: Account,
	now: DateTime.Utc,
	notices: readonly Entry[],
	admission: Option.Option<Admission>
): readonly Group[] {
	return Option.match(readValue(people), {
		onNone: () => (Array.isReadonlyArrayEmpty(notices) ? [] : [group('', notices)]),
		onSome: rows => {
			if (Array.isReadonlyArrayEmpty(rows)) return [group('', [empty('No people'), ...notices])]
			return [
				group('', [
					...Array.flatMap(rows, person => {
						const made = personRow(person.id === viewer.id ? viewer : person, Option.some({member: person, now}))
						if (person.role !== 'Waiting') return [row(made)]
						return [
							row({...made, answers: Option.some(admissionItems(person, {pending: isPending(admission)}))}),
							...Option.toArray(admissionNotice(person.id, 'row', admission))
						]
					}),
					...notices
				])
			]
		}
	})
}

// The first request still waiting, as the row to open from the top of the list.
export function firstRequest(groups: readonly Group[]) {
	return pipe(
		groups,
		Array.flatMap(found => found.entries),
		Array.flatMap(entry => {
			if (entry.kind !== 'row' || Option.isNone(entry.row.answers)) return []
			return [entry.row]
		}),
		Array.head
	)
}

export type Found = {actions: readonly ToolbarActionOptions[]; detail: Detail}

// One person's detail for an admin: their headline, and the answer to their request for access.
export function personDetail(
	people: PeopleRead,
	id: UserId,
	tail: {readonly account: readonly Entry[]; readonly signOut: readonly Entry[]},
	admission: Option.Option<Admission>
): Found {
	return pipe(
		readValue(people),
		Option.flatMap(rows => Array.findFirst(rows, candidate => candidate.id === id)),
		Option.match({
			onNone: () => {
				if (AsyncResult.isInitial(people)) {
					return {
						actions: [],
						detail: {groups: [group('', loading('people', 1))], notes: tail.signOut, person: Option.none()}
					}
				}
				const issues = problem(people, 'people')
				return {
					actions: [],
					detail: {
						groups: [],
						notes: [
							...(Array.isReadonlyArrayNonEmpty(issues) ? issues : [notice('Person not found')]),
							...tail.signOut
						],
						person: Option.none()
					}
				}
			},
			onSome: person => {
				const waiting = person.role === 'Waiting'
				const notes = Option.match(admissionNotice(id, 'detail', admission), {
					onNone: () => (waiting ? Array.empty() : [notice('Only your browser sessions are visible')]),
					onSome: Array.of
				})
				return {
					actions: waiting ? admissionItems(person, {pending: isPending(admission)}) : [],
					detail: {
						groups: [],
						notes: [...notes, ...problem(people, 'people'), ...tail.signOut, ...tail.account],
						person: Option.some(personRow(person, Option.none()))
					}
				}
			}
		})
	)
}
