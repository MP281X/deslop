// oxlint-disable-next-line effecttsgo/node-builtin-import -- Run by hand on a developer's machine: a dependency for two files is one too many.
import {writeFileSync} from 'node:fs'

// Makes the knight, by hand: `node src/sculpt/knight.ts` from this app writes the body and the moves the page loads. The recordings are fetched each time and not kept.
import {Array, Effect, pipe} from 'effect'

import {FetchHttpClient} from 'effect/http'

import {buildArms} from './knight-arms.ts'
import {counterOf, crushOf, heavyOf, hurtOf, kneelOf, parryOf} from './knight-blows.ts'
import {buildLegs} from './knight-boots.ts'
import {Clay} from './knight-clay.ts'
import {choppingOf, returningOf, risingOf} from './knight-cuts.ts'
import {backOf, forwardOf, guardOf, idleOf, runOf, sidewaysOf, startOf, stopOf, turnOf, walkOf} from './knight-gaits.ts'
import {buildHood} from './knight-hood.ts'
import type {Keys} from './knight-keys.ts'
import {crashOf, dashOf, fallOf, jumpOf, landOf, retreatOf, sideDashOf} from './knight-leaps.ts'
import {buildSword} from './knight-sword.ts'
import {takeOf, unpacked} from './knight-takes.ts'
import {buildYoke} from './knight-yoke.ts'

import {Clip} from '#hero/row.ts'
import {fetchFile} from '#worlds/files.ts'

function fetchTake(path: string) {
	return Effect.map(fetchFile(`https://raw.githubusercontent.com/Shriinivas/cmubvh/main/${path}`), archive =>
		takeOf(unpacked(archive))
	)
}

// Out of takes of mocap.cs.cmu.edu; `src/hero/SOURCES.md` says which move is laid over which.
pipe(
	Effect.all(
		{
			brake: fetchTake('Sequence-113-128/127/Data/127_05.zip'),
			chop: fetchTake('Sequence-076-080/79/Data/79_01.zip'),
			drill: fetchTake('Sequence-076-080/76/Data/76_11.zip'),
			drop: fetchTake('Sequence-081-085/82/Data/82_04.zip'),
			fence: fetchTake('Sequence-001-009/02/Data/02_07.zip'),
			hop: fetchTake('Sequence-060-075/75/Data/75_02.zip'),
			kneel: fetchTake('Sequence-020-029/23/Data/23_03.zip'),
			leap: fetchTake('Sequence-113-128/127/Data/127_25.zip'),
			run: fetchTake('Sequence-113-128/127/Data/127_07.zip'),
			setOff: fetchTake('Sequence-141-144/143/Data/143_03.zip'),
			sideLeap: fetchTake('Sequence-081-085/83/Data/83_05.zip'),
			sideStep: fetchTake('Sequence-081-085/83/Data/83_33.zip'),
			stumble: fetchTake('Sequence-020-029/22/Data/22_12.zip'),
			turn: fetchTake('Sequence-113-128/127/Data/127_15.zip'),
			wait: fetchTake('Sequence-040-045/40/Data/40_10.zip'),
			walk: fetchTake('Sequence-102-111/104/Data/104_02.zip')
		},
		{concurrency: 4}
	),
	Effect.map(takes => {
		const clay = new Clay()
		buildHood(clay)
		buildYoke(clay)
		buildLegs(clay)
		buildArms(clay)
		buildSword(clay)
		writeFileSync('src/hero/knight.bin', clay.pack())
		const guard = guardOf(takes.fence)
		const sideDash: Keys = sideDashOf(takes.sideLeap)
		const moves: Readonly<Record<Clip, Keys>> = {
			back: backOf(takes.drill),
			counter: counterOf(takes.fence),
			crash: crashOf(takes.drop),
			crush: crushOf(takes.stumble),
			cut0: risingOf(takes.fence),
			cut1: returningOf(takes.fence),
			cut2: choppingOf(takes.chop),
			dash: dashOf(takes.leap),
			fall: fallOf(takes.drop),
			forward: forwardOf(takes.walk),
			guard,
			heavy: heavyOf(takes.chop),
			hurt: hurtOf(takes.stumble, guard),
			idle: idleOf(takes.wait),
			jump: jumpOf(takes.leap),
			kneel: kneelOf(takes.kneel),
			land: landOf(takes.hop),
			parry: parryOf(takes.fence),
			retreat: retreatOf(takes.drill),
			right: sidewaysOf(takes.sideStep),
			run: runOf(takes.run),
			sideDash,
			sideDashL: sideDash.mirrored(),
			start: startOf(takes.setOff),
			stop: stopOf(takes.brake),
			turn: turnOf(takes.turn),
			walk: walkOf(takes.walk)
		}
		const counts = Array.map(Clip.literals, name => moves[name].count)
		const rows = Array.flatMap(Clip.literals, name => {
			const keys: Keys = moves[name]
			return Array.fromIterable(keys.packed())
		})
		// How many rows each move has, then their rows.
		writeFileSync('src/hero/motion.bin', Int16Array.from([...counts, ...rows]))
	}),
	Effect.tapCause(Effect.logError),
	Effect.provide(FetchHttpClient.layer),
	// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- A script by hand that ends by itself; the app has no Node runtime of Effect.
	Effect.runFork
)
