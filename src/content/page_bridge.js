/**
 * Bundled into dist/inject.js and executed in the page MAIN world.
 * The whole bundle stays in one closure, so Fiber/CSS helpers remain
 * visible to runChaosSession and replayStepsSession.
 */
import { replayStepsSession, runChaosSession } from './chaos_engine.js';

globalThis.__GHOST_QA__ = {
  runChaosSession,
  replayStepsSession
};
