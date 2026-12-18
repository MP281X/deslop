import {absenceIsOption} from '#lint/absence-is-option.ts'
import {actionSymbol} from '#lint/action-symbol.ts'
import {appLayout} from '#lint/app-layout.ts'
import {appStyles} from '#lint/app-styles.ts'
import {choicesAreSchemas} from '#lint/choices-are-schemas.ts'
import {componentsFirst} from '#lint/components-first.ts'
import {confirmQuestion} from '#lint/confirm-question.ts'
import {designScale} from '#lint/design-scale.ts'
import {effectCallForm} from '#lint/effect-call-form.ts'
import {effectOperators} from '#lint/effect-operators.ts'
import {featureRpc} from '#lint/feature-rpc.ts'
import {fixedOrFlexibleFrame} from '#lint/fixed-or-flexible-frame.ts'
import {glossary} from '#lint/glossary.ts'
import {isolateItemFailure} from '#lint/isolate-item-failure.ts'
import {libraryOperation} from '#lint/library-operation.ts'
import {mcpViewPrimitives} from '#lint/mcp-view-primitives.ts'
import {mcpViewRegion} from '#lint/mcp-view-region.ts'
import {nameByKind} from '#lint/name-by-kind.ts'
import {nativeFirst} from '#lint/native-first.ts'
import {noAccumulatingCopy} from '#lint/no-accumulating-copy.ts'
import {noBarrelModule} from '#lint/no-barrel-module.ts'
import {noBlue} from '#lint/no-blue.ts'
import {noBooleanParameter} from '#lint/no-boolean-parameter.ts'
import {noCollectingLoop} from '#lint/no-collecting-loop.ts'
import {noDestructuredParameter} from '#lint/no-destructured-parameter.ts'
import {noDisableComment} from '#lint/no-disable-comment.ts'
import {noFloatingDerivedType} from '#lint/no-floating-derived-type.ts'
import {noImportSideEffects} from '#lint/no-import-side-effects.ts'
import {noNativeMethodCall} from '#lint/no-native-method-call.ts'
import {noPassThroughName} from '#lint/no-pass-through-name.ts'
import {noPickedFailure} from '#lint/no-picked-failure.ts'
import {noPropertyAlias} from '#lint/no-property-alias.ts'
import {noRedundantAnnotation} from '#lint/no-redundant-annotation.ts'
import {noReinventedSchema} from '#lint/no-reinvented-schema.ts'
import {noRenamedImport} from '#lint/no-renamed-import.ts'
import {noRepeatedGuard} from '#lint/no-repeated-guard.ts'
import {noRepeatedSearch} from '#lint/no-repeated-search.ts'
import {noRestrictedSyntax} from '#lint/no-restricted-syntax.ts'
import {noStoredSchemaOperation} from '#lint/no-stored-schema-operation.ts'
import {noUnknownParameter} from '#lint/no-unknown-parameter.ts'
import {noUnvalidatedJsonDecode} from '#lint/no-unvalidated-json-decode.ts'
import {noWallClock} from '#lint/no-wall-clock.ts'
import {oneFailureSurface} from '#lint/one-failure-surface.ts'
import {oneRange} from '#lint/one-range.ts'
import {optionEarlyReturn} from '#lint/option-early-return.ts'
import {recoverNamedFailures} from '#lint/recover-named-failures.ts'
import {retryPolicy} from '#lint/retry-policy.ts'
import {schemaClass} from '#lint/schema-class.ts'
import {schemaTypePair} from '#lint/schema-type-pair.ts'
import {serviceMethodSpan} from '#lint/service-method-span.ts'
import {sortKeys} from '#lint/sort-keys.ts'
import {stateSymbol} from '#lint/state-symbol.ts'
import {stateWords} from '#lint/state-words.ts'
import {tagChoice} from '#lint/tag-choice.ts'
import {testAssertions} from '#lint/test-assertions.ts'
import {testBoundaries} from '#lint/test-boundaries.ts'
import {testRegistration} from '#lint/test-registration.ts'
import {testSynchronization} from '#lint/test-synchronization.ts'
import {timeAsDateTime} from '#lint/time-as-datetime.ts'
import {topicFileName} from '#lint/topic-file-name.ts'
import {typedId} from '#lint/typed-id.ts'
import {typedCommandFailure, typedRpcReadFailure} from '#lint/typed-ui-failure.ts'
import {valueChoice} from '#lint/value-choice.ts'

// Checks of Deslop's own choices, which only Deslop's conventions can serve.

export const RULES = {
	'absence-is-option': absenceIsOption,
	'action-symbol': actionSymbol,
	'app-layout': appLayout,
	'app-styles': appStyles,
	'choices-are-schemas': choicesAreSchemas,
	'components-first': componentsFirst,
	'confirm-question': confirmQuestion,
	'design-scale': designScale,
	'effect-call-form': effectCallForm,
	'effect-operators': effectOperators,
	'feature-rpc': featureRpc,
	'fixed-or-flexible-frame': fixedOrFlexibleFrame,
	glossary,
	'isolate-item-failure': isolateItemFailure,
	'library-operation': libraryOperation,
	'mcp-view-primitives': mcpViewPrimitives,
	'mcp-view-region': mcpViewRegion,
	'name-by-kind': nameByKind,
	'native-first': nativeFirst,
	'no-accumulating-copy': noAccumulatingCopy,
	'no-barrel-module': noBarrelModule,
	'no-blue': noBlue,
	'no-boolean-parameter': noBooleanParameter,
	'no-collecting-loop': noCollectingLoop,
	'no-destructured-parameter': noDestructuredParameter,
	'no-disable-comment': noDisableComment,
	'no-floating-derived-type': noFloatingDerivedType,
	'no-import-side-effects': noImportSideEffects,
	'no-native-method-call': noNativeMethodCall,
	'no-pass-through-name': noPassThroughName,
	'no-picked-failure': noPickedFailure,
	'no-property-alias': noPropertyAlias,
	'no-redundant-annotation': noRedundantAnnotation,
	'no-reinvented-schema': noReinventedSchema,
	'no-renamed-import': noRenamedImport,
	'no-repeated-guard': noRepeatedGuard,
	'no-repeated-search': noRepeatedSearch,
	'no-restricted-syntax': noRestrictedSyntax,
	'no-stored-schema-operation': noStoredSchemaOperation,
	'no-unknown-parameter': noUnknownParameter,
	'no-unvalidated-json-decode': noUnvalidatedJsonDecode,
	'no-wall-clock': noWallClock,
	'one-failure-surface': oneFailureSurface,
	'one-range': oneRange,
	'option-early-return': optionEarlyReturn,
	'recover-named-failures': recoverNamedFailures,
	'retry-policy': retryPolicy,
	'schema-class': schemaClass,
	'schema-type-pair': schemaTypePair,
	'service-method-span': serviceMethodSpan,
	'sort-keys': sortKeys,
	'state-symbol': stateSymbol,
	'state-words': stateWords,
	'tag-choice': tagChoice,
	'test-assertions': testAssertions,
	'test-boundaries': testBoundaries,
	'test-registration': testRegistration,
	'test-synchronization': testSynchronization,
	'time-as-datetime': timeAsDateTime,
	'topic-file-name': topicFileName,
	'typed-command-failure': typedCommandFailure,
	'typed-id': typedId,
	'typed-rpc-read-failure': typedRpcReadFailure,
	'value-choice': valueChoice
}
