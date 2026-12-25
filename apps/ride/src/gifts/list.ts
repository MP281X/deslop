import {bowler} from './bowler.ts'
import {gardener} from './gardener.ts'
import type {Gift} from './gift.ts'
import {glide} from './glide.ts'
import {hit} from './hit.ts'
import {pull} from './pull.ts'
import {toss} from './throw.ts'
import {torch} from './torch.ts'

// One for each rider, the first four as the game begins.
export const GIFTS: readonly Gift[] = [glide, hit, toss, pull, gardener, bowler, torch]
