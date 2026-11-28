// One-shot: dump the live AGENT_OPENAPI document to openapi/agent.json so the
// checked-in copy stays in sync with the served spec. Replaces the old
// hand-maintained openapi/agent.yaml, which drifted by construction.
//
// Usage: npx tsx server/scripts/dump-agent-openapi.ts
// Re-run whenever server/src/api/agent-openapi.ts changes.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { AGENT_OPENAPI } from '../src/api/agent-openapi.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outPath = path.resolve(__dirname, '../../openapi/agent.json');
writeFileSync(outPath, `${JSON.stringify(AGENT_OPENAPI, null, 2)}\n`, 'utf8');
console.log(`[dump-openapi] wrote ${outPath}`);
