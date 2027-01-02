import {Array, Schema} from 'effect'

import {Model} from 'effect/schema'

import {SIGN_IN_APPS} from '@deslop/components/apps'
import {APPS_BY_USE} from '@deslop/components/wall'
import {UserId} from '@deslop/runtime/shared/auth'

export const Standing = Schema.Literals(['waiting', 'user', 'refused'])

// Someone other than the admin who signed in: all that is kept of them besides their own keys, use and browsers.
export class Person extends Model.Class<Person>('Person')({
	askedAt: Schema.DateTimeUtcFromMillis,
	// When the admin approved or refused them.
	decidedAt: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	id: UserId,
	// Their GitHub login, only ever shown: whoever takes it over is somebody else.
	name: Schema.NonEmptyString,
	standing: Standing
}) {
	static readonly table = 'people'
}

// What the owner lets someone approved be in one app. Without one they are nothing there, and no more than a guest.
export type Role = typeof Role.Type
export const Role = Schema.Literals(['use', 'admin'])

export class Grant extends Model.Class<Grant>('Grant')({app: Schema.NonEmptyString, person: UserId, role: Role}) {
	static readonly table = 'roles'
}

// The apps that run the machine and say who anyone is are the owner's, and nobody is ever given one.
export const OWNERS: readonly string[] = ['deploy', 'gateway', 'scope']

// The apps the owner gives, and of them the public pages, which have no iPhone app and open to guests.
export const GIVEN_APPS = Array.filter(APPS_BY_USE, app => !Array.contains(OWNERS, app))
export const OPEN_APPS = Array.difference(GIVEN_APPS, SIGN_IN_APPS)

export type Decision = typeof Decision.Type
export const Decision = Schema.Literals(['approve', 'refuse', 'remove'])

// What a press on one of somebody's apps makes them there.
export const Given = Schema.TemplateLiteralParser([Schema.String, ':', Schema.Literals(['admin', 'nothing', 'use'])])
