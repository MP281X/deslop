import {Array, Option, Predicate, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'

import {propertyKey} from '#lib/ast.ts'
import {offScale} from '#lib/design-scale.ts'

// A web style's size, weight, radius and spacing come from the design scale; an off-scale value names the scale.
export const designScale = defineRule({
	create: context => {
		if (
			!Array.some(
				context.sourceCode.ast.body,
				node =>
					node.type === 'ImportDeclaration' &&
					(node.source.value === 'effect/ui/html' ||
						Option.isSome(String.match(node.source.value, /^@deslop\/components\/web(?:\/|$)/u)))
			) &&
			Option.isNone(String.match(context.filename, /\/packages\/components\/src\/web\//u))
		) {
			return {}
		}
		return {
			ObjectExpression: node => {
				for (const prop of node.properties) {
					if (prop.type === 'Property' && prop.value.type === 'Literal') {
						const literal = prop.value
						pipe(
							propertyKey(prop),
							Option.flatMap(key =>
								offScale(key, Predicate.isString(literal.value) ? literal.value : `${literal.value}`)
							),
							Option.map(message => context.report({message, node: literal}))
						)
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
						'apps/scope/src/list/web.ts': `import type {WebHost} from '@deslop/components/web/page'
export function label(h: WebHost) { return h.span.style({font: '500 12px/16px var(--font-sans)', gap: '8px', padding: '0 24px'}) }
export function inset(h: WebHost) { return h.span.style({borderRadius: '6px', paddingBlockStart: 'calc((48px - 28px) / 2)'}) }`,
						'page.d.ts': `declare module '@deslop/components/web/page' {
	type Element = {readonly style: (value: object) => object}
	export type WebHost = {readonly div: Element; readonly h1: Element; readonly span: Element}
}`
					},
					{'apps/stash/src/home/iphone.ts': "export const frame = {fontSize: '17px', padding: '15px'}"}
				],
				rejected: [
					{
						'apps/scope/src/list/web.ts': `import type {WebHost} from '@deslop/components/web/page'
export function label(h: WebHost) { return h.span.style({fontSize: '15px'}) }`,
						'page.d.ts': `declare module '@deslop/components/web/page' {
	type Element = {readonly style: (value: object) => object}
	export type WebHost = {readonly div: Element; readonly h1: Element; readonly span: Element}
}`
					},
					{
						'apps/scope/src/list/web.ts': `import type {WebHost} from '@deslop/components/web/page'
export function label(h: WebHost) { return h.span.style({fontWeight: '560'}) }`,
						'page.d.ts': `declare module '@deslop/components/web/page' {
	type Element = {readonly style: (value: object) => object}
	export type WebHost = {readonly div: Element; readonly h1: Element; readonly span: Element}
}`
					},
					{
						'apps/scope/src/list/web.ts': `import type {WebHost} from '@deslop/components/web/page'
export function label(h: WebHost) { return h.span.style({padding: '10px 14px'}) }`,
						'page.d.ts': `declare module '@deslop/components/web/page' {
	type Element = {readonly style: (value: object) => object}
	export type WebHost = {readonly div: Element; readonly h1: Element; readonly span: Element}
}`
					},
					{
						'apps/scope/src/list/web.ts': `import type {WebHost} from '@deslop/components/web/page'
export function card(h: WebHost) { return h.div.style({borderRadius: '8px'}) }`,
						'page.d.ts': `declare module '@deslop/components/web/page' {
	type Element = {readonly style: (value: object) => object}
	export type WebHost = {readonly div: Element; readonly h1: Element; readonly span: Element}
}`
					},
					{
						'apps/scope/src/list/web.ts': `import type {WebHost} from '@deslop/components/web/page'
export function title(h: WebHost) { return h.h1.style({font: '650 24px/1.2 var(--font-sans)'}) }`,
						'page.d.ts': `declare module '@deslop/components/web/page' {
	type Element = {readonly style: (value: object) => object}
	export type WebHost = {readonly div: Element; readonly h1: Element; readonly span: Element}
}`
					}
				]
			}
		},
		type: 'problem'
	}
})
