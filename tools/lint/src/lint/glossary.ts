import {Option, Predicate, Record, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'

import {appSource} from '#lib/app-file.ts'
import {isTestFile} from '#lib/test-api.ts'

// The words a person reads for one concept, one word each on every surface: a label that is the whole of a retired word takes the word that replaced it.
const WORDS: Readonly<Record<string, string>> = {
	Alerts: 'Needs a look',
	'All good': 'Everything ok',
	'OPM Webcomic': 'Webcomic',
	'One Punch Man': 'Manga',
	Problems: 'Needs a look',
	'Saved post': 'Note',
	'Saved posts': 'Notes'
}

// A retired word for a state the shared STATUS words already name.
const STATES: Readonly<Record<string, string>> = {Asked: 'waiting', Requested: 'waiting'}

// One vocabulary per concept, in every app's labels, titles, push text and MCP descriptions alike.
export const glossary = defineRule({
	create: context => {
		if (Predicate.isUndefined(appSource(context.filename)) || isTestFile(context)) return {}
		return {
			Literal: node => {
				if (!Predicate.isString(node.value)) return
				// A module path or a property's own name is not a word anyone reads.
				if (node.parent.type === 'ImportDeclaration' || (node.parent.type === 'Property' && node.parent.key === node)) {
					return
				}
				const text = node.value
				const quote = String.startsWith(node.raw ?? '', '"') ? '"' : "'"
				pipe(
					WORDS,
					Record.get(text),
					Option.match({
						onNone: () =>
							pipe(
								STATES,
								Record.get(text),
								Option.map(state => {
									context.report({message: `Say the state with STATUS.${state}, not “${text}”.`, node})
								})
							),
						onSome: word => {
							context.report({
								fix: fixer => fixer.replaceText(node, `${quote}${word}${quote}`),
								message: `Say “${word}”, the one word for this on every surface, not “${text}”.`,
								node
							})
						}
					})
				)
			}
		}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{'apps/deploy/src/machine/web.ts': "export const verdict = 'Everything ok'"},
					{'apps/deploy/src/machine/web.ts': "export const words = {Problems: 'Needs a look'}"}
				],
				fixes: [{'apps/deploy/src/machine/web.ts': "export const verdict = 'All good'"}],
				rejected: [{'apps/gateway/src/people/web.ts': "export const column = {label: 'Asked'}"}]
			}
		},
		fixable: 'code',
		type: 'problem'
	}
})
