import {SYNTAX} from '#restricted.ts'

import {noAccumulatingCopy, noCollectingLoop, noNativeMethodCall, noRepeatedSearch} from '#rules/collections.ts'
import {
	effectCallForm,
	inferredService,
	isolateItemFailure,
	optionEarlyReturn,
	recoverNamedFailures,
	retryPolicy,
	serviceMethodSpan
} from '#rules/effects.ts'
import {cleanupOnExit, workerErrors} from '#rules/failures.ts'
import {noBarrelModule, noDisableComment} from '#rules/layout.ts'
import {nameByKind, noPassThroughName, noPropertyAlias, noRedundantAnnotation, noRenamedImport} from '#rules/names.ts'
import {libraryOperation} from '#rules/operations.ts'
import {
	absenceIsOption,
	choicesAreSchemas,
	encodedDescription,
	noFloatingDerivedType,
	noReinventedSchema,
	noStoredSchemaOperation,
	noUnvalidatedJsonDecode,
	schemaClass,
	schemaTypePair,
	tagChoice,
	timeAsDateTime,
	typedCommandFailure,
	typedId,
	typedRpcReadFailure
} from '#rules/schemas.ts'
import {noWallClock, testAssertions, testBoundaries, testRegistration, testSynchronization} from '#rules/tests.ts'
import {noBooleanParameter, noDestructuredParameter, noUnknownParameter, sortKeys, valueChoice} from '#rules/values.ts'

// Every rule of the plugin, by the name a disable comment gives it.
export const RULES = {
	...SYNTAX,
	'absence-is-option': absenceIsOption,
	'choices-are-schemas': choicesAreSchemas,
	'cleanup-on-exit': cleanupOnExit,
	'effect-call-form': effectCallForm,
	'encoded-description': encodedDescription,
	'inferred-service': inferredService,
	'isolate-item-failure': isolateItemFailure,
	'library-operation': libraryOperation,
	'name-by-kind': nameByKind,
	'no-accumulating-copy': noAccumulatingCopy,
	'no-barrel-module': noBarrelModule,
	'no-boolean-parameter': noBooleanParameter,
	'no-collecting-loop': noCollectingLoop,
	'no-destructured-parameter': noDestructuredParameter,
	'no-disable-comment': noDisableComment,
	'no-floating-derived-type': noFloatingDerivedType,
	'no-native-method-call': noNativeMethodCall,
	'no-pass-through-name': noPassThroughName,
	'no-property-alias': noPropertyAlias,
	'no-redundant-annotation': noRedundantAnnotation,
	'no-reinvented-schema': noReinventedSchema,
	'no-renamed-import': noRenamedImport,
	'no-repeated-search': noRepeatedSearch,

	'no-stored-schema-operation': noStoredSchemaOperation,
	'no-unknown-parameter': noUnknownParameter,
	'no-unvalidated-json-decode': noUnvalidatedJsonDecode,
	'no-wall-clock': noWallClock,
	'option-early-return': optionEarlyReturn,
	'recover-named-failures': recoverNamedFailures,
	'retry-policy': retryPolicy,
	'schema-class': schemaClass,
	'schema-type-pair': schemaTypePair,
	'service-method-span': serviceMethodSpan,
	'sort-keys': sortKeys,
	'tag-choice': tagChoice,
	'test-assertions': testAssertions,
	'test-boundaries': testBoundaries,
	'test-registration': testRegistration,
	'test-synchronization': testSynchronization,
	'time-as-datetime': timeAsDateTime,
	'typed-command-failure': typedCommandFailure,
	'typed-id': typedId,
	'typed-rpc-read-failure': typedRpcReadFailure,
	'value-choice': valueChoice,
	'worker-errors': workerErrors
}
