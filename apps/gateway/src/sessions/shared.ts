import {Array, Function, Option, String, pipe} from 'effect'

// An Android agent also names Linux, so the order decides.
const DEVICES = [
	{name: 'iPhone', symbol: 'iphone', token: 'iPhone'},
	{name: 'iPad', symbol: 'iphone', token: 'iPad'},
	{name: 'Android', symbol: 'iphone', token: 'Android'},
	{name: 'Mac', symbol: 'laptopcomputer', token: 'Macintosh'},
	{name: 'Windows', symbol: 'desktopcomputer', token: 'Windows'},
	{name: 'Linux', symbol: 'desktopcomputer', token: 'Linux'}
] as const

// Edge and Opera keep Chrome's token, and Chrome and Firefox on iOS keep Safari's, so the first match wins.
const BROWSERS = [
	{name: 'Edge', tokens: ['Edg/', 'EdgA/', 'EdgiOS/']},
	{name: 'Opera', tokens: ['OPR/']},
	{name: 'Firefox', tokens: ['Firefox/', 'FxiOS/']},
	{name: 'Chrome', tokens: ['Chrome/', 'CriOS/']},
	{name: 'Safari', tokens: ['Safari/']}
] as const

// What a user agent that names no browser reads as, such as an app's.
export const UNKNOWN_BROWSER = 'Browser'

export function deviceOf(userAgent: string) {
	return Array.findFirst(DEVICES, device => String.includes(userAgent, device.token))
}

export function browserOf(userAgent: string) {
	return pipe(
		BROWSERS,
		Array.findFirst(candidate => Array.some(candidate.tokens, token => String.includes(userAgent, token))),
		Option.match({onNone: Function.constant(UNKNOWN_BROWSER), onSome: found => found.name})
	)
}
