// Converts live rules objects to and from wire schemas for joining, server sync, and restarts.
import {Array, Function, Number, Option, Struct} from 'effect'

import {
	BallMark,
	BossMark,
	ChainMark,
	FightState,
	FighterMark,
	FoeMark,
	HandMark,
	ItemMark,
	PLACES,
	RopeMark,
	StubMark,
	TileMark
} from './contract.ts'
import type {ChangedNews, Choice, Place, Run} from './contract.ts'

import {clamp} from '#rules/math.ts'
import type {Ball, Doorman, Fighter, Shade, Sim} from '#rules/sim.ts'

export function asPlace(id: number): Place {
	return PLACES[clamp(id, 0, Number.decrement(PLACES.length))] ?? 0
}

export function packFighter(p: Fighter): FighterMark {
	return FighterMark.make({
		airDodge: p.airDodge,
		bruise: p.bruise,
		dx: p.dx,
		dz: p.dz,
		falls: p.falls,
		hop: p.hop,
		inChain: p.inChain,
		inv: p.inv,
		k: p.k,
		mx: p.mx,
		mz: p.mz,
		n: p.n,
		pieces: p.pieces,
		place: asPlace(p.id),
		rope: Option.map(p.rope, r => RopeMark.make({boss: r.boss, miss: r.miss, x: r.x, y: r.y, z: r.z})),
		s: p.s,
		skills: [p.skills[0], p.skills[1]],
		sprint: p.sprint,
		t: p.t,
		vx: p.vx,
		vy: p.vy,
		vz: p.vz,
		weapon: p.weapon,
		x: p.x,
		y: p.y,
		yaw: p.yaw,
		z: p.z
	})
}

export function packHand(p: Fighter) {
	return HandMark.make({calm: p.calm, clear: p.clear, force: p.force, pace: p.pace, thumb: p.thumb, tired: p.tired})
}

// Applies a FighterMark onto a Fighter. When `soft` is set, blends smoothly instead of snapping.
export function applyFighter(
	p: Fighter,
	mark: FighterMark,
	options: {readonly isSelf?: boolean; readonly soft?: number} = {}
) {
	if (options.isSelf === true) {
		p.applySelfMark(mark)
		return
	}
	p.applyRemoteMark(mark, options.soft ?? 1)
}

export function packBoss(B: Doorman, lesson: number): BossMark {
	return BossMark.make({
		anger: B.anger,
		base: B.base,
		blowDur: Option.match(B.b, {onNone: Function.constant(0.1), onSome: Struct.get('dur')}),
		blowId: B.blowId,
		blowTell: Option.match(B.b, {onNone: Function.constant(0.9), onSome: Struct.get('tell')}),
		dmg: B.dmg,
		face: B.face,
		fl: B.fl,
		flPart: B.flPart,
		flinch: B.flinch,
		guard: B.guard,
		how: B.how,
		i: B.i,
		k: B.k,
		kx: B.kx,
		kz: B.kz,
		left: B.left,
		lesson,
		open: B.open,
		openT: B.openT,
		s: B.s,
		spare: B.spare,
		t: B.t,
		tgt: Option.map(B.tgt, t => asPlace(t.id)),
		trickKind: Option.map(B.trick, Struct.get('kind')),
		trickSide: Option.match(B.trick, {onNone: Function.constant(0), onSome: Struct.get('side')}),
		vx: B.vx,
		vy: B.vy,
		vz: B.vz,
		x: B.x,
		y: B.y,
		yaw: B.yaw,
		z: B.z
	})
}

export function packTiles(sim: Sim): readonly TileMark[] {
	return Array.map(sim.ground.snapshot(), t => TileMark.make(t))
}

export function packStubs(sim: Sim): readonly StubMark[] {
	return Array.map(sim.stubs, s => StubMark.make({i: s.i, tall: s.tall}))
}

export function packItems(sim: Sim): readonly ItemMark[] {
	return Array.map(sim.items, i => ItemMark.make({id: i.id, k: i.k, skill: i.skill, x: i.x, z: i.z}))
}

export function packChain(sim: Sim): ChainMark {
	return ChainMark.make({
		cuts: sim.chain.cuts,
		has: Array.take(Array.fromIterable(sim.chain.has), 64),
		hold: sim.chain.hold,
		n: sim.chain.n,
		t: sim.chain.t,
		who: Option.map(sim.chain.who, p => asPlace(p.id))
	})
}

export function packBall(ball: Option.Option<Ball>): Option.Option<BallMark> {
	return Option.map(ball, b =>
		BallMark.make({
			a: [b.a[0], b.a[1], b.a[2]],
			at: [b.at[0], b.at[1], b.at[2]],
			dur: b.dur,
			from: asPlace(b.from.id),
			n: b.n,
			t: b.t,
			to: Option.map(b.to, p => asPlace(p.id))
		})
	)
}

export function packFoes(foes: readonly Shade[]): readonly FoeMark[] {
	return Array.map(foes, f =>
		FoeMark.make({
			backWait: f.backWait,
			id: f.id,
			pieces: f.pieces,
			s: f.s,
			t: f.t,
			vx: f.vx,
			vy: f.vy,
			vz: f.vz,
			wind: f.wind,
			x: f.x,
			y: f.y,
			yaw: f.yaw,
			z: f.z
		})
	)
}

export function packFight(
	sim: Sim,
	meta: {
		readonly choice: Choice
		readonly coming: readonly ChangedNews[]
		readonly heard: number
		readonly run: typeof Run.Type
		readonly seed: number
	}
): FightState {
	return FightState.make({
		ball: packBall(sim.ball),
		boss: packBoss(sim.boss, sim.lesson),
		chain: packChain(sim),
		choice: meta.choice,
		coming: Array.takeRight(meta.coming, 64),
		foes: packFoes(sim.foes),
		heard: meta.heard,
		items: packItems(sim),
		lost: sim.lost,
		run: meta.run,
		seconds: sim.time,
		seed: meta.seed,
		stubs: packStubs(sim),
		tiles: packTiles(sim),
		won: sim.won
	})
}

export function applyFight(sim: Sim, fight: FightState) {
	sim.applyFightState(fight)
	sim.applyStubs(fight.stubs)
	sim.applyItems(fight.items)
	sim.boss.applySyncMark(fight.boss, 0, {soft: false})
	sim.applyChain(fight.chain)
	sim.applyBall(fight.ball)
	sim.applyFoes(fight.foes)
}
