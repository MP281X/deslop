import type {RuleKind} from './rule.ts'
import {throwUp} from './throw.ts'

// Any number at once.
export const TOGETHER: readonly RuleKind[] = [throwUp]
