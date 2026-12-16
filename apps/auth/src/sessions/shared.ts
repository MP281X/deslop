import {Array, Function, Option, String, Struct, pipe} from 'effect'

import type {TimeFrame} from '@deslop/runtime/shared/time'

// An Android agent also names Linux, so the order decides.
const DEVICES = [
	{name: 'iPhone', token: 'iPhone'},
	{name: 'iPad', token: 'iPad'},
	{name: 'Android', token: 'Android'},
	{name: 'Mac', token: 'Macintosh'},
	{name: 'Windows', token: 'Windows'},
	{name: 'Linux', token: 'Linux'}
] as const

// Edge and Opera keep Chrome's token, and Chrome and Firefox on iOS keep Safari's, so the first match wins.
const BROWSERS = [
	{name: 'Edge', tokens: ['Edg/', 'EdgA/', 'EdgiOS/']},
	{name: 'Opera', tokens: ['OPR/']},
	{name: 'Firefox', tokens: ['Firefox/', 'FxiOS/']},
	{name: 'Chrome', tokens: ['Chrome/', 'CriOS/']},
	{name: 'Safari', tokens: ['Safari/']}
] as const

// A session ends this many days after its last accepted request.
export const IDLE_DAYS = 30

// How many minutes a slot holds in each range, and how many slots a range draws, including both partial days at the edges of a rolling month.
export const SLOT_MINUTES = {'1h': 1, '7d': 180, '10m': 1, '24h': 60, '30d': 1440} as const satisfies Record<
	TimeFrame,
	number
>
export const SLOTS = {'1h': 60, '7d': 56, '10m': 10, '24h': 24, '30d': 31} as const satisfies Record<TimeFrame, number>

export function deviceOf(userAgent: string) {
	return pipe(
		DEVICES,
		Array.findFirst(device => String.includes(userAgent, device.token)),
		Option.map(Struct.get('name'))
	)
}

export function browserOf(userAgent: string) {
	return pipe(
		BROWSERS,
		Array.findFirst(candidate => Array.some(candidate.tokens, token => String.includes(userAgent, token))),
		Option.match({onNone: Function.constant('Browser'), onSome: found => found.name})
	)
}

// The SF Symbol for the kind of device a session runs on.
export function deviceSymbol(device: string) {
	if (device === 'iPhone' || device === 'Android') return 'iphone' as const
	if (device === 'iPad') return 'ipad' as const
	if (device === 'Mac') return 'laptopcomputer' as const
	return 'desktopcomputer' as const
}
