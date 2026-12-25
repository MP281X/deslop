import {bow} from './bow.ts'
import {crown} from './crown.ts'
import {find} from './find.ts'
import {gust} from './gust.ts'
import {hands} from './hands.ts'
import {ring} from './ring.ts'
import type {RuleKind} from './rule.ts'
import {tall} from './tall.ts'
import {throwUp} from './throw.ts'
import {tower} from './tower.ts'

// Any number at once. The first that throws a rider up has them.
export const TOGETHER: readonly RuleKind[] = [tall, tower, throwUp, ring, hands, gust, bow, find, crown]
