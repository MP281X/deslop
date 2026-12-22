import {assert, it} from '@effect/vitest'

import {Array, Option, Struct, pipe} from 'effect'

import {iconFormat, iconLinks, plateOf} from './icons.ts'

const PAGE = new URL('https://example.com/')

it('asks for the smallest sharp icon a page names, never a drawing, then for the names every site may use', () => {
	const html = `<link rel="icon" type="image/svg+xml" href="/icon.svg">
		<link rel="shortcut icon" href="/small.ico">
		<link rel="icon" sizes="144x144" href="https://cdn.example.net/large.png">
		<link rel="icon" sizes="48x48" href="sharp.png">
		<link rel="apple-touch-icon" href="data:image/png;base64,AAAA">`
	assert.deepStrictEqual(Array.map(iconLinks(html, PAGE), Struct.get('href')), [
		'https://example.com/sharp.png',
		'https://cdn.example.net/large.png',
		'https://example.com/small.ico',
		'https://example.com/favicon.ico',
		'https://example.com/favicon.png',
		'https://example.com/apple-touch-icon.png'
	])
})

it('counts one address once however it is spelled, and asks for six of a page naming more', () => {
	const spelled = '<link rel="icon" href="/a.png"><link rel="icon" href="https://example.com/a.png#b">'
	const many = pipe(
		9,
		Array.makeBy(at => `<link rel="icon" href="/${at}.png">`),
		Array.join('')
	)
	assert.deepStrictEqual(pipe(iconLinks(spelled + many, PAGE), Array.take(7), Array.map(Struct.get('pathname'))), [
		'/a.png',
		'/0.png',
		'/1.png',
		'/2.png',
		'/3.png',
		'/4.png',
		'/favicon.ico'
	])
})

it('tells a picture by its bytes, and takes a page or a drawing for none', () => {
	assert.deepStrictEqual(
		iconFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
		Option.some('png_pipe')
	)
	assert.deepStrictEqual(iconFormat(new Uint8Array([0, 0, 1, 0, 2, 0])), Option.some('ico'))
	assert.deepStrictEqual(iconFormat(new TextEncoder().encode('<svg onload="alert(1)">')), Option.none())
	assert.deepStrictEqual(iconFormat(new Uint8Array()), Option.none())
})

// Ten pixels, this many of them inked and the rest clear.
function icon(ink: readonly number[], inked: number) {
	return new Uint8Array(Array.flatten(Array.makeBy(10, index => (index < inked ? [...ink, 255] : [0, 0, 0, 0]))))
}

it('puts a light square behind a dark icon and a dark one behind a white icon', () => {
	assert.deepStrictEqual(plateOf(icon([15, 20, 25], 4)), Option.some('light'))
	assert.deepStrictEqual(plateOf(icon([255, 255, 255], 4)), Option.some('dark'))
	assert.deepStrictEqual(plateOf(icon([255, 0, 51], 4)), Option.none())
	assert.deepStrictEqual(plateOf(icon([0, 0, 0], 10)), Option.none())
})
