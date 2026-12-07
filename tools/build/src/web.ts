#!/usr/bin/env node

import {NodeRuntime, NodeServices} from '@effect/platform-node'

import {Effect} from 'effect'

import {configureWeb} from './web-files.ts'

NodeRuntime.runMain(Effect.provide(configureWeb, NodeServices.layer))
