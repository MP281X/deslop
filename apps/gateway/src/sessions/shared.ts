import {Array, String} from 'effect'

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
	{brand: 'edge', name: 'Edge', tokens: ['Edg/', 'EdgA/', 'EdgiOS/']},
	{brand: 'opera', name: 'Opera', tokens: ['OPR/']},
	{brand: 'firefox', name: 'Firefox', tokens: ['Firefox/', 'FxiOS/']},
	{brand: 'chrome', name: 'Chrome', tokens: ['Chrome/', 'CriOS/']},
	{brand: 'safari', name: 'Safari', tokens: ['Safari/']}
] as const

export function deviceOf(userAgent: string) {
	return Array.findFirst(DEVICES, device => String.includes(userAgent, device.token))
}

export function browserOf(userAgent: string) {
	return Array.findFirst(BROWSERS, browser => Array.some(browser.tokens, token => String.includes(userAgent, token)))
}
