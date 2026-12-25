import type {Predicate} from 'effect'
import {Array, Function, Number, Option, Order, Record, Result, Schema, String, Struct, flow, pipe} from 'effect'

import {parse} from 'parse5'

import {attribute, elements} from './html.ts'

import {parseUrl} from '#notes/content.ts'

// How each kind of picture starts, whatever its name or type says. A drawing such as SVG can hold more than a picture, so it is never read.
const SIGNATURES: readonly (readonly [IconFormat, RegExp])[] = [
	['png_pipe', /^89504e470d0a1a0a/u],
	['ico', /^00000100/u],
	['jpeg_pipe', /^ffd8ff/u],
	['gif', /^47494638/u],
	['webp_pipe', /^52494646.{8}57454250/u]
]

// The least of an icon's ink that has to stand out for it to need no square of its own.
const SEEN = 0.25

// The kinds of picture an icon may be, by the reader that opens each.
export type IconFormat = typeof IconFormat.Type
export const IconFormat = Schema.Literals(['gif', 'ico', 'jpeg_pipe', 'png_pipe', 'webp_pipe'])

// The square behind an icon that would be lost on a page: a light one behind a dark icon, a dark one behind a white icon.
export type Plate = typeof Plate.Type
export const Plate = Schema.Literals(['dark', 'light'])

export function iconFormat(bytes: Uint8Array) {
	const start = pipe(
		Array.fromIterable(bytes.subarray(0, 12)),
		Array.map(byte => String.padStart(byte.toString(16), 2, '0')),
		Array.join('')
	)
	return pipe(
		SIGNATURES,
		Array.findFirst(signature => Option.isSome(String.match(start, signature[1]))),
		Option.map(signature => signature[0])
	)
}

// How far an icon's side, as its `sizes` says, is from the smallest that stays sharp; a smaller one comes after every larger.
function distance(sizes: string) {
	const side = pipe(
		String.match(sizes, /(?<side>\d+)x\d+/u),
		Option.flatMap(found => Number.parse(found[1] ?? '')),
		Option.getOrElse(Function.constant(0))
	)
	return side >= 48 ? side - 48 : 1000 - side
}

// Where a site's icon may be, best first: those its page names, then the names every site may use.
export function iconLinks(html: string, page: URL) {
	return pipe(
		elements(parse(html), /^link$/u),
		Array.map(link => {
			function read(name: string) {
				return Option.getOrElse(attribute(link, name), Function.constant(''))
			}
			return {far: distance(read('sizes')), href: read('href'), rel: read('rel'), type: read('type')}
		}),
		Array.filter(link => Option.isSome(String.match(link.rel, /(?:^|\s)(?:apple-touch-)?icon(?:\s|$)/iu))),
		Array.filter(link => !String.includes(String.toLowerCase(`${link.type} ${link.href}`), 'svg')),
		Array.sortWith(Struct.get('far'), Order.Number),
		Array.map(Struct.get('href')),
		Array.map(href => String.replace(href, /#.*$/su, '')),
		Array.filterMap(href => Result.fromOption(parseUrl(href, {base: page}), Function.constUndefined)),
		// Each once however it was spelled, and a page naming thousands never has Stash ask for them all.
		Record.fromIterableBy(Struct.get('href')),
		Record.values,
		Array.take(6),
		Array.appendAll(Array.map(['/favicon.ico', '/favicon.png', '/apple-touch-icon.png'], name => new URL(name, page))),
		Array.dedupeWith((one, other) => one.href === other.href)
	)
}

// A colour channel's light, on a scale that adds up.
function light(value: number) {
	const part = value / 255
	return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
}

// Whether an icon needs a square of its own to be seen on a dark and on a light page, by its RGBA pixels. One that fills its square brings its own.
export function plateOf(pixels: Uint8Array) {
	const inks = pipe(
		Array.chunksOf(Array.fromIterable(pixels), 4),
		Array.filter(pixel => (pixel[3] ?? 0) > 127),
		Array.map(pixel => 0.2126 * light(pixel[0]) + 0.7152 * light(pixel[1] ?? 0) + 0.0722 * light(pixel[2] ?? 0))
	)
	// Whether too little of it is seen on one of the two pages.
	const lost = flow(
		(seen: Predicate.Predicate<number>) => Array.countBy(inks, seen),
		count => count < inks.length * SEEN
	)
	if (inks.length > (pixels.length / 4) * 0.9) return Option.none<Plate>()
	if (lost(ink => ink > 0.1)) return Option.some<Plate>('light')
	return Option.liftPredicate<Plate>('dark', () => lost(ink => ink < 0.7))
}
