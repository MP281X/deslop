import {assert, it} from '@effect/vitest'

import {Array, Option, Struct} from 'effect'

import {Block, Inline, ListLine, Swatch, blocksOf, inlinesOf, partsOf} from './markdown.ts'

function line(text: string, options: {readonly depth?: number; readonly number?: string} = {}) {
	return ListLine.make({depth: options.depth ?? 0, number: Option.fromUndefinedOr(options.number), text})
}

it('reads each form a note takes', () => {
	assert.deepStrictEqual(
		blocksOf(
			Array.join(
				[
					'## Set up',
					'Copy the skill.',
					'It stays local.',
					'',
					'```bash',
					'- cp -r skill ~/x',
					'```',
					'---',
					'1. Open it.',
					'   Then wait.',
					'2. Run it:',
					'   - once',
					'',
					'### Limits',
					'| Plan | Price |',
					'| --- | ---: |',
					'| a \\| b | $9 |',
					'> Ship it.',
					'The screen ![A screen](picture:12) shows it.'
				],
				'\n'
			)
		),
		[
			Block.Heading({minor: false, text: 'Set up'}),
			Block.Paragraph({text: 'Copy the skill.\nIt stays local.'}),
			Block.Code({text: '- cp -r skill ~/x'}),
			Block.List({
				lines: [line('Open it.\nThen wait.', {number: '1'}), line('Run it:', {number: '2'}), line('once', {depth: 1})]
			}),
			Block.Heading({minor: true, text: 'Limits'}),
			Block.Table({head: ['Plan', 'Price'], rows: [['a | b', '$9']]}),
			Block.Quote({text: 'Ship it.'}),
			Block.Paragraph({text: 'The screen '}),
			Block.Picture({label: 'A screen', position: 12}),
			Block.Paragraph({text: ' shows it.'})
		]
	)
})

it('shows a table or a list that only names colours as samples', () => {
	const samples = [
		Block.Swatches({
			colours: [Swatch.make({hex: '#C86F4A', name: 'Clay'}), Swatch.make({hex: '#101820', name: 'Night Sky'})]
		})
	]
	assert.deepStrictEqual(blocksOf('| Name | Hex |\n|---|---|\n| Clay | #C86F4A |\n| Night Sky | `#101820` |'), samples)
	assert.deepStrictEqual(blocksOf('- **Clay:** #C86F4A\n- Night Sky (`#101820`)'), samples)
	assert.isTrue(Array.every(blocksOf('- Clay #C86F4A for buttons\n- Moss #5A7247'), Block.is('List')))
})

it('breaks a line at a break, but not in code', () => {
	assert.deepStrictEqual(blocksOf('| a | b |\n|---|---|\n| x<br>y | `<br>` |'), [
		Block.Table({head: ['a', 'b'], rows: [['x<br>y', '`<br>`']]})
	])
	assert.deepStrictEqual(inlinesOf('x<br/>y `<br>`'), [
		Inline.Plain({text: 'x'}),
		Inline.Plain({text: '\n'}),
		Inline.Plain({text: 'y '}),
		Inline.Code({text: '<br>'})
	])
})

it('links addresses on the web alone', () => {
	assert.deepStrictEqual(inlinesOf('[Rust](https://example.com/Rust_(language))'), [
		Inline.Link({href: 'https://example.com/Rust_(language)', text: 'Rust'})
	])
	assert.deepStrictEqual(inlinesOf('See github.com/a/b_c, [Specimen](www.behance.net/x) or `fontshare.com`.'), [
		Inline.Plain({text: 'See '}),
		Inline.Link({href: 'https://github.com/a/b_c', text: 'github.com/a/b_c'}),
		Inline.Plain({text: ', '}),
		Inline.Link({href: 'https://www.behance.net/x', text: 'Specimen'}),
		Inline.Plain({text: ' or '}),
		Inline.Link({href: 'https://fontshare.com', text: 'fontshare.com'}),
		Inline.Plain({text: '.'})
	])
	assert.deepStrictEqual(inlinesOf('**Run** `npm i` in _src/app.ts_ [now](javascript:x) as me@example.com'), [
		Inline.Strong({text: 'Run'}),
		Inline.Plain({text: ' '}),
		Inline.Code({text: 'npm i'}),
		Inline.Plain({text: ' in '}),
		Inline.Emphasis({text: 'src/app.ts'}),
		Inline.Plain({text: ' '}),
		Inline.Plain({text: 'now'}),
		Inline.Plain({text: ' as me@example.com'})
	])
	assert.deepStrictEqual(inlinesOf('*[Pear](example.com/red_pear)* and _a_'), [
		Inline.Emphasis({text: '[Pear](example.com/red_pear)'}),
		Inline.Plain({text: ' and '}),
		Inline.Emphasis({text: 'a'})
	])
})

it('names a colour within a text', () => {
	assert.deepStrictEqual(inlinesOf('**CTA `#FF5A1F`** on #fafafa, not #123'), [
		Inline.Strong({text: 'CTA `#FF5A1F`'}),
		Inline.Plain({text: ' on '}),
		Inline.Colour({hex: '#fafafa'}),
		Inline.Plain({text: ', not #123'})
	])
	assert.deepStrictEqual(inlinesOf('CTA `#FF5A1F`'), [Inline.Plain({text: 'CTA '}), Inline.Colour({hex: '#FF5A1F'})])
})

it('stands a picture beside its words only where several parts are as light', () => {
	const palette = '## White\n- Bone #F3EFE6\n- Clay #E4572E\n![White](picture:1)\n'
	const small = Array.map(partsOf(`Two palettes.\n${palette}${palette}`), Struct.get('aside'))
	const picture = Block.Picture({label: 'White', position: 1})
	assert.deepStrictEqual(small, [Option.none(), Option.some(picture), Option.some(picture)])
	assert.isTrue(Array.every(partsOf(palette), part => Option.isNone(part.aside)))
})

it('keeps literal hashes and picture examples in code', () => {
	const example = 'text ![diagram](picture:1) here'
	assert.deepStrictEqual(blocksOf(Array.join(['# C#', '## C# ###', '```md', example, '```', `\`${example}\``], '\n')), [
		Block.Heading({minor: false, text: 'C#'}),
		Block.Heading({minor: false, text: 'C#'}),
		Block.Code({text: example}),
		Block.Paragraph({text: `\`${example}\``})
	])
})
