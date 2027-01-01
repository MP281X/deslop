import {assert, it} from '@effect/vitest'

import {Array, Duration, Option, Struct} from 'effect'

import {linksOf, pieceOf, placePictures, withStills} from './document.ts'

it('numbers each web picture once in order after the ones placed already, and keeps only the words of any other', () => {
	assert.deepStrictEqual(
		placePictures(
			'![A](https://example.com/a.png) ![B](picture:0) ![A again](https://example.com/a.png) ![C](data:x) ![D](https://example.com/d.png)',
			2
		),
		{
			markdown: '![A](picture:2) ![B](picture:0) ![A again](picture:2) C ![D](picture:3)',
			urls: ['https://example.com/a.png', 'https://example.com/d.png']
		}
	)
})

it('puts each still before the first line said at or after its time, and the late ones last', () => {
	assert.strictEqual(
		withStills('[00:00] Hello\n[01:05] Later\n', [
			{label: 'End', position: 2, seconds: Duration.seconds(200)},
			{label: 'Middle', position: 1, seconds: Duration.seconds(30)},
			{label: 'Start', position: 0, seconds: Duration.seconds(0)}
		]),
		'![Start](picture:0)\n[00:00] Hello\n![Middle](picture:1)\n[01:05] Later\n![End](picture:2)'
	)
})

// A document read piece after piece to its end.
function piecesOf(document: string, tokens: number) {
	return Array.unfold(0, offset => {
		if (offset >= document.length) return Option.none()
		const piece = pieceOf(document, {offset, tokens})
		return Option.some([piece, offset + piece.length] as const)
	})
}

it('leaves a picture cut in half to the next piece, and reads on past one longer than a piece', () => {
	assert.deepStrictEqual(piecesOf('One ![a](picture:0) two', 8), ['One ', '![a](picture:0) ', 'two'])
	assert.deepStrictEqual(piecesOf('Chart ![a (b) c](picture:0)', 11), ['Chart ', '![a (b) c](picture:0)'])
	assert.deepStrictEqual(piecesOf('Chart ![a](picture:0)', 4), ['Chart ', '![a](pic', 'ture:0)'])
	assert.deepStrictEqual(piecesOf('![ stray ![a](picture:0)', 7), ['![ stray ', '![a](picture:0', ')'])
	const long = 'One ![a long label](picture:0) later'
	assert.strictEqual(Array.join(piecesOf(long, 4), ''), long)
})

it('ends a piece at a whole character within its tokens, and prices an escape at more', () => {
	assert.strictEqual(pieceOf('%E0%A4 5%', {offset: 0, tokens: 6}), '%E0%A4')
	assert.strictEqual(pieceOf('日本語', {offset: 0, tokens: 4}), '日本')
	assert.strictEqual(pieceOf('a🙂🙂', {offset: 0, tokens: 4}), 'a🙂')
})

it('starts labels anew after stray brackets and takes only the first name of a repeated link', () => {
	const target = 'https://example.com/post'
	const text = `[[[Read](${target}) [Again](${target}) ![ ![See](${target})`
	assert.deepStrictEqual(Array.map(linksOf(text), Struct.get('text')), ['Read'])
	assert.include(placePictures(text, 0).markdown, '![ ![See](picture:0)')
})
