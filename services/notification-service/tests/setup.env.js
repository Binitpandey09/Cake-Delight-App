'use strict';

const path = require('node:path');

const dotenv = require('dotenv');

/**
 * Test environment bootstrap, loaded by jest.config.js `setupFiles` before any
 * test module is required.
 *
 * Configuration is mandatory and has no in-source defaults for ports or hosts,
 * so the config validator would exit the process if nothing supplied them. Tests
 * therefore load the committed `.env.example`, which means a fresh clone can run
 * `npm test` immediately without anyone creating a `.env` first.
 *
 * dotenv never overwrites a variable that is already set, so a real `.env` or a
 * CI-provided value still wins.
 */
dotenv.config({ path: path.resolve(__dirname, '..', '.env.example'), quiet: true });

process.env.NODE_ENV = 'test';
// Keep the test output readable; assertions check behaviour, not log volume.
process.env.LOG_LEVEL = 'silent';
