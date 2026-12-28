import foldedSettings from './folded-settings.webp?url'
import foldedSpeed from './folded-speed.webp?url'
import openSettings from './open-settings.webp?url'
// Fixed strokes (paper, lettering, badges and tabs) at three pixels a
// point. The figures, graph, ticks and sliders are drawn over them live.
import openSpeed from './open-speed.webp?url'
import sidewaysSettings from './sideways-settings.webp?url'
import sidewaysSpeed from './sideways-speed.webp?url'

export type Rect = readonly [number, number, number, number]
const OPEN = {
	camera: [304, 30, 256, 70],
	corner: [463, 184, 96.535, 54],
	cpu: [28, 146],
	dev: [160, 105, 130, 54],
	gpu: [28, 122],
	high: 334,
	left: [21, 105, 114.455, 54],
	line: [190, 34, 344, 128],
	maps: [
		[26, 192, 172, 44],
		[206, 192, 172, 44],
		[386, 192, 172, 44],
		[26, 234, 172, 44],
		[206, 234, 172, 44],
		[386, 234, 172, 44]
	],
	name: [304, 105, 256, 54],
	num: [36, 30, 9.2],
	settings: openSettings,
	sound: [26, 30, 256, 70],
	speed: openSpeed,
	stats: [
		[28, 194],
		[118, 194],
		[222, 194]
	],
	tabs: [
		[15, 274, 174, 54],
		[190, 274, 174, 54],
		[365, 274, 174, 54]
	],
	unit: 2.3,
	wide: 585
} as const
const FOLDED = {
	camera: [200, 26, 172, 66],
	corner: [227, 206, 93.62755000000001, 54],
	cpu: [176, 54],
	dev: [122, 100, 92, 54],
	gpu: [176, 28],
	high: 324,
	left: [13, 100, 105.4075, 54],
	line: [20, 96, 326, 74],
	maps: [
		[18, 178, 118, 44],
		[138, 178, 118, 44],
		[258, 178, 118, 44],
		[18, 220, 118, 44],
		[138, 220, 118, 44],
		[258, 220, 118, 44]
	],
	name: [218, 100, 156, 54],
	num: [32, 22, 6.8],
	settings: foldedSettings,
	sound: [18, 26, 172, 66],
	speed: foldedSpeed,
	stats: [
		[20, 180],
		[112, 180],
		[206, 180]
	],
	tabs: [
		[10, 258, 116.33666666666667, 60],
		[127.33666666666667, 258, 135.32666666666665, 60],
		[263.6633333333333, 258, 116.33666666666667, 60]
	],
	unit: 1.95,
	wide: 390
} as const
const SIDEWAYS = {
	camera: [20, 72, 220, 54],
	corner: [611, 62, 93.62755000000001, 54],
	cpu: [19, 102],
	dev: [259, 72, 120, 54],
	gpu: [19, 82],
	high: 185,
	left: [259, 18, 105.4075, 54],
	line: [170, 16, 278, 106],
	maps: [
		[388, 38, 110, 44],
		[500, 38, 110, 44],
		[612, 38, 110, 44],
		[388, 82, 110, 44],
		[500, 82, 110, 44],
		[612, 82, 110, 44]
	],
	name: [500, 10, 208, 30],
	num: [32, 14, 6],
	settings: sidewaysSettings,
	sound: [20, 16, 220, 54],
	speed: sidewaysSpeed,
	stats: [
		[488, 18],
		[560, 18],
		[642, 18]
	],
	tabs: [
		[9, 129, 174, 50],
		[184, 129, 174, 50],
		[359, 129, 174, 50]
	],
	unit: 1.95,
	wide: 726
} as const
export type Plan = typeof OPEN | typeof FOLDED | typeof SIDEWAYS
export function paper(wide: number, high: number) {
	if (high < 600) return SIDEWAYS
	return wide < 500 ? FOLDED : OPEN
}
