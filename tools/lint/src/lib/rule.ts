import {Array, Predicate, Record, Struct, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree, Visitor} from 'vite-plus/lint/plugins'

// What a rule reports: every node the selector matches, in the files it covers, when `when` holds.
export type FindingOptions = {
	readonly files?: RegExp
	readonly message: string | ((node: ESTree.Node, context: Context) => string)
	readonly selector: string
	readonly when?: (node: ESTree.Node, context: Context) => boolean
}

// An app's own source, its tests left out.
export const APP = /\/(?:apps\/[^/]+|tools\/create\/app\/template)\/src\/(?!.*\.test\.ts$)/u

// @__NO_SIDE_EFFECTS__
export function visitRule(create: (context: Context) => Visitor) {
	return defineRule({create, meta: {type: 'problem'}})
}

// The one visitor of many findings: findings that share a selector each report, rather than the last one replacing the others.
export function visitorOf(context: Context, findings: readonly FindingOptions[]) {
	return pipe(
		findings,
		Array.groupBy(Struct.get('selector')),
		Record.map(
			shared => (node: ESTree.Node) =>
				Array.forEach(shared, finding => {
					if (finding.when?.(node, context) === false) return
					context.report({
						message: Predicate.isString(finding.message) ? finding.message : finding.message(node, context),
						node
					})
				})
		)
	)
}

// @__NO_SIDE_EFFECTS__
export function rule(findings: readonly FindingOptions[]) {
	return visitRule(context =>
		visitorOf(
			context,
			Array.filter(findings, finding => Predicate.isUndefined(finding.files) || finding.files.test(context.filename))
		)
	)
}
