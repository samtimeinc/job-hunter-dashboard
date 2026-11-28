import { Router } from 'express';
import { getAgentJob, listAgentJobs, parseAgentFilters } from '../db/queries/agent.js';
import { acknowledgeJob } from '../db/queries/jobs.js';
import { AGENT_OPENAPI, AGENT_API_INFO } from './agent-openapi.js';
import { asyncHandler, HttpError, requireAgentApiKey } from './middleware.js';

export const agentRouter = Router();

/** Every route under /api/agent requires the AGENT_API_KEY — including the
 *  OpenAPI document, so the schema is not leaked to anonymous callers. */
agentRouter.use(requireAgentApiKey);

/** GET /api/agent/openapi.json — machine-readable API description. */
agentRouter.get('/openapi.json', (_req, res) => {
  res.json(AGENT_OPENAPI);
});

/** GET /api/agent — quick capability summary + link to the spec. */
agentRouter.get('/', (_req, res) => {
  res.json(AGENT_API_INFO);
});

/** GET /api/agent/jobs — authenticated, cursor-paginated job search.
 *
 *  Candidate pulls for the external verification workflow. Filters:
 *  search, sources, workModes, seniorities (career stage), countries,
 *  eligible (+ includeUnknownEligibility), newSince, sort=closing_soon,
 *  includeDescription, collapseDuplicates. */
agentRouter.get(
  '/jobs',
  asyncHandler(async (req, res) => {
    const filters = parseAgentFilters(req.query as Record<string, unknown>);
    const result = await listAgentJobs(filters);
    res.json(result);
  }),
);

/** GET /api/agent/jobs/:id — fetch one complete job record.
 *
 *  Always includes descriptionText. 404 when unknown. */
agentRouter.get(
  '/jobs/:id',
  asyncHandler(async (req, res) => {
    const job = await getAgentJob(req.params.id ?? '', { includeDescription: true });
    if (!job) throw new HttpError(404, 'Job not found');
    res.json({ job });
  }),
);

/** POST /api/agent/jobs/:id/ack — mark a job as reviewed by the agent.
 *
 *  The ONLY write-back this tank allows (besides hide/unhide): stamping
 *  `acknowledgedAt` so `newSince`-style incremental pulls ("new since my
 *  last visit/pull") stay meaningful. This app NEVER applies to jobs and
 *  NEVER records application statuses. */
agentRouter.post(
  '/jobs/:id/ack',
  asyncHandler(async (req, res) => {
    const jobId = req.params.id ?? '';
    const existing = await getAgentJob(jobId);
    if (!existing) throw new HttpError(404, 'Job not found');
    const payload = await acknowledgeJob(jobId);
    res.json(payload);
  }),
);
