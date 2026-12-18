// Test runner for trusted fixtures only. Node workers have filesystem access.
import { parentPort } from 'node:worker_threads'
import { start } from './worker.js'

parentPort.once('message', ({ port }) => start(port))
