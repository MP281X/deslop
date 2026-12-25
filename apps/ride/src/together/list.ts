import type {RuleKind} from './rule.ts'
import {tall} from './tall.ts'
import {throwUp} from './throw.ts'

// Any number at once. The first that throws a rider up has them.
export const TOGETHER: readonly RuleKind[] = [tall, throwUp]
