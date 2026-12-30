import {Predicate} from 'effect'

import {Dice} from './dice.ts'

import {clamp, forRange} from '#rules/math.ts'

// A panorama and sixteen bristle stamps in the same mip chain. Draw once
// at load, not over the network or on the critical path of each picture.
export function brushwork() {
	const sheet = new OffscreenCanvas(2048, 512)
	const context = sheet.getContext('2d')
	if (Predicate.isNull(context)) return sheet
	const c = context
	const paint = c.fill.bind(c)
	const dice = new Dice(971)
	const tones = ['#9eb5d2', '#b1c5df', '#c4d2e5', '#d8dfeb', '#eaeaf0', '#fff8eb', '#fffdf4'] as const
	// Paint from the tops down so each new billow overlaps the last.
	for (const puff of [
		[111, 326, 154],
		[308, 317, 86],
		[470, 274, 170],
		[696, 315, 81],
		[914, 305, 215],
		[1091, 311, 86],
		[1277, 289, 195],
		[1519, 324, 113],
		[1716, 260, 218],
		[1936, 313, 107]
	] as const) {
		const [x, y, size] = puff
		forRange(0, 39, i => {
			const high = 1 - i / 39
			const u = dice.next(-1, 1) * (1 - 0.66 * high * high)
			const px = x + u * size
			const py = y - size * high * high * (0.59 - 0.26 * Math.abs(u))
			const r = size * dice.next(0.1, 0.31) * (1 - 0.44 * Math.abs(u))
			const light = 0.37 + dice.next(-0.07, 0.11) + high * high * 0.36 - 0.13 * u
			forRange(0, 37, () => {
				const angle = dice.next(0, Math.PI * 2)
				const span = Math.sqrt(dice.next())
				const dx = Math.cos(angle) * span
				const dy = Math.sin(angle) * span
				const d = r * dice.next(0.17, 0.48) * (1.32 - 0.57 * span)
				const value = clamp(light - 0.27 * dy - 0.13 * dx + dice.next(-0.08, 0.08))
				c.fillStyle = tones[Math.floor(6 * value)] ?? tones[0]
				const centre = px + r * dx
				function dab(at: number) {
					c.beginPath()
					c.ellipse(at, py + r * dy * 0.83, d, d * 0.88, 0, 0, Math.PI * 2)
					paint()
				}
				dab(centre)
				if (centre < d) dab(centre + sheet.width)
				if (centre + d > sheet.width) dab(centre - sheet.width)
			})
		})
	}
	c.clearRect(0, 368, 2048, 144)
	forRange(0, 16, i => {
		c.setTransform(1, 0, 0, 1, 128 * i + 64, 510)
		const curl = dice.next(-15, 15)
		forRange(0, 19, () => {
			const x = dice.next(-42, 42)
			const y = -116 * (dice.next(0.68, 1) - 0.006 * Math.abs(x))
			const tip = curl + x * dice.next(0.48, 1)
			const width = dice.next(3, 14)
			c.fillStyle = `rgb(${Math.floor(dice.next(65, 223))},255,0)`
			c.beginPath()
			c.moveTo(x * 0.51 - width * 0.51, 2)
			c.quadraticCurveTo(x - 0.3 * width + 0.7 * curl, y * 0.71, tip, y)
			c.lineTo(tip + dice.next(1, 6), y + dice.next(0, 4))
			c.quadraticCurveTo(x + width + 0.7 * curl, y * 0.46, x * 0.51 + width * 0.51, 2)
			paint()
		})
	})
	return sheet
}
