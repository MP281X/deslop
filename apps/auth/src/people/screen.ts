import {Array, Option, Schema, SchemaGetter, String, pipe} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {ageOf, inZone} from '@deslop/components/format'
import type {SymbolName, ToolbarMenuItemOptions} from '@deslop/components/model'
import type {RowData} from '@deslop/components/row'
import {blockingFailure, isDeniedCause, needsSignInCause} from '@deslop/runtime/client/live-stream'
import {savedNotice, isSavedRead} from '@deslop/runtime/client/snapshot'
import {UserId, avatarOf} from '@deslop/runtime/shared/auth'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {Reader} from '#reads'
import {AuthReadFailure, readValue} from '#reads'

import {PeopleReadError, Person} from './contract.ts'
import type {Account, Role} from './contract.ts'

const PeopleRead = AsyncResult.Schema({
	error: Schema.Union([AuthReadFailure, PeopleReadError]),
	success: Schema.Array(Person)
})
export type PeopleRead = typeof PeopleRead.Type

export type AdmissionTarget = typeof AdmissionTarget.Type
const AdmissionTarget = Schema.Struct({id: UserId})
export type Admission = typeof Admission.Type
const Admission = Schema.Struct({
	...AdmissionTarget.fields,
	error: Schema.OptionFromOptionalKey(Schema.String),
	pending: Schema.Boolean
})

// An admin's answer to a person waiting to join, as its toolbar item names it: `approve:<user>` or `deny:<user>`.
export type AnswerName = typeof AnswerName.Type
const AnswerName = Schema.Literals(['approve', 'deny'])
export type Answer = typeof Answer.Type
const Answer = pipe(
	Schema.TemplateLiteralParser([AnswerName, ':', UserId]),
	Schema.decodeTo(Schema.toType(Schema.Struct({allow: Schema.Boolean, id: UserId})), {
		decode: SchemaGetter.transform(parts => ({allow: parts[0] === 'approve', id: parts[2]})),
		encode: SchemaGetter.transform(answer => [answer.allow ? 'approve' : 'deny', ':', answer.id] as const)
	})
)

// What Auth's toolbar names: the home's range, or an answer to a person waiting.
export type Choice = typeof Choice.Type
export const Choice = Schema.Union([TimeFrame, Answer])

// The people an admin sees, the answer to a request for access and the person they are asked to confirm denying, with the messages that fill them.
export const peopleFields = {
	admission: Schema.OptionFromOptional(Admission),
	denying: Schema.OptionFromOptional(AdmissionTarget),
	people: PeopleRead
}
export const peopleMessages = {
	Admission: {error: Schema.OptionFromOptionalKey(Schema.String), id: UserId, viewer: UserId},
	Answer: {answer: Answer},
	CancelDeny: {},
	Choose: {id: TimeFrame},
	ConfirmDeny: {id: UserId},
	People: {result: PeopleRead, viewer: UserId}
}

// How a person comes in: a GitHub sign-in, or a sighting on the tailnet.
export type SignInWay = typeof SignInWay.Type
const SignInWay = Schema.Literals(['GitHub', 'Tailnet'])

// A person's row, their picture (or initial where they have none) and whether they wait to join; their row answers their request, and their page gives each fact its own field.
export type AuthRow = {
	// Under a waiting person's name: their handle and how long ago they asked, such as `@noravance · 12m`.
	asked: Option.Option<string>
	facts: {role: Role; signIn: SignInWay; username: string}
	item: RowData<UserId>
	mark: {initial: string; url: Option.Option<string>}
	waiting: boolean
}

// What a read says instead of its rows, and whether asking again can help.
export type Notice = {retry: boolean; text: string}

function notice(text: string, options: {readonly retry: boolean}) {
	return {retry: options.retry, text} satisfies Notice
}

// An answer is on its way, so no other answer can be given yet.
export function isPending(admission: Option.Option<Admission>) {
	return Option.exists(admission, found => found.pending)
}

export function problem(result: AsyncResult.AsyncResult<unknown, unknown>, reader: Reader) {
	if (isSavedRead(result)) {
		return result.pipe(
			savedNotice,
			Option.toArray,
			Array.map(text => notice(text, {retry: true}))
		)
	}
	return Option.match(blockingFailure(result), {
		onNone: () => (AsyncResult.isFailure(result) ? [notice(`Couldn’t refresh ${reader}`, {retry: true})] : []),
		onSome: failure => {
			if (needsSignInCause(failure)) return [notice('Signing in…', {retry: false})]
			if (isDeniedCause(failure)) return [notice('Access denied', {retry: false})]
			return [notice(`Couldn’t load ${reader}`, {retry: true})]
		}
	})
}

function lineOf(parts: readonly unknown[]) {
	return pipe(parts, Array.filter(String.isString), Array.join(' · '))
}

function personRow(person: Account, membership: Option.Option<{readonly member: Person; readonly now: DateTime.Utc}>) {
	const username = Option.isSome(person.fullName) && `@${person.name}`
	const waiting = person.role === 'Waiting'
	const signIn: SignInWay = String.startsWith(person.id, 'github:') ? 'GitHub' : 'Tailnet'
	const requested = Option.flatMap(membership, listed =>
		pipe(
			listed.member.requestedAt,
			Option.orElse(() => listed.member.since),
			Option.map(at => ageOf(at, listed.now))
		)
	)
	return {
		asked: Option.liftPredicate(
			lineOf([`@${person.name}`, Option.getOrUndefined(requested)]),
			line => waiting && line !== ''
		),
		facts: {role: person.role, signIn, username: `@${person.name}`},
		item: {
			id: person.id,
			line: lineOf([username, signIn, person.role === 'Admin' && 'Admin']),
			overline: Option.none(),
			problem: waiting
				? Option.some({reason: lineOf([username, 'Waiting for approval']), status: 'warning' as const})
				: Option.none(),
			summary: Option.none(),
			title: Option.getOrElse(person.fullName, () => person.name),
			trailing: waiting
				? requested
				: Option.flatMap(membership, listed => Option.map(listed.member.since, at => inZone(at, 'month')))
		},
		// Up to two initials, such as `NV` for Nora Vance, where they have no picture.
		mark: {
			initial: person.fullName.pipe(
				Option.getOrElse(() => person.name),
				String.trim,
				String.split(/\s+/u),
				Array.filter(String.isNonEmpty),
				Array.take(2),
				Array.map(word => String.toUpperCase(String.slice(word, 0, 1))),
				Array.join('')
			),
			url: avatarOf(person.id)
		},
		waiting
	} satisfies AuthRow
}

// Under a waiting person's name: that they ask to join.
export function waitingLine(person: AuthRow) {
	return Option.getOrUndefined(Option.map(person.item.problem, found => found.reason))
}

export type AdmissionItem = ToolbarMenuItemOptions & {symbol: SymbolName}

// The sheet that asks before a waiting person is denied, for as long as they are still waiting.
export function denialOf(people: PeopleRead, target: Option.Option<AdmissionTarget>) {
	return Option.flatMap(target, asked =>
		pipe(
			readValue(people),
			Option.flatMap(rows => Array.findFirst(rows, person => person.id === asked.id && person.role === 'Waiting')),
			Option.map(person => ({id: person.id, label: `Deny @${person.name}?`}))
		)
	)
}

// The people an admin lists beside their own sessions: everyone but the viewer, those waiting for approval first.
export function othersOf(people: PeopleRead, viewer: UserId, now: DateTime.Utc) {
	return pipe(
		Option.getOrElse(readValue(people), Array.empty<Person>),
		Array.filter(person => person.id !== viewer),
		Array.map(person => personRow(person, Option.some({member: person, now})))
	)
}

// What an answer's control names, which `Answer` reads back.
export function answerId(answer: AnswerName, id: UserId) {
	return `${answer}:${id}` as const
}

// An admin's answers to a person waiting to join, disabled while one is on its way; each ID names the person it answers.
export function answersTo(people: PeopleRead, id: UserId, admission: Option.Option<Admission>) {
	const pending = isPending(admission)
	return pipe(
		readValue(people),
		Option.flatMap(rows => Array.findFirst(rows, person => person.id === id && person.role === 'Waiting')),
		Option.match({
			onNone: Array.empty<AdmissionItem>,
			onSome: person =>
				[
					{
						destructive: true,
						disabled: pending,
						id: answerId('deny', person.id),
						label: `Deny @${person.name}`,
						symbol: 'xmark'
					},
					{disabled: pending, id: answerId('approve', person.id), label: `Approve @${person.name}`, symbol: 'checkmark'}
				] satisfies readonly AdmissionItem[]
		})
	)
}
