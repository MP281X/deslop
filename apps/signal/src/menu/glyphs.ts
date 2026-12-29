import {Array, Option, Record, String, pipe} from 'effect'

// Hand-drawn letter polylines shared by the paper menu and over-head friend names.
// Decode once for both the canvas pen and the two GPU passes over names.
const PATHS: Readonly<Record<string, readonly (readonly number[])[]>> = Record.map(
	{
		'%': '4006 0011 3546',
		'-': '0333',
		'.': '1516',
		'0': '20020426444220',
		'1': '011006',
		'2': '01103041420646',
		'3': '0040224344361605',
		'4': '36300444',
		'5': '4000023243453605',
		'6': '300205163645433304',
		'7': '004016',
		'8': '10010243453616050342413010',
		'9': '423303021030414536',
		A: '062046 1333',
		B: '0006 0030413203 03334506',
		C: '412000061646',
		D: '0006 002041452606',
		E: '40000646 0333',
		F: '400006 0333',
		G: '4120010526464323',
		H: '0006 4046 0343',
		I: '0040 2026 0646',
		J: '0040452605',
		K: '0006 400346',
		L: '000646',
		M: '0600244046',
		N: '06004640',
		O: '10414536050110',
		P: '060030414303',
		Q: '10414536050110 2446',
		R: '060030414303 2346',
		S: '4120011233442605',
		T: '0040 2026',
		U: '0005264540',
		V: '002640',
		W: '0006234640',
		X: '0046 4006',
		Y: '002340 2326',
		Z: '00400646'
	},
	glyph =>
		pipe(
			glyph,
			String.split(' '),
			Array.map(path =>
				pipe(
					path,
					String.split(''),
					Array.map(
						(digit, i) => ((Option.getOrUndefined(String.codePointAt(digit, 0)) ?? 48) - 48) * (i % 2 === 0 ? 0.78 : 1)
					)
				)
			)
		)
)

function glyphStep(letter: string, unit: number) {
	if (letter === ' ') return 2.6 * unit
	return unit * (letter === '1' || letter === '.' ? 2.25 : 4.55)
}

export function letters(
	text: string,
	unit: number,
	draw: (path: readonly number[], left: number, index: number) => void
) {
	const cursor = {left: 0}
	pipe(
		text,
		String.split(''),
		Array.forEach((letter, index) => {
			for (const path of PATHS[letter] ?? []) draw(path, cursor.left, index)
			cursor.left += glyphStep(letter, unit)
		})
	)
}

// Single source of truth for hand-drawn text width across paper menu, carets and labels.
export function textWidth(text: string, unit: number) {
	if (String.isEmpty(text)) return 0
	return pipe(
		text,
		String.split(''),
		Array.reduce(-1.45 * unit, (width, letter) => width + glyphStep(letter, unit))
	)
}
