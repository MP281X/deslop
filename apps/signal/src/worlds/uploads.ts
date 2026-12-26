// The one way pictures reach the graphics chip while a game runs. A 6 MB painting or an entire chain of its smaller sizes
// never turns into one job for the driver: everything goes in rows, and each frame takes only so many.
import {Array, Effect, Option, pipe} from 'effect'

// Bytes one frame sends, unless a single job is larger.
const MOST = 2_097_152
// Milliseconds of a frame that sending may take.
const BUDGET = 1.1

export type Job = {readonly run: () => void; readonly size: number}

export class Uploads {
	private isPumping = false
	private jobs: readonly Job[] = []
	private next = 0
	private sent = 0

	// Resolves once the last of these jobs has reached the driver.
	send(jobs: readonly Job[]) {
		return Effect.callback<void>(resume => {
			this.jobs = [...this.jobs, ...jobs, {run: () => resume(Effect.void), size: 0}]
			if (this.isPumping) return
			this.isPumping = true
			requestAnimationFrame(this.pump)
		})
	}

	stop() {
		this.jobs = []
		this.next = 0
	}

	private readonly pump = () => {
		const until = performance.now() + BUDGET
		this.sent = 0
		while (this.hasRoom(until)) this.runNext()
		this.isPumping = this.next < this.jobs.length
		if (this.isPumping) requestAnimationFrame(this.pump)
		else this.stop()
	}

	private hasRoom(until: number) {
		return pipe(
			this.jobs,
			Array.get(this.next),
			Option.exists(job => this.sent === 0 || (this.sent + job.size <= MOST && performance.now() <= until))
		)
	}

	private runNext() {
		for (const job of Array.fromOption(Array.get(this.jobs, this.next))) {
			job.run()
			this.sent += job.size
		}
		this.next += 1
	}
}
