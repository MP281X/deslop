import {assert, it} from '@effect/vitest'

import {Array, Struct} from 'effect'

import {nextActivation} from './offline.ts'

function keptDuring(deployments: readonly string[]) {
	const [, kept] = Array.mapAccum(deployments, Array.empty<{name: string; sequence: number}>(), (releases, current) => {
		// CacheStorage keeps creation order even when an existing cache becomes active again.
		const installed = Array.some(releases, release => release.name === current)
			? releases
			: // oxlint-disable-next-line @deslop/lint/no-accumulating-copy -- Only the current and previous cache survive each activation, so the fixture copies at most two entries.
				Array.append(releases, {name: current, sequence: 0})
		const next = nextActivation(current, installed)
		const retained = Array.flatMap(installed, release => {
			if (release.name === current) return [{name: current, sequence: next.sequence}]
			if (release.name === next.previous) return [release]
			return []
		})
		return [retained, Array.map(retained, Struct.get('name'))]
	})
	return kept
}

it('keeps the previous active release across successive deploys', () => {
	assert.deepStrictEqual(keptDuring(['A', 'B', 'C']), [['A'], ['A', 'B'], ['B', 'C']])
})

it('remembers that a rolled-back release activated most recently', () => {
	assert.deepStrictEqual(keptDuring(['A', 'B', 'A', 'C']), [['A'], ['A', 'B'], ['A', 'B'], ['A', 'C']])
})

it('keeps activation order across repeated rollbacks', () => {
	assert.deepStrictEqual(keptDuring(['A', 'B', 'A', 'B', 'A', 'C', 'A', 'C', 'A', 'D']), [
		['A'],
		['A', 'B'],
		['A', 'B'],
		['A', 'B'],
		['A', 'B'],
		['A', 'C'],
		['A', 'C'],
		['A', 'C'],
		['A', 'C'],
		['A', 'D']
	])
})
