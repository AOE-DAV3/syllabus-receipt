# Tech
- Vite + React + TypeScript, Vitest, pdfjs-dist (legacy build in Node), pdf-lib for sample generation.
- Node 24. Static site, base path `/syllabus-receipt/`, deployed with GitHub Pages Actions.
- No network APIs, no backend, no secrets. Workflow must not dump env.
- Commands: `npx tsc --noEmit`, `npx vitest run`, `npm run build`, `npm run gen:samples`, `npm run score`.
- Commit locally only, one commit per phase.
