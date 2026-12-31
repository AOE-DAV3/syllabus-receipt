import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: '/syllabus-receipt/',
  plugins: [react()],
  test: { include: ['tests/**/*.test.{ts,tsx}', 'src/**/*.test.ts'] },
});
