import {assert, it} from '@effect/vitest'

import {Array, Struct} from 'effect'

import {layoutFindings, sheetFindings, stylesheetFindings} from '#lib/design-scale.ts'

it('rejects light-dark() between amounts, and accepts it between colours', () => {
	const rejected = stylesheetFindings(':root {\n\t--tone-ink: light-dark(35%, 0%);\n}\n')
	assert.deepStrictEqual(Array.map(rejected, Struct.get('line')), [2])
	const accepted = stylesheetFindings(
		'.ui-chip {\n\tcolor: light-dark(color-mix(in srgb, var(--error), var(--ink) 35%), var(--error));\n}\n'
	)
	assert.deepStrictEqual(accepted, [])
})

it('keeps color-scheme on the root, except the dark scheme the reader pins', () => {
	assert.deepStrictEqual(stylesheetFindings(':root {\n\tcolor-scheme: light dark;\n}\n'), [])
	assert.deepStrictEqual(stylesheetFindings('.ui-cinema {\n\tcolor-scheme: dark;\n}\n'), [])
	assert.deepStrictEqual(
		Array.map(stylesheetFindings('.ui-cinema {\n\tcolor-scheme: light;\n}\n'), Struct.get('line')),
		[2]
	)
	assert.deepStrictEqual(
		Array.map(stylesheetFindings('.ui-card {\n\tcolor-scheme: dark;\n}\n'), Struct.get('line')),
		[2]
	)
})

it('keeps the pixels of an app’s icon whole', () => {
	assert.deepStrictEqual(
		Array.map(
			stylesheetFindings(
				'.ui-mark {\n\t> img[data-pixel] {\n\t\twidth: 20px;\n\t\theight: 64px;\n\t}\n\t> img:not([data-pixel]) {\n\t\twidth: 20px;\n\t}\n}\n'
			),
			Struct.get('line')
		),
		[3]
	)
})

it('keeps every corner square', () => {
	assert.deepStrictEqual(
		Array.map(stylesheetFindings('.ui-menu {\n\tborder-radius: 10px;\n}\n'), Struct.get('line')),
		[2]
	)
	assert.deepStrictEqual(stylesheetFindings('.ui-menu {\n\tborder-radius: 50%;\n}\n'), [])
})

it('takes an own look only outside the system, with a reason and on its own classes', () => {
	const own = '/* design-scale: off -- A public poster. */\n'
	const cases = [
		{css: `${own}.poster {\n\tgap: 5px;\n\t& .ui-icon {\n\t\tgap: 5px;\n\t}\n}\n`, lines: [], system: false},
		{css: `${own}.poster {\n\tgap: 4px;\n}\n`, lines: [1], system: true},
		{css: '.poster {\n\tgap: 4px;\n}\n', lines: [1], system: false},
		{css: '/* design-scale: off --  */\n.poster {\n\tgap: 4px;\n}\n', lines: [1], system: false},
		{css: `${own}@media print {\n\t.ui-icon {\n\t\tgap: 5px;\n\t}\n}\n`, lines: [3], system: false},
		{css: `${own}.poster :is(.ui-row, .ui-icon) {\n\tgap: 5px;\n}\n`, lines: [], system: false},
		{css: `${own}:is(.poster, .ui-row) {\n\tcolor: red;\n}\n`, lines: [2], system: false},
		{css: `${own}:is(.poster, .leaflet) .ui-row {\n\tcolor: red;\n}\n`, lines: [], system: false},
		{css: `${own}body:not(.poster) {\n\t& .ui-row {\n\t\tcolor: red;\n\t}\n}\n`, lines: [3], system: false},
		{css: `${own}body {\n\t& .ui-row {\n\t\tcolor: red;\n\t}\n}\n`, lines: [3], system: false},
		{css: `${own}.poster .ui-icon,\n.ui-row {\n\tgap: 5px;\n}\n`, lines: [3], system: false}
	]
	for (const sheet of cases) {
		assert.deepStrictEqual(Array.map(sheetFindings(sheet.css, sheet), Struct.get('line')), sheet.lines)
	}
})

it('accepts app geometry and token spacing, leaving appearance to components', () => {
	assert.deepStrictEqual(
		layoutFindings(
			'.app-wall {display:grid; grid-template-columns: repeat(2, 1fr); gap:var(--space-8); position:sticky; top:0; scroll-snap-type:x mandatory; width:240px; content-visibility:auto; contain-intrinsic-block-size:auto 210px;}'
		),
		[]
	)
	const bad = [
		'color: var(--ink)',
		'font: inherit',
		'font-size:1rem',
		'background:red',
		'border-radius:0',
		'box-shadow:none',
		'--ink:red',
		'gap:8px',
		'gap:var(--space-7)',
		'padding:calc(7px + var(--gutter))',
		'padding:1rem',
		'border:0',
		'opacity:0.4'
	]
	for (const value of bad) {
		assert.deepStrictEqual(Array.map(layoutFindings(`.app-row {\n${value};\n}`), Struct.get('line')), [2])
	}
	assert.deepStrictEqual(
		Array.map(layoutFindings('/* design-scale: off -- no */\n.app-row { COLOR: red; }'), Struct.get('line')),
		[2]
	)
})

it('allows only composited transitions and discrete switches', () => {
	const css = Array.join(
		[
			'.row { transition: background-color 80ms ease; }',
			'.row { transition: 100ms; }',
			'.row { transition-property: opacity, width; }',
			'.row { transition: opacity 80ms, transform 100ms cubic-bezier(0, 0, 1, 1); }',
			'.row { transition: display 300ms allow-discrete; }'
		],
		'\n'
	)
	assert.deepStrictEqual(Array.map(stylesheetFindings(css), Struct.get('line')), [1, 2, 3])
})
