'use strict';

/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  // Loads .env.example so a fresh clone can run `npm test` with no .env present.
  setupFiles: ['<rootDir>/tests/setup.env.js'],
  collectCoverageFrom: ['src/**/*.js'],
  coverageDirectory: 'coverage',
  coverageReporters: ['text', 'lcov'],
  clearMocks: true,
  restoreMocks: true,
  testTimeout: 10000,
  verbose: true,
};
