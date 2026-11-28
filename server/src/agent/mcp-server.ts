/**
 * Optional Model Context Protocol adapter for the job-hunt dashboard.
 *
 * Exposes three tools that map 1:1 onto the REST surface:
 *   • search_jobs → listAgentJobs()
 *   • get_job     → getAgentJob()
 *   • ack_job     → acknowledgeJob() — the "reviewed by agent" stamp
 *
 * The adapter reuses the SAME internal query/service layer as the REST routes
 * — there is no duplicated database logic, no parallel ORM access. That keeps
 * behaviour, filtering semantics, and serialisation identical between an HTTP
 * agent and an MCP-driven agent.
 *
 * This tank is a CANDIDATE POOL: it never submits applications and never
 * records application statuses. The only write is the ack stamp that makes
 * "new since my last pull" meaningful.
 *
 * Runtime model:
 *   - Runs as a standalone stdio process: `node server/dist/agent/mcp-server.js`
 *     (or `npm run mcp` after a build). Designed to be launched by an MCP host
 *     such as Claude Desktop / GitHub Copilot Agent Mode.
 *   - NOT mounted on the Vercel Express app. A long-lived stdio server doesn't
 *     fit Vercel's request/response serverless model — that's why this is a
 *     separate entrypoint rather than middleware. The REST API at /api/agent
 *     remains the deployment-friendly way in for remote agents.
 *   - The MCP process inherits DATABASE_URL from the launching environment;
 *     AGENT_API_KEY is NOT required here because the process is local/trusted
 *     and is already authenticated by whatever launches it (the MCP host).
 *     Auth for remote callers is enforced at the REST boundary.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { config } from '../config.js';
import { getAgentJob, listAgentJobs } from '../db/queries/agent.js';
import { acknowledgeJob } from '../db/queries/jobs.js';

/** Build the MCP server with the tools registered. Exported so tests
 *  can spin up an instrumented instance. */
export function buildMcpServer(): McpServer {
  const server = new McpServer(
    { name: 'jobhunt-agent', version: '2.0.0' },
    { capabilities: { tools: {} } },
  );

  // search_jobs — the headline tool: cheap, pre-filtered candidate pulls.
  // Mirrors GET /api/agent/jobs.
  server.registerTool(
    'search_jobs',
    {
      title: 'Search jobs',
      description:
        'Search the harvested candidate pool (early-career IT roles in Washington State). ' +
        'Default: active rows, newest-seen first. Use eligible=true for location-in-target ' +
        'rows only, seniorities=entry,intern for the career stage, newSince=<ISO ts> for ' +
        'incremental syncs, sort=closing_soon for postings closest to expiration. ' +
        'Returns { jobs, total, nextCursor }. These are LEADS — verify each posting against ' +
        'its live employer page before acting.',
      inputSchema: {
        search: z
          .string()
          .optional()
          .describe('Substring on title + company (+ descriptionText when includeDescription).'),
        sources: z
          .string()
          .optional()
          .describe('Comma-separated source slugs (usajobs, greenhouse, lever, ashby, workday, …).'),
        workModes: z.string().optional().describe('Comma-separated: remote,hybrid,onsite,unknown.'),
        seniorities: z
          .string()
          .optional()
          .describe('Career stage: comma-separated seniority bands (intern, entry, mid).'),
        eligible: z
          .boolean()
          .optional()
          .describe(
            'true = only location-in-target rows (in-radius WA on-site/hybrid or explicit-US remote); false = only ineligible rows.',
          ),
        includeUnknownEligibility: z
          .boolean()
          .optional()
          .describe('With eligible=true, also include unknown-eligibility rows for review.'),
        countries: z.string().optional().describe('Comma-separated ISO-2 codes (e.g. US).'),
        newSince: z
          .string()
          .optional()
          .describe('ISO 8601 timestamp — only rows first seen at/after it (incremental sync).'),
        sort: z
          .enum(['newest_seen', 'closing_soon', 'oldest_posted'])
          .optional()
          .describe(
            'Ordering. closing_soon = soonest closesAt first (nulls last); oldest_posted = longest-posted first.',
          ),
        visibility: z.enum(['active', 'hidden', 'all']).optional(),
        postedWithinDays: z.number().int().positive().optional(),
        active: z
          .boolean()
          .optional()
          .describe('Default true = only jobs still seen in the latest scan.'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe('Page size (max 200). Default 50.'),
        page: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe('1-based page — used by the closing_soon/oldest_posted sorts.'),
        cursor: z
          .string()
          .optional()
          .describe('Opaque cursor from a previous nextCursor (newest_seen sort).'),
        includeDescription: z
          .boolean()
          .optional()
          .describe('Default false. Set true to receive descriptionText bodies.'),
        collapseDuplicates: z
          .boolean()
          .optional()
          .describe('Fold sibling rows sharing a duplicate-group key to one representative.'),
      },
    },
    async (args) => {
      const filters = {
        search: args.search,
        sources: args.sources
          ? (args.sources
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean) as never)
          : undefined,
        workModes: args.workModes
          ? (args.workModes
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean) as never)
          : undefined,
        seniorities: args.seniorities
          ? (args.seniorities
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean) as never)
          : undefined,
        countries: args.countries
          ? (args.countries
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean) as never)
          : undefined,
        eligible: args.eligible,
        includeUnknownEligibility: args.includeUnknownEligibility,
        newSince: args.newSince,
        sort: args.sort,
        companyScope: undefined,
        visibility: args.visibility,
        postedWithinDays: args.postedWithinDays,
        active: args.active,
        limit: args.limit,
        page: args.page,
        cursor: args.cursor,
        includeDescription: args.includeDescription ?? false,
        collapseDuplicates: args.collapseDuplicates,
      };
      const result = await listAgentJobs(filters);
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
        // structuredContent is also surfaced for clients that prefer it.
        // Cast via Record<string, unknown> because the MCP SDK requires an
        // index signature on structuredContent, and our shared types are
        // strict interfaces (no index signature).
        structuredContent: result as unknown as Record<string, unknown>,
      };
    },
  );

  // get_job — full record including description. Mirrors GET /api/agent/jobs/:id.
  server.registerTool(
    'get_job',
    {
      title: 'Get job',
      description:
        'Fetch one complete job record by id, including descriptionText, apply URL, closing ' +
        'date, and the location-eligibility bucket. Returns 404-shaped "error" field when unknown.',
      inputSchema: {
        id: z.string().min(1).describe('Internal job id returned by search_jobs.'),
      },
    },
    async (args) => {
      const job = await getAgentJob(args.id, { includeDescription: true });
      if (!job) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Job not found: ${args.id}` }],
          structuredContent: { error: 'not_found', id: args.id },
        };
      }
      return {
        content: [{ type: 'text', text: JSON.stringify(job) }],
        structuredContent: job as unknown as Record<string, unknown>,
      };
    },
  );

  // ack_job — the only mutating tool. Mirrors POST /api/agent/jobs/:id/ack.
  server.registerTool(
    'ack_job',
    {
      title: 'Mark job reviewed',
      description:
        'Stamp a job as reviewed by the agent (acknowledgedAt). This is the ONLY write this ' +
        'tank accepts: it makes "new since last pull" meaningful for incremental syncs. This ' +
        'app never applies to jobs and never records application statuses.',
      inputSchema: {
        jobId: z.string().min(1),
      },
    },
    async (args) => {
      const existing = await getAgentJob(args.jobId);
      if (!existing) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Job not found: ${args.jobId}` }],
          structuredContent: { error: 'not_found', id: args.jobId },
        };
      }
      const result = await acknowledgeJob(args.jobId);
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
        structuredContent: result as unknown as Record<string, unknown>,
      };
    },
  );

  void config;

  return server;
}

/** Standalone entry point. Reads from stdin / writes JSON-RPC to stdout.
 *  Logs go to stderr so they don't corrupt the protocol framing. */
export async function runMcpServer(): Promise<void> {
  const server = buildMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

// When executed directly (node .../mcp-server.js), boot the server.
// Guarded so importing this module from tests doesn't start it.
const isDirectRun = (() => {
  try {
    return process.argv[1]?.endsWith('mcp-server.js') ?? false;
  } catch {
    return false;
  }
})();

if (isDirectRun) {
  runMcpServer().catch((err) => {
    console.error('[mcp] fatal:', err);
    process.exit(1);
  });
}
