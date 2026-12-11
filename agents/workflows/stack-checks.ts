// One read-only CI report for the supplied heads, bottom first. Never decide merge readiness.
const layer = Schema.Struct({
	number: Schema.Int.check(Schema.isGreaterThan(0)),
	head: Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}$/))
})

T3.workflow(
	'stack-checks',
	{version: 1, payload: Schema.NonEmptyArray(layer)},
	Effect.fn(function* (layers) {
		const top = layers.at(-1)
		yield* T3.title(`CI through #${top.number}`)
		const refs = layers.map(({number}) => ({
			project: '/home/mp281x/deslop',
			url: `https://github.com/MP281X/deslop/pull/${number}`
		}))
		if (new Set(layers.map(l => l.number)).size !== layers.length) return yield* T3.stop('Duplicate PR')
		for (const [i, ref] of refs.entries()) {
			const name = `#${layers[i].number}`
			const result = yield* T3.pullRequests.wait(name, ref, {until: 'checks', timeout: '2 hours'})
			if (Option.isNone(result)) return yield* T3.stop(`${name} timed out`)
			const {state, checks} = result.value
			if (state !== 'open' || checks !== 'passing') return yield* T3.stop(`${name}: ${state}, checks ${checks}`)
		}

		// An earlier layer can move while we wait for a later one. Read them all again in one step.
		const blockers = yield* T3.step(
			'confirm heads',
			{returns: Schema.Array(Schema.String)},
			Effect.gen(function* () {
				let base = 'main'
				const problems = []
				for (const [i, ref] of refs.entries()) {
					const {number, head} = layers[i]
					const pr = yield* T3.pullRequests.read(ref)
					if (pr.state !== 'open' || pr.headSha !== head || pr.baseBranch !== base) {
						problems.push(`#${number}: closed, moved or restacked`)
					}
					base = pr.headBranch
					for (const check of pr.checks) {
						if (
							check.placeholder ||
							(check.status !== 'success' && (check.required || !['skipped', 'neutral'].includes(check.status)))
						) {
							problems.push(`#${number}: ${check.name} ${check.placeholder ? 'incomplete' : check.status}`)
						}
					}
					const required = number === top.number ? ['Verify', 'Fingerprint'] : ['Verify']
					for (const name of required) {
						if (!pr.checks.some(c => c.name === name && c.status === 'success'))
							problems.push(`#${number}: need ${name}`)
					}
				}
				return problems
			})
		)
		if (blockers.length) return yield* T3.stop(blockers.join('; '))
		return {checked: layers, remaining: 'Confirm Simulator builds or cache hits, latest main, review and walk.'}
	})
)
