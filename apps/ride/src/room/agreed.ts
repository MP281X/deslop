// What this phone plays with: the game's choice as the server last said it, and on top what was touched here since. So a slider never jumps back under the thumb.
import {Array, Number, Predicate} from 'effect'

import {TODAY, changed} from './contract.ts'
import type {Change, Choice, News} from './contract.ts'

type Touched = {readonly change: Change; readonly count: number}

export class Agreed {
	// Whether the server listens.
	public isShared = false
	private count = 0
	private said: Choice = TODAY
	private waiting: readonly Touched[] = []

	public choice() {
		return Array.reduce(this.waiting, this.said, (choice, touched) => changed(choice, touched.change))
	}

	// Says which of this phone's changes it is.
	public touch(change: Change) {
		this.count = Number.increment(this.count)
		if (this.isShared) this.waiting = [...this.waiting, {change, count: this.count}]
		else this.said = changed(this.said, change)
		return this.count
	}

	public hear(news: News) {
		if (Predicate.isTagged(news, 'Welcome')) {
			this.isShared = true
			this.said = news.choice
			this.waiting = []
		} else if (Predicate.isTagged(news, 'Chosen')) {
			this.said = news.choice
			this.waiting = Array.filter(this.waiting, touched => touched.count > news.count)
		}
	}

	// On its own again, with what it had.
	public part() {
		this.said = this.choice()
		this.waiting = []
		this.isShared = false
	}
}
