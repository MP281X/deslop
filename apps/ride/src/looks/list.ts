import {deep} from './deep.ts'
import {eclipse} from './eclipse.ts'
import {fog} from './fog.ts'
import type {Look} from './look.ts'
import {painted} from './painted.ts'
import {paper} from './paper.ts'
import {plumage} from './plumage.ts'
import {quilt} from './quilt.ts'
import {trails} from './trails.ts'

// One at a time, the first is today's.
export const LOOKS: readonly [Look, ...Look[]] = [painted, eclipse, quilt, deep, plumage, trails, fog, paper]
