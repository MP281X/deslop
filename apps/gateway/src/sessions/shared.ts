import {Array, Function, Option, String, Struct, pipe} from 'effect'

import type {SymbolName} from '@deslop/components/model'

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

// What ending a browser session says, on the web and the iPhone alike: the row's action, and the question before it.
export const END_WORDS = {action: 'End', confirm: 'End session', title: 'End session?'} as const

// Ending a session, on its button on the web and the iPhone.
export const END_SYMBOL = 'xmark.circle' satisfies SymbolName
