import {defineRule} from 'vite-plus/lint/plugins'
import type {ESTree} from 'vite-plus/lint/plugins'

import {isSchemaOperationCall} from '#lib/schema.ts'

// An options object passed straight to a call, such as a router's `{validateSearch: Schema.decodeUnknownEffect(Search)}`, hands the operation to its consumer; a call to any `Object` helper, such as `Object.freeze` or `Object.assign`, is not a consumer, since it only keeps the object.
function passedToCall(options: ESTree.Node) {
	return (
		(options.parent?.type === 'CallExpression' || options.parent?.type === 'NewExpression') &&
		options.parent.callee !== options &&
		!(
			options.parent.callee.type === 'MemberExpression' &&
			options.parent.callee.object.type === 'Identifier' &&
			options.parent.callee.object.name === 'Object'
		)
	)
}

function storedSchemaOperation(node: ESTree.CallExpression) {
	return (
		(node.parent.type === 'VariableDeclarator' && node.parent.init === node) ||
		(node.parent.type === 'Property' && node.parent.value === node && !passedToCall(node.parent.parent)) ||
		(node.parent.type === 'PropertyDefinition' && node.parent.value === node) ||
		node.parent.type === 'ArrayExpression' ||
		(node.parent.type === 'AssignmentExpression' && node.parent.right === node)
	)
}

export const noStoredSchemaOperation = defineRule({
	create: context => ({
		CallExpression: node => {
			if (isSchemaOperationCall({context, node}) && storedSchemaOperation(node)) {
				context.report({
					message: 'Inline this Schema operation at its consumption site; never store compiled operations.',
					node
				})
			}
		}
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {Schema} from 'effect'
export function readTitle(input: unknown) { return Schema.decodeUnknownEffect(Schema.String)(input) }`
					}
				],
				rejected: [
					{
						'sample.ts': `import {Schema} from 'effect'
const decodeTitle = Schema.decodeUnknownEffect(Schema.String)
export function readTitle(input: unknown) { return decodeTitle(input) }`
					}
				]
			}
		},
		type: 'problem'
	}
})
