import {Array, Option, Predicate, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {ESTree} from 'vite-plus/lint/plugins'

import {appSource} from '#lib/app-file.ts'
import {memberName, modifierCase, propertyKey} from '#lib/ast.ts'

const SCHEMES = ['dark', 'light']

// The shared native views an app's screen is built from; the tile alone sets its letter or symbol to the fixed square it draws.
const SHARED_NATIVE = /\/packages\/components\/src\/native\/(?!tile\.ts$)[^/]+\.ts$/u

// The scheme a palette read names outright, such as `iphonePalettes.light` or `iphonePalettes['dark']`.
function fixedScheme(node: ESTree.MemberExpression) {
	if (node.object.type !== 'Identifier' || node.object.name !== 'iphonePalettes') return Option.none<string>()
	if (!node.computed) return Option.filter(memberName(node), name => Array.contains(SCHEMES, name))
	return node.property.type === 'Literal' && Predicate.isString(node.property.value)
		? Option.liftPredicate(node.property.value, name => Array.contains(SCHEMES, name))
		: Option.none()
}

// An iPhone screen, and every shared native view it is built from, draws with the system's text styles and the appearance's own colours: a point size ignores Dynamic Type, and a palette read for one scheme ignores the other.
export const nativeFirst = defineRule({
	create: context => {
		const file = appSource(context.filename)
		const screen =
			Predicate.isNotUndefined(file) && (String.endsWith(file, '/iphone.ts') || String.startsWith(file, 'src/iphone/'))
		// A shared view builds the system's appearance-aware colours from both schemes, so only its type is checked.
		const shared = Option.isSome(pipe(context.filename, String.replaceAll('\\', '/'), String.match(SHARED_NATIVE)))
		if (!screen && !shared) return {}
		return {
			MemberExpression: node => {
				if (!screen) return
				Option.map(fixedScheme(node), scheme => {
					context.report({
						message: `iphonePalettes.${scheme} keeps one appearance. Index iphonePalettes by the theme's scheme.`,
						node
					})
				})
			},
			ObjectExpression: node => {
				if (!modifierCase(node.parent, 'font')) return
				for (const prop of node.properties) {
					if (prop.type === 'Property' && Option.contains(propertyKey(prop), 'size')) {
						context.report({
							message: 'A point size does not follow Dynamic Type. Give the font a textStyle instead.',
							node: prop
						})
					}
				}
			}
		}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'apps/stash/src/home/iphone.ts': `declare const Modifier: {cases: {font: {make: (value: object) => object}}}
declare const iphonePalettes: Record<string, {ink: string}>
export function title(theme: {readonly scheme: string}) {
	return [Modifier.cases.font.make({textStyle: 'headline'}), iphonePalettes[theme.scheme]?.ink]
}`
					},
					{
						'packages/components/src/native/mark.ts': `declare const Modifier: {cases: {font: {make: (value: object) => object}}}
export const glyph = Modifier.cases.font.make({size: 17})`
					}
				],
				rejected: [
					{
						'apps/stash/src/home/iphone.ts': `declare const Modifier: {cases: {font: {make: (value: object) => object}}}
export const title = Modifier.cases.font.make({size: 17, weight: 'semibold'})`
					},
					{
						'packages/components/src/native/navigation.ts': `declare const Modifier: {cases: {font: {make: (value: object) => object}}}
export const avatar = Modifier.cases.font.make({size: 26})`
					},
					{
						'apps/gateway/src/people/iphone.ts': `declare const iphonePalettes: Record<string, {new: string}>
export const approve = iphonePalettes.light?.new`
					},
					{
						'apps/opm/src/reader/iphone.ts': `declare const iphonePalettes: Record<string, {ink: string}>
export const page = iphonePalettes['dark']?.ink`
					}
				]
			}
		},
		type: 'problem'
	}
})
