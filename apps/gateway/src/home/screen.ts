import {Array, HashMap, Option, Record, Struct, Tuple, pipe} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Router} from 'effect/ui'

import {noneOf} from '@deslop/components/format'
import type {SFSymbol} from '@deslop/components/model'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {sections} from '@deslop/components/sections'
import {isSavedRead, savedNotice} from '@deslop/runtime/client/snapshot'
import type {SessionId, UserId} from '@deslop/runtime/shared/auth'
import {ListedPerson, isSameRequest} from '@deslop/runtime/shared/identity'
import type {SignedAccount} from '@deslop/runtime/shared/identity'

import {GatewayRoute, isHome, readValue} from '#reads'
import type {Reader} from '#reads'

import type {Model} from '#identity/screen.ts'
import {answerId, problem} from '#people/screen.ts'
import type {PersonRow} from '#people/screen.ts'
import {canRevoke, shown} from '#revokes/screen.ts'
import {Revocable} from '#revokes/shared.ts'
import {seatOf} from '#sessions/screen.ts'

export const SECTIONS = sections([{id: 'usage', key: 'u', label: 'Gateway', symbol: 'sparkles'}] as const)
// People with only the admin reading it: they are the header's, not a row.
export const NO_PEOPLE = noneOf('other people')
// The groups of people, as every surface heads them: the sign-ins waiting for an answer, then members.
export const PEOPLE_GROUPS = {members: 'People', waiting: 'Wants access'} as const
// Whose spend an admin opens on.
export const EVERYONE = 'Everyone'

function readState(result: AsyncResult.AsyncResult<unknown, unknown>, reader: Reader) {
	return {missing: Option.isNone(readValue(result)), notices: problem(result, reader)}
}

// A cached directory omits requests. Wait for the first answer before placing a one-tap decision over a saved row.
function waitingForDirectory(model: Model) {
	return AsyncResult.isInitial(model.people) || (isSavedRead(model.people) && model.people.waiting)
}

// Whether the page can be drawn without moving again, and what its figures or lists last failed to read. One read's outage never hides another's data.
export function homeOf(model: Model, viewer: Option.Option<SignedAccount>) {
	const admin = Option.exists(viewer, found => found.role === 'Admin')
	const saved = isSavedRead(model.account) && !model.account.waiting
	const awaited =
		admin &&
		((!saved && waitingForDirectory(model)) || (!isSavedRead(model.account) && AsyncResult.isInitial(model.devices)))
	const read = Option.isSome(viewer) && !awaited ? READY : LOADING
	const directory = admin
		? [readState(model.people, 'people'), readState(model.others, 'sessions'), readState(model.devices, 'devices')]
		: []
	return {
		read,
		stale: isSavedRead(model.account)
			? savedNotice(model.account)
			: pipe(
					[
						readState(model.usage, 'usage'),
						readState(model.keys, 'keys'),
						readState(model.sessions, 'sessions'),
						...directory
					],
					Array.filter(found => !found.missing || PaneRead.is('Ready')(read)),
					Array.flatMap(Struct.get('notices')),
					Array.head,
					Option.map(Struct.get('text'))
				)
	}
}

// The line above the page's content on both platforms: a stale read's notice, else the failed read the shell names; a sign-out problem is the account's alert, not this.
export function paneNotice(screen: {
	readonly home: {readonly stale: Option.Option<string>}
	readonly linked: Option.Option<LinkedRequest>
	readonly problem: Option.Option<{readonly text: string}>
}) {
	return pipe(
		screen.home.stale,
		Option.orElse(() => Option.map(screen.problem, Struct.get('text'))),
		Option.orElse(() => Option.flatMap(screen.linked, Struct.get('answered')))
	)
}

// The request a link opened on, once the live directory says: still waiting, or what became of it.
export type LinkedRequest = {readonly answered: Option.Option<string>; readonly id: UserId}
export function linkedRequest(model: Model) {
	if (!isHome(model.route) || !AsyncResult.isSuccess(model.people) || isSavedRead(model.people)) {
		return Option.none<LinkedRequest>()
	}
	const people = model.people.value
	const requested = model.route.search.requested
	return Option.map(model.route.search.request, id => ({
		answered: pipe(
			people,
			Array.findFirst(person => person.id === id),
			Option.match({
				onNone: () => Option.some('That request was already answered'),
				onSome: person => {
					if (person.role !== 'Waiting') return Option.some(`${person.name} already has access`)
					// They asked again since: the link's own request was answered.
					return Option.isSome(requested) && !isSameRequest(requested, person.requestedAt)
						? Option.some('That request was already answered')
						: Option.none()
				}
			})
		),
		id
	}))
}

// The row a link opened on, which stands out while its own request still waits.
export function linkedRow(screen: {readonly linked: Option.Option<LinkedRequest>}) {
	return pipe(
		screen.linked,
		Option.filter(linked => Option.isNone(linked.answered)),
		Option.map(Struct.get('id'))
	)
}

export function deviceSymbol(os: string): SFSymbol {
	return os === 'iOS' || os === 'android' || os === 'Android' ? 'iphone' : 'laptopcomputer'
}

// Everyone with access and what they are signed in on: the tailnet's devices online now, then their browsers. The account id, never a display name, connects the reads; a device of someone Gateway does not know stays under its tailnet owner.
export function seatsOf(
	model: Model,
	members: readonly PersonRow[],
	viewer: Option.Option<SignedAccount>,
	now: DateTime.Utc
) {
	const devices =
		Option.exists(viewer, found => found.role === 'Admin') &&
		!isSavedRead(model.account) &&
		AsyncResult.isSuccess(model.devices)
			? model.devices.value
			: []
	const sessions = shown(model).sessions
	const known = HashMap.fromIterable(Array.map(members, person => Tuple.make(person.id, person)))
	const deviced = Array.groupBy(devices, Struct.get('ownerId'))
	const signed = Array.groupBy(sessions, Struct.get('person'))
	return pipe(
		[
			...Array.map(Option.toArray(viewer), user => ({
				id: user.id,
				initial: ListedPerson.initials(user),
				name: user.name
			})),
			...Array.map(members, person => ({id: person.id, initial: person.mark.initial, name: person.name})),
			...Array.map(devices, device => ({
				id: device.ownerId,
				initial: ListedPerson.initials({fullName: Option.none(), name: device.owner}),
				name: device.owner
			}))
		],
		Array.dedupeWith((one, other) => one.id === other.id),
		Array.map(person => ({
			...person,
			// An admin stays; anyone else let in can be removed. It cannot be undone, so it is the one act that asks first, about this very membership.
			remove: pipe(
				known,
				HashMap.get(person.id),
				Option.filter(found => found.role === 'Member'),
				Option.map(found => answerId('remove', found))
			),
			seats: [
				...pipe(
					Record.get(deviced, person.id),
					Option.getOrElse(Array.empty),
					Array.map(device => ({
						id: `device:${device.name}`,
						label: `${device.name}, on the tailnet now`,
						session: Option.none<{readonly id: SessionId; readonly ready: boolean}>(),
						symbol: deviceSymbol(device.os) satisfies SFSymbol,
						title: device.name,
						value: 'Now'
					}))
				),
				...pipe(
					Record.get(signed, person.id),
					Option.getOrElse(Array.empty),
					Array.map(session => ({
						...seatOf(session, now),
						id: session.id,
						// The browser in use signs out from the account.
						session: pipe(
							session,
							Option.liftPredicate(found => !found.current),
							Option.map(found => ({
								id: found.id,
								ready: canRevoke(model, Revocable.cases.Session.make({id: found.id, session: found}))
							}))
						)
					}))
				)
			],
			self: Option.exists(viewer, user => user.id === person.id)
		}))
	)
}

export type Person = ReturnType<typeof seatsOf>[number]

// The person an admin opened; none is everyone. A link to someone still waiting opens on everyone, where their request is.
export function chosenPerson(model: Model) {
	if (
		!isHome(model.route) ||
		!pipe(
			readValue(model.account),
			Option.flatten,
			Option.exists(viewer => viewer.role === 'Admin')
		)
	) {
		return Option.none<UserId>()
	}
	return Option.filter(
		model.route.search.person,
		id =>
			!Option.exists(readValue(model.people), rows =>
				Array.some(rows, person => person.id === id && person.role === 'Waiting')
			)
	)
}

// The same page over `person`, or everyone, done with the request a link opened on.
export function personRoute(route: Extract<GatewayRoute, {_tag: 'Home'}>, person: Option.Option<UserId>) {
	return GatewayRoute.Home({search: {...route.search, person, request: Option.none(), requested: Option.none()}})
}

// Whether the live reads still know someone, or have yet to say.
function isKnown(model: Model, id: UserId) {
	return (
		!AsyncResult.isSuccess(model.people) ||
		!AsyncResult.isSuccess(model.devices) ||
		pipe(
			readValue(model.account),
			Option.flatten,
			Option.exists(viewer => viewer.id === id)
		) ||
		Array.some(model.people.value, person => person.id === id) ||
		Array.some(model.devices.value, device => device.ownerId === id)
	)
}

// Back to everyone once the live reads no longer know the person opened, or a write removed them.
export function leaveGone(model: Model, removed: Option.Option<UserId> = Option.none()) {
	return pipe(
		Option.liftPredicate(model.route, isHome),
		Option.filter(route =>
			Option.exists(route.search.person, id => Option.contains(removed, id) || !isKnown(model, id))
		),
		Option.map(route => Command.asNoop(Router.Replace.make({route: personRoute(route, Option.none())}))),
		Option.toArray
	)
}
