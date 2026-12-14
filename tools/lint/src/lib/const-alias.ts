import {Array, Option, Predicate} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {bindingName, matches, memberName, readsOf, singleUseThunk, variableOf} from '#lib/ast.ts'
import {constantFunction, exactForwardingFunction, isExport, singleUseFunction} from '#lib/forwarding.ts'
import {importedMember} from '#lib/imports.ts'
import {singleUseModulePrimitive} from '#lib/module-literal.ts'

export function redundantConstAlias(input: {context: Context; node: ESTree.VariableDeclarator}) {
	if (
		input.node.parent.type !== 'VariableDeclaration' ||
		input.node.parent.kind !== 'const' ||
		input.node.id.type !== 'Identifier' ||
		Predicate.isNotNull(input.node.id.typeAnnotation) ||
		input.node.init?.type !== 'Identifier' ||
		!Option.exists(variableOf(input.context, input.node.init), variable => {
			if (Array.some(variable.references, reference => reference.isWrite() && !reference.init)) return false
			return Array.some(variable.defs, definition => {
				if (definition.type === 'ImportBinding' || definition.type === 'Parameter') return true
				return (
					definition.node.type === 'VariableDeclarator' &&
					definition.node.parent.type === 'VariableDeclaration' &&
					definition.node.parent.kind === 'const'
				)
			})
		})
	) {
		return false
	}
	return Option.exists(
		readsOf({context: input.context, name: input.node.id.name, node: input.node}),
		reads => reads.length === 1
	)
}

export function exportedAlias(input: {context: Context; node: ESTree.VariableDeclarator}) {
	return (
		input.node.parent.type === 'VariableDeclaration' &&
		input.node.parent.kind === 'const' &&
		input.node.parent.parent.type === 'ExportNamedDeclaration' &&
		input.node.id.type === 'Identifier' &&
		input.node.init?.type === 'Identifier' &&
		Option.exists(variableOf(input.context, input.node.init), variable =>
			Array.some(
				variable.defs,
				definition =>
					definition.type === 'ImportBinding' ||
					definition.type === 'FunctionName' ||
					definition.type === 'ClassName' ||
					(definition.node.type === 'VariableDeclarator' &&
						definition.node.parent.type === 'VariableDeclaration' &&
						definition.node.parent.kind === 'const')
			)
		)
	)
}

function privateConstReads(input: {context: Context; node: ESTree.VariableDeclarator}) {
	if (
		input.node.parent.type !== 'VariableDeclaration' ||
		input.node.parent.kind !== 'const' ||
		isExport(input.node.parent.parent) ||
		input.node.id.type !== 'Identifier' ||
		Predicate.isNotNull(input.node.id.typeAnnotation)
	) {
		return Option.none()
	}
	return readsOf({context: input.context, name: input.node.id.name, node: input.node})
}

export function singleUseLiteral(input: {context: Context; node: ESTree.VariableDeclarator}) {
	if (input.node.parent.parent?.type === 'Program') return singleUseModulePrimitive(input.context, input.node)
	if (!(
		(input.node.init?.type === 'Literal' && !Predicate.hasProperty(input.node.init, 'regex')) ||
		(input.node.init?.type === 'TemplateLiteral' && Array.isArrayEmpty(input.node.init.expressions))
	)) {
		return false
	}
	return Option.exists(
		privateConstReads(input),
		reads => reads.length === 1 && reads[0]?.identifier.parent.type !== 'ExportSpecifier'
	)
}

export function singleUseLayerPart(input: {context: Context; node: ESTree.VariableDeclarator}) {
	const init = input.node.init
	if (
		Predicate.isNull(init) ||
		// Only a `.layer` read or an `Effect.gen` call can be a layer part; checking that first skips scope analysis.
		!(
			(init.type === 'MemberExpression' && Option.contains(memberName(init), 'layer')) ||
			(init.type === 'CallExpression' &&
				importedMember({context: input.context, importedName: 'Effect', node: init.callee, propertyName: 'gen'}))
		)
	) {
		return false
	}
	return Option.exists(privateConstReads(input), reads => {
		const consumer = reads[0]?.identifier.parent
		if (reads.length !== 1 || consumer?.type !== 'CallExpression') return false
		if (init.type === 'MemberExpression') {
			return (
				importedMember({context: input.context, importedName: 'Layer', node: consumer.callee}) ||
				importedMember({context: input.context, importedName: 'Effect', node: consumer.callee, propertyName: 'provide'})
			)
		}
		return (
			consumer.arguments[1] === reads[0]?.identifier &&
			importedMember({context: input.context, importedName: 'Layer', node: consumer.callee, propertyName: 'effect'})
		)
	})
}

// Named views own their landmarks and interactions even when only one screen uses them.
export function isView(node: ESTree.Function | ESTree.ArrowFunctionExpression) {
	const builder = node.params[0]
	return builder?.type === 'Identifier' && builder.name === 'h' && Option.exists(bindingName(node), matches(/^[A-Z]/u))
}

// `catch: cause => cause` is preserve-error-cause's and any-unknown-in-error-context's finding, not an indirection.
function isCatchHandler(node: ESTree.Function | ESTree.ArrowFunctionExpression) {
	return (
		node.parent.type === 'Property' &&
		!node.parent.computed &&
		node.parent.key.type === 'Identifier' &&
		node.parent.key.name === 'catch'
	)
}

export function reportsIndirection(input: {context: Context; node: ESTree.Function | ESTree.ArrowFunctionExpression}) {
	return (
		constantFunction(input) ||
		((input.node.type === 'FunctionDeclaration' ||
			input.node.parent.type === 'VariableDeclarator' ||
			input.node.parent.type === 'Property' ||
			(input.node.type === 'FunctionExpression' &&
				input.node.parent.type === 'MethodDefinition' &&
				input.node.parent.override !== true)) &&
			!isView(input.node) &&
			!isCatchHandler(input.node) &&
			(exactForwardingFunction(input) || singleUseThunk(input) || singleUseFunction(input)))
	)
}
