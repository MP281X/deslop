import {MutableHashSet, Option, String} from 'effect'

import type {Phrase} from './cue.ts'

export type Scene = {readonly boss: boolean; readonly crest: boolean; readonly fight: boolean; readonly site: string}

// Only local changes of state count. Neither the number of fighters nor
// replayed wire events can advance the phrase or restart a bar.
export class Score {
	private battle = false
	private high = false
	private next = 0
	private pending = Option.none<Phrase>()
	private release = Infinity
	private readonly seen = MutableHashSet.empty<string>()

	// A place he has never been to, or a height he has just reached.
	private finds(scene: Scene) {
		const climbed = scene.crest && !this.high
		this.high = scene.crest
		if (String.isNonEmpty(scene.site) && !MutableHashSet.has(this.seen, scene.site)) {
			MutableHashSet.add(this.seen, scene.site)
			return Option.some<Phrase>('discovery')
		}
		return climbed ? Option.some<Phrase>('vista') : Option.none()
	}

	step(now: number, scene: Scene) {
		const found = this.finds(scene)
		if (scene.fight || scene.boss) {
			this.battle = true
			this.pending = Option.none()
			return
		}
		if (this.battle) {
			this.battle = false
			this.release = now + 24
		}
		if (now >= this.release) {
			this.pending = Option.some('release')
			this.release = Infinity
		} else if (this.release === Infinity && now >= this.next) {
			this.pending = Option.orElse(found, () => this.pending)
		}
	}
	due(now: number) {
		return now >= this.next ? this.pending : Option.none<Phrase>()
	}
	played(now: number) {
		this.next = now + 25
		this.pending = Option.none()
	}
}
