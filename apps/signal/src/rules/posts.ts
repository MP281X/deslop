// Who stands watch in a town: along its streets, never two on one stretch, and always one where the lowest street begins.
import {Array, Number, Option, pipe} from 'effect'

import {STOREY} from './house.ts'
import {FIELD, scatter} from './survey.ts'
import {wardsAt} from './town.ts'
import type {Town} from './town.ts'
import {rowAt, STREET} from './ward.ts'

// The first of a town's watch whose stretch of street lies in this field.
export function watchOf(town: Town, i: number, j: number) {
	return pipe(
		wardsAt(town, i, j),
		Array.flatMap(site => {
			const [a, b, key] = site.options.key
			return Array.makeBy(Number.increment(site.options.rows), row => {
				const share = row === 0 ? 0.12 : 0.2 + 0.6 * scatter(a + row, b, key + 31)
				const u = site.options.length * share
				const v = rowAt(row) + STREET / 2
				return {
					kind: Math.floor(scatter(a + row, b, key + 37) * 4),
					x: site.frame.east(u, v),
					y: site.options.y + row * site.options.rise * STOREY,
					// Looking down the longer stretch of the street.
					yaw: share < 0.5 ? site.frame.angle : site.frame.angle + Math.PI,
					z: site.frame.south(u, v)
				}
			})
		}),
		Array.findFirst(post => Math.floor(post.x / FIELD) === i && Math.floor(post.z / FIELD) === j),
		Option.map(post => ({
			at: {x: post.x, y: post.y, yaw: post.yaw, z: post.z},
			kind: post.kind,
			radius: 14,
			sand: false,
			stays: true
		}))
	)
}
