import {Array, Boolean, Function, Option, Schema, String, pipe} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {Absent} from '@deslop/components/model'
import {UserId} from '@deslop/runtime/shared/auth'
import {ageOf} from '@deslop/runtime/shared/format'

import {AuthReadFailure, readValue} from '#reads'

import {ListedSession} from './contract.ts'
import {browserOf, deviceOf} from './shared.ts'

import {Mark, empty, loading, problem, row} from '#people/screen.ts'
import type {AuthRow} from '#people/screen.ts'

export const browserMarks = {
	Chrome:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAGH0lEQVRo3u2ae2xTVRzHv/fe3t527Vq6u+7RbaA8hgugwBwgBgx0+MwkISQLGNDERNgfihEcDxWnkLjxUNhCBn+QkCCogCYwpxA2ERKeBUGUwIBB4tY9cKNsa9fePu71j61jt9vd7indMMbvP80593fO+X7uPef0d3oL/K/HKypWHTXZc+IAjAcwHcBMAFMAPAnAAMAD4C6AywDOADgPoCal2tH5WAGa7DlaAHMArO7+JNUJACUATqRUO/zDBtBkz9EBeAtA+aPcgAgVANiTUu3wDSlAkz3nJQBHY2g8Ui+nVDuOxRyge47vBLBkCM2HtRfAcjVrRBVAkz0nDUANuhbkcMkDYHxKtcP5SABN9pwxAG4Po/FIjU2pdtRGBdB95+sfo/mw0pWehCJA95y/h+GdNkryAEjqb03QAzTa+S8xj24fO/u70O8TGIatMlr12WL7AJSutJsOT4xv+3qfE5QU3SgiRaNNa4GLSwS3pB46phM82wgL2wyaEh+JoPOkzWze8Fd7uKyJDGgws+VteganRsfhhVqyVMXFJeJY+gIcGbXoYeV1eUy+bRvmJ+8Cr22MCoCxCOUA3giXZU9g+yq7Ye+zI9zh8sE99dAHBr9jIkWjcmQ+vhnzjmojb2cUYWFqaVRPpPNkqtG8oc4DRCxil55Z0bt8cLJp0M78NIeNU74kMg8Au+uKUHj9R/hFHTEAbQz2+JQB3EziVvUuH5hsQnO8RrEjkaJRPLkEN0Y8Q2wCAP7omIl1N36AKNFE7TSpnh6fPS2/+jCXv2nVWiKDy2YlKHZUOTI/avO9IQ41vkcGYOu0tH2awcsAfCyV21/wlTQdrqVwfepdXCLxtFHS7roitPpTidpQ2lCuDKCdo/OUgte9loRQxFM+lr4gJubDOty8jCie1ofyZACtBs10peAQTaF6nLGnLFK0fKuMgb5reJ9oLdDGwAwZwN9GJn2gBqWzE+DmusLbtAkYCrkCSeoBzP40GUCrgeEGa7Qv29w1EMcPCUBrwKYeID7AyQC8GnrQs0HFhHg4zSwEWj8kAL5QnOpYig1RMgB9UFSV+WyZw4MTvUMCoGPUpy5SgJFkALwnJKhpeMuqhTPBrSaUWDyrPj8SO1hBBmB1h5xqG5fMY4cEwMI2qwdo0zplALwneE79UCKyOr+Pqfl82zaixE50s+dkACZBrCAZ8ELWqZgCzE/eRRQvepkKGYAuIFWRdCBpHkDgD8TE/POp24jPB5KfqQIizgOLy/Lu95fQKYuGoWENGO/4qM2z+ms4MmkW0fQJNsS59EvbE7oc9FLmPWEL2fAiPKlbENLXRGU+pK9BadbrxIeaYKOhx6cMwOINbSd2QfnhsRUTTyeBP4DsJ1ZgNNtKPKTo1vT4ZHpfOHrmbmDp06My7/DaSWRdSgjpbsFv+hWgRGh8mcrGR1TCm7wDjOEK9ll+ITYvXOX3mz5q+DZc7nPcsrUFCgAsJu4ZDxe2wB8CFTSBDlkAkQNoASLjgqRpB9A1XRbpa6MZAiEXV9C7zEQG/Hz2rlDwVIZQk8Tlqu+2DwpA+yBpHkBiWyBpHgC0r6segJX2YqvpPHGvPod1rWm9s7p3nWICt3zzq7cuZujHRg+hrBLTBcwm3DYDtabbccvuj4usVzxBZN7zzzAK6hI8Ek3QuIjNSz5GCjQYZvR3TRHgg81Vra9cd0+LpXkaEraaCTKWbvkuJ04zf1bX73Y14BludfHxiwt/b58bK4B5nBNmiuxdnvdc8lzTJ86LStdVvaHZtGZe9k9ZRoebG/zQoyQDFUQVX6k6XvIxku+3xBzTeuelgeJUnaILi49fmv9nhzW7zhv1m5o3426qjg3cMd32OpKsg5kHonhL+fnHL645MjH+C5I2aYwHhyzqckWfw7o2fm1jsdq+o5oSZSvtJqeZLa/KNKj6wtthPo2pbMuAMcLVhP2h+7oC88aHP50PGUBY21fZDW065t0byVyhUhY7lW3BDvPpftsHG+NcwXrDJrFTUxb+tZlUMfuvxNbCXN7PULntOjqvxah5rjWOSW01MLoqWwUlCYwkdrA+sYNtFDu0Z8VOTQWCVJWpqJ48k/uv6R+kR/3QhMDJ7wAAAABJRU5ErkJggg==',
	Safari:
		'data:image/png;base64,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'
} as const

const SessionsRead = AsyncResult.Schema({error: AuthReadFailure, success: Schema.Array(ListedSession)})
export type SessionsRead = typeof SessionsRead.Type
export type SessionLabel = {
	address: string
	browser: ReturnType<typeof browserOf>
	device: string
	activity: string | Absent
}

// The session a person is asked to end.
export type Ending = typeof Ending.Type
const Ending = Schema.Struct({description: Schema.String, id: Schema.String})

export function sessionDescription(session: SessionLabel, current: boolean) {
	return pipe(
		[
			session.browser,
			session.device !== 'Browser' && session.device,
			session.address,
			current && 'This browser',
			session.activity !== undefined && `Last active: ${session.activity}`
		],
		Array.filter(String.isString),
		Array.join(' · ')
	)
}

// The browser sessions of whoever is signed in, the one they are asked to end, with the messages that fill them.
export const sessionsFields = {
	ending: Schema.optional(Ending),
	sessionError: Schema.optional(Schema.String),
	sessions: SessionsRead
}
export const sessionsMessages = {
	AskEndSession: {description: Schema.String, id: Schema.String},
	CancelEndSession: {},
	EndSession: {id: Schema.String},
	SessionEnded: {failed: Schema.Boolean, viewer: UserId},
	Sessions: {result: SessionsRead, viewer: UserId}
}

export function sessionEntries(sessions: SessionsRead, now: DateTime.Utc) {
	const rows = Option.getOrUndefined(readValue(sessions))
	if (rows === undefined && AsyncResult.isInitial(sessions)) return loading('sessions', 3)
	const notices = problem(sessions, 'sessions')
	if (rows === undefined) return notices
	if (Array.isReadonlyArrayEmpty(rows)) return [empty('No browser sessions'), ...notices]
	return [
		...Array.map(rows, session => {
			const address = Option.getOrElse(session.address, Function.constant('Unknown IP'))
			const device = Option.getOrElse(deviceOf(session.browser), Function.constant('Browser'))
			const activity = Option.getOrUndefined(
				Option.map(session.lastActivityAt, at => {
					const age = ageOf(at, now)
					return Boolean.match(age === 'now', {onFalse: () => `${age} ago`, onTrue: Function.constant('Just now')})
				})
			)
			return row({
				current: session.current,
				item: {id: session.id, line: '', title: address},
				mark: Mark.cases.Device.make({
					device: Boolean.match(device === 'iPhone' || device === 'iPad' || device === 'Android', {
						onFalse: Function.constant('computer'),
						onTrue: Function.constant('phone')
					})
				}),
				session: {activity, address, browser: browserOf(session.browser), device}
			} satisfies AuthRow)
		}),
		...notices
	]
}
