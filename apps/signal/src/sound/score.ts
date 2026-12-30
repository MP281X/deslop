import {MutableHashSet, Option, String, Schema} from 'effect'

export type Phrase = typeof Phrase.Type
export const Phrase = Schema.Literals(['vista', 'discovery', 'release'])
export type Scene = {readonly boss: boolean; readonly crest: boolean; readonly fight: boolean; readonly site: string}

// Only local changes of state count. Neither the number of fighters nor
// replayed wire events can advance the phrase or restart a bar.
export class Score {
	private readonly seen = MutableHashSet.empty<string>()
	private high = false
	private battle = false
	private next = 0
	private release = Infinity
	private pending = Option.none<Phrase>()
	step(now: number, scene: Scene) {
		const discovery = String.isNonEmpty(scene.site) && !MutableHashSet.has(this.seen, scene.site)
		if (discovery) MutableHashSet.add(this.seen, scene.site)
		const crest = scene.crest && !this.high
		this.high = scene.crest
		if (scene.fight || scene.boss) {
			this.battle = true
			this.pending = Option.none()
			return
		}
		if (this.battle) {
			this.battle = false
			this.release = now + 24
		}
		if (now < this.release && this.release < Infinity) return
		if (now >= this.release) {
			this.pending = Option.some('release')
			this.release = Infinity
		} else if (now >= this.next && (discovery || crest)) {
			this.pending = Option.some(discovery ? 'discovery' : 'vista')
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
