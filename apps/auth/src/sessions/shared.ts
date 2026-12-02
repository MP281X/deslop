import {Array, Option, String, pipe} from 'effect'

// An Android agent also names Linux, so the order decides.
const DEVICES = [
	{name: 'iPhone', token: 'iPhone'},
	{name: 'iPad', token: 'iPad'},
	{name: 'Android', token: 'Android'},
	{name: 'Mac', token: 'Macintosh'},
	{name: 'Windows', token: 'Windows'},
	{name: 'Linux', token: 'Linux'}
] as const

export function deviceOf(userAgent: string) {
	return pipe(
		DEVICES,
		Array.findFirst(device => String.includes(device.token)(userAgent)),
		Option.map(device => device.name)
	)
}
