// Every painted sheet of the foundry, in the order they are fetched.
import {Array, Schema, Struct} from 'effect'

import type {Texture} from 'three'

import breathUrl from './breath.webp?url'
import paintR1Url from './paint-r1.webp?url'
import paintR2Url from './paint-r2.webp?url'
import paintR3Url from './paint-r3.webp?url'
import paintR4Url from './paint-r4.webp?url'
import paintR5Url from './paint-r5.webp?url'
import paintR6Url from './paint-r6.webp?url'
import paintR7Url from './paint-r7.webp?url'
import paintR8Url from './paint-r8.webp?url'
import paintW1Url from './paint-w1.webp?url'
import paintW2Url from './paint-w2.webp?url'
import plate4Url from './plate-4.webp?url'
import plate5Url from './plate-5.webp?url'
import plate8Url from './plate-8.webp?url'
import plate9Url from './plate-9.webp?url'
import plate12Url from './plate-12.webp?url'
import plate13Url from './plate-13.webp?url'
import plate14Url from './plate-14.webp?url'
import plate15Url from './plate-15.webp?url'
import plate20Url from './plate-20.webp?url'
import plate21Url from './plate-21.webp?url'
import plate22Url from './plate-22.webp?url'
import plate23Url from './plate-23.webp?url'
import skinFloorUrl from './skin-floor.webp?url'
import skinIronUrl from './skin-iron.webp?url'
import skinLavaUrl from './skin-lava.webp?url'
import skinPourUrl from './skin-pour.webp?url'
import skinRockUrl from './skin-rock.webp?url'
import skinStrokesUrl from './skin-strokes.webp?url'
import skinWallUrl from './skin-wall.webp?url'
import skinWoodUrl from './skin-wood.webp?url'
import splashUrl from './splash.webp?url'
import vaultUrl from './vault.webp?url'

import type {Sheet} from '#worlds/sheet.ts'

// Which plates of the builder's stand in this city; each has a layer of its own, in this order.
const PLATES = [
	{id: 4, url: plate4Url},
	{id: 5, url: plate5Url},
	{id: 8, url: plate8Url},
	{id: 9, url: plate9Url},
	{id: 12, url: plate12Url},
	{id: 13, url: plate13Url},
	{id: 14, url: plate14Url},
	{id: 15, url: plate15Url},
	{id: 20, url: plate20Url},
	{id: 21, url: plate21Url},
	{id: 22, url: plate22Url},
	{id: 23, url: plate23Url}
]

// For each plate of the builder the layer it lies in.
export function plateSlots() {
	const slots = new Float32Array(24)
	Array.forEach(PLATES, (plate, layer) => {
		slots[plate.id] = layer
	})
	return slots
}

export type SheetName = typeof SheetName.Type
export const SheetName = Schema.Literals(['uBreath', 'uPaint', 'uPlate', 'uSheet', 'uSkin', 'uSplash', 'uVault'])

// The tiles are the numbers of the small pictures in their one file. Where pressed pictures cannot be kept, the walls and plates come at half size.
export function foundrySheets(
	show: (name: SheetName, texture: Texture) => void,
	options: {readonly isPressed: boolean}
) {
	const share = options.isPressed ? 1 : 2
	return [
		{
			anisotropy: 1,
			height: 1024,
			kind: 'sky',
			show: texture => {
				show('uVault', texture)
			},
			tiles: [42],
			urls: [vaultUrl],
			width: 1536,
			wrap: 'MIRRORED_REPEAT'
		},
		{
			anisotropy: 8,
			height: 1024,
			kind: 'colour',
			show: texture => {
				show('uPaint', texture)
			},
			tiles: Array.range(0, 9),
			urls: [
				paintR1Url,
				paintR2Url,
				paintR3Url,
				paintR4Url,
				paintR5Url,
				paintR6Url,
				paintR7Url,
				paintR8Url,
				paintW1Url,
				paintW2Url
			],
			width: 1536,
			wrap: 'CLAMP_TO_EDGE'
		},
		{
			anisotropy: 4,
			height: 2048 / share,
			kind: 'colour',
			show: texture => {
				show('uSheet', texture)
			},
			tiles: Array.range(10, 13),
			urls: [skinWallUrl, skinIronUrl, skinRockUrl, skinWoodUrl],
			width: 2048 / share,
			wrap: 'REPEAT'
		},
		{
			anisotropy: 4,
			height: 1024,
			kind: 'colour',
			show: texture => {
				show('uSkin', texture)
			},
			tiles: Array.range(14, 17),
			urls: [skinLavaUrl, skinStrokesUrl, skinPourUrl, skinFloorUrl],
			width: 1024,
			wrap: 'REPEAT'
		},
		{
			anisotropy: 1,
			height: 768,
			kind: 'air',
			show: texture => {
				show('uBreath', texture)
			},
			tiles: [43],
			urls: [breathUrl],
			width: 1152,
			wrap: 'CLAMP_TO_EDGE'
		},
		{
			anisotropy: 1,
			height: 768,
			kind: 'air',
			show: texture => {
				show('uSplash', texture)
			},
			tiles: [44],
			urls: [splashUrl],
			width: 768,
			wrap: 'CLAMP_TO_EDGE'
		},
		{
			anisotropy: 4,
			height: 1024 / share,
			kind: 'colour',
			show: texture => {
				show('uPlate', texture)
			},
			tiles: Array.map(PLATES, plate => 18 + plate.id),
			urls: Array.map(PLATES, Struct.get('url')),
			width: 1024 / share,
			wrap: 'MIRRORED_REPEAT'
		}
	] satisfies readonly Sheet[]
}
