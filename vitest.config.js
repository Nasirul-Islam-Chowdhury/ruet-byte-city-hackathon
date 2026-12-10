import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./tests/setup/globalSetup.js'],
    testTimeout: 30000,
    hookTimeout: 120000,
    fileParallelism: false,
  },
});
