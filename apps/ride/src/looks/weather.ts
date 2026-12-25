// Sun, rain and night: the colours of light, sky and mist. Another weather is one entry here.
import {Function, Option, Schema} from 'effect'

import {hexColour} from './world.ts'
import type {World, WorldWord} from './world.ts'

const PALETTES: Readonly<Record<Weather, Palette>> = {
	night: {
		clouds: ['#3b3468', '#1e1a3c'],
		deep: '#0d0b1e',
		// oxlint-disable-next-line @deslop/lint/no-blue -- Light of the painted night scene, not interface colour.
		fog: '#312d5e',
		// oxlint-disable-next-line @deslop/lint/no-blue -- Light of the painted night scene, not interface colour.
		half: '#4a4d8c',
		// oxlint-disable-next-line @deslop/lint/no-blue -- Light of the painted night scene, not interface colour.
		shade: '#2b2a59',
		sky: ['#0d0b1f', '#2f2758', '#ece6ea'],
		// oxlint-disable-next-line @deslop/lint/no-blue -- Light of the painted night scene, not interface colour.
		sun: '#6a74b4',
		thick: 1.15
	},
	rain: {
		clouds: ['#9b9dab', '#5b5d76'],
		deep: '#23213a',
		fog: '#a0a2b0',
		half: '#aeb0ba',
		shade: '#66677f',
		sky: ['#565a72', '#9a9ba8', '#cfd0d2'],
		sun: '#dfe1e4',
		thick: 1.45
	},
	sun: {
		clouds: ['#fffaf0', '#d8c3a8'],
		deep: '#2a2440',
		fog: '#ecd2b2',
		half: '#e2cdb0',
		shade: '#7f7796',
		sky: ['#f0e4cc', '#e9b98c', '#ff4a1c'],
		sun: '#fff4dc',
		thick: 1
	}
}

export type Weather = typeof Weather.Type
export const Weather = Schema.Literals(['sun', 'rain', 'night'])

export function weatherOf(name: string) {
	return Option.getOrElse(Schema.decodeUnknownOption(Weather)(name), Function.constant('sun' as const))
}

type Palette = {
	readonly clouds: readonly [string, string]
	readonly deep: string
	readonly fog: string
	readonly half: string
	readonly shade: string
	readonly sky: readonly [string, string, string]
	readonly sun: string
	readonly thick: number
}

export function setWeather(world: World, weather: Weather) {
	const p = PALETTES[weather]
	const colours: readonly (readonly [WorldWord, string])[] = [
		['uSunC', p.sun],
		['uHalf', p.half],
		['uShade', p.shade],
		['uDeep', p.deep],
		['uFog', p.fog],
		['uS0', p.sky[0]],
		['uS1', p.sky[1]],
		['uS2', p.sky[2]],
		['uC0', p.clouds[0]],
		['uC1', p.clouds[1]],
		['uInkC', '#17121f']
	]
	for (const colour of colours) world.set(colour[0], hexColour(colour[1]))
	world.set('uNight', [weather === 'night' ? 1 : 0])
	world.set('uRain', [weather === 'rain' ? 1 : 0])
	world.set('uFogK', [p.thick])
}
