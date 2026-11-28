/**
 * OpenAPI 3.0 document for the /api/agent surface.
 *
 * Also served at GET /api/agent/openapi.json (behind AGENT_API_KEY).
 *
 * v2 (2026-11): the application tracker was REMOVED — this tank is a
 * candidate pool for an external verification workflow and never records
 * application statuses. The only write is POST /jobs/{id}/ack, the
 * "reviewed by agent" stamp that powers incremental `newSince` syncs.
 *
 * Notes on the schema shapes:
 *  - All timestamp fields are RFC 3339 / ISO-8601 strings (UTC).
 *  - Nullable fields use `nullable: true` per OAS 3.0.
 *  - The description body is present on the Job schema but omitted from the
 *    search list response unless `includeDescription=true` is requested.
 */
const ERROR_RESPONSE = {
  content: {
    'application/json': {
      schema: {
        type: 'object',
        required: ['status', 'message'],
        properties: {
          status: { type: 'integer', example: 401 },
          message: { type: 'string', example: 'Unauthorized' },
        },
      },
    },
  },
};

const JOB_SCHEMA = {
  type: 'object',
  required: [
    'id',
    'externalId',
    'source',
    'company',
    'title',
    'url',
    'location',
    'workMode',
    'salaryMin',
    'salaryMax',
    'salaryCurrency',
    'salaryPeriod',
    'postedAt',
    'firstSeenAt',
    'lastSeenAt',
    'active',
    'tags',
    'isTargetCompany',
    'duplicateGroupKey',
    'dataQuality',
  ],
  properties: {
    id: { type: 'string', format: 'uuid', description: 'Internal job id (stable).' },
    externalId: { type: 'string', description: 'Source-specific id used for dedup.' },
    source: {
      type: 'string',
      enum: [
        'remotive',
        'adzuna',
        'active-jobs-db',
        'jsearch',
        'usajobs',
        'greenhouse',
        'lever',
        'ashby',
        'playwright',
        'workday',
        'neogov',
        'icims',
        'uwhires',
      ],
    },
    company: { type: 'string' },
    companySlug: { type: 'string', nullable: true },
    title: { type: 'string' },
    url: { type: 'string', format: 'uri', description: 'Canonical details page.' },
    applyUrl: {
      type: 'string',
      format: 'uri',
      nullable: true,
      description: 'Direct apply URL when known; null when the source did not provide one.',
    },
    companyDomain: {
      type: 'string',
      nullable: true,
      description: 'Normalised company domain e.g. "costco.com". Null when not derivable.',
    },
    location: { type: 'string', nullable: true },
    workMode: { type: 'string', enum: ['remote', 'hybrid', 'onsite', 'unknown'] },
    salaryMin: {
      type: 'integer',
      nullable: true,
      description: 'Annual or hourly integer lower bound; null when not posted.',
    },
    salaryMax: { type: 'integer', nullable: true },
    salaryCurrency: { type: 'string', nullable: true, example: 'USD' },
    salaryPeriod: { type: 'string', enum: ['year', 'hour'], nullable: true },
    postedAt: { type: 'string', format: 'date-time', nullable: true },
    closesAt: {
      type: 'string',
      format: 'date-time',
      nullable: true,
      description:
        'When the posting stops accepting applications. Only sources that publish closing dates populate this (USAJOBS ApplicationCloseDate, Workday JSON-LD validThrough). Null otherwise — never fabricated. `sort=closing_soon` orders these soonest-first with nulls last.',
    },
    firstSeenAt: { type: 'string', format: 'date-time' },
    lastSeenAt: { type: 'string', format: 'date-time' },
    active: {
      type: 'boolean',
      description: 'True when the job still appeared in the most recent scan.',
    },
    tags: { type: 'array', items: { type: 'string' } },
    isTargetCompany: { type: 'boolean' },
    acknowledgedAt: {
      type: 'string',
      format: 'date-time',
      nullable: true,
      description:
        'Null until marked reviewed (dashboard "mark all seen" or POST /jobs/{id}/ack). The "new since last visit/pull" signal.',
    },
    hiddenAt: { type: 'string', format: 'date-time', nullable: true },
    descriptionText: {
      type: 'string',
      nullable: true,
      description:
        'Plain-text job body normalised by the scraper. Null when the source exposes no description (Remotive, Workday list endpoint, Playwright). Always null on the search list unless includeDescription=true.',
    },
    country: {
      type: 'string',
      nullable: true,
      description:
        'Normalised ISO-2 country code parsed from the location/structured source payload ("US"/"CA"/"IN"/…). Null when no confident signal.',
    },
    requisitionId: {
      type: 'string',
      nullable: true,
      description:
        'Source-provided stable requisition ID (Workday "JR11114", Greenhouse numeric job id, …). Null when not exposed by the source.',
    },
    seniority: {
      type: 'string',
      nullable: true,
      enum: ['intern', 'entry', 'mid', 'senior', 'staff', 'manager', 'director'],
      description:
        'Heuristic seniority band inferred from the title (IT-support-tuned). Senior/staff/manager/director bands never persist — the harvest targets entry / early career.',
    },
    duplicateGroupKey: {
      type: 'string',
      description:
        'Canonical hash of (company, title, location, requisition id). Two jobs sharing this key are candidates for de-duplication display; they are NOT auto-collapsed.',
    },
    locationEligibility: {
      type: 'string',
      nullable: true,
      enum: ['eligible', 'ineligible', 'unknown'],
      description:
        "Stored location-eligibility bucket computed at insert. 'eligible' = in-radius WA on-site/hybrid or explicit-US remote. 'ineligible' = confident out-of-target (Tri-Cities, other states, non-US). 'unknown' = ambiguous (bare Remote, bare WA) — review-needed.",
    },
    dataQuality: {
      type: 'object',
      required: [
        'hasDescription',
        'hasApplyUrl',
        'hasPostedAt',
        'hasClosesAt',
        'locationEligibility',
        'country',
        'possibleDuplicate',
      ],
      description:
        'Per-record data-quality summary an agent can rank on without inspecting every nullable field.',
      properties: {
        hasDescription: {
          type: 'boolean',
          description: 'True when descriptionText is non-empty.',
        },
        hasApplyUrl: {
          type: 'boolean',
          description: 'True when applyUrl OR url is non-empty.',
        },
        hasPostedAt: {
          type: 'boolean',
          description: 'True when postedAt is non-null — the source exposed a real posting date.',
        },
        hasClosesAt: {
          type: 'boolean',
          description:
            'True when closesAt is known — "closest to expiration" is a real date for this row, not a fallback.',
        },
        locationEligibility: {
          type: 'string',
          enum: ['eligible', 'ineligible', 'unknown'],
          description: 'Same as the top-level field; mirrored here for one-read ranking.',
        },
        country: {
          type: 'string',
          nullable: true,
          description: 'Resolved ISO-2 country code, exposed for debugging eligibility decisions.',
        },
        possibleDuplicate: {
          type: 'boolean',
          description:
            'True when at least one OTHER job in the DB shares this duplicateGroupKey. Use collapseDuplicates=true to fold siblings to a representative.',
        },
      },
    },
  },
};

const SECURITY_SCHEME = {
  type: 'http',
  scheme: 'bearer',
  description:
    'Pass AGENT_API_KEY as the bearer token: `Authorization: Bearer <AGENT_API_KEY>`. The same value is also accepted via the `X-Agent-Key` header.',
};

/** Filters shared by the search endpoint query string. Defined inline so the
 *  values + descriptions live next to the schema. */
const JOB_QUERY_PARAMS = [
  {
    name: 'search',
    in: 'query',
    description:
      'Case-insensitive substring match on title + company (and descriptionText when includeDescription=true).',
    required: false,
    schema: { type: 'string' },
  },
  {
    name: 'sources',
    in: 'query',
    description: 'Comma-separated source filter. Example: `sources=usajobs,greenhouse`.',
    required: false,
    schema: { type: 'string' },
  },
  {
    name: 'workModes',
    in: 'query',
    description: 'Comma-separated work-mode filter. Example: `workModes=onsite,hybrid`.',
    required: false,
    schema: { type: 'string' },
  },
  {
    name: 'seniorities',
    in: 'query',
    description:
      'Career-stage filter — comma-separated seniority bands. Allowed: intern,entry,mid,senior,staff,manager,director (the harvest only stores intern/entry/mid/null). Example: `seniorities=entry,intern`.',
    required: false,
    schema: { type: 'string', example: 'entry,intern' },
  },
  {
    name: 'eligible',
    in: 'query',
    description:
      "Location-eligibility gate over the STORED bucket: `true` = in-target only (in-radius WA on-site/hybrid, or explicit-US remote); `false` = only ineligible rows. Combine with `includeUnknownEligibility=true` to also surface ambiguous rows for review.",
    required: false,
    schema: { type: 'boolean' },
  },
  {
    name: 'includeUnknownEligibility',
    in: 'query',
    description:
      'Only meaningful with `eligible=true`. Adds unknown-eligibility rows (bare Remote / bare WA) so the agent can review them rather than dropping them on the floor.',
    required: false,
    schema: { type: 'boolean' },
  },
  {
    name: 'countries',
    in: 'query',
    description: 'Comma-separated ISO-2 country filter. Example: `countries=US`.',
    required: false,
    schema: { type: 'string', example: 'US' },
  },
  {
    name: 'newSince',
    in: 'query',
    description:
      'ISO 8601 timestamp — only rows first seen at/after it. Use for incremental syncs: pass the timestamp of your last pull, optionally combined with the ack endpoint.',
    required: false,
    schema: { type: 'string', format: 'date-time' },
  },
  {
    name: 'sort',
    in: 'query',
    description:
      "Result ordering. `newest_seen` (default, cursor-paginated) = first-seen desc. `closing_soon` = closesAt soonest-first with nulls last (offset pages). `oldest_posted` = longest-posted first (offset pages).",
    required: false,
    schema: { type: 'string', enum: ['newest_seen', 'closing_soon', 'oldest_posted'] },
  },
  {
    name: 'companyScope',
    in: 'query',
    description: 'Restrict to target companies or others.',
    required: false,
    schema: { type: 'string', enum: ['all', 'target', 'other'] },
  },
  {
    name: 'visibility',
    in: 'query',
    description:
      'Hidden-row visibility. Defaults to `active` (excludes hidden). `all` returns both.',
    required: false,
    schema: { type: 'string', enum: ['active', 'hidden', 'all'] },
  },
  {
    name: 'postedWithinDays',
    in: 'query',
    description: 'Only jobs posted within the last N days (null postedAt counts as recent).',
    required: false,
    schema: { type: 'integer', minimum: 1 },
  },
  {
    name: 'active',
    in: 'query',
    description:
      'Filter by scan activity. `true` (default) = only jobs still seen in the latest scan; `false` = only closed/stale rows.',
    required: false,
    schema: { type: 'boolean' },
  },
  {
    name: 'limit',
    in: 'query',
    description: 'Page size. Clamped to [1, 200]. Default 50.',
    required: false,
    schema: { type: 'integer', minimum: 1, maximum: 200 },
  },
  {
    name: 'pageSize',
    in: 'query',
    description: 'Alias for `limit`.',
    required: false,
    schema: { type: 'integer', minimum: 1, maximum: 200 },
  },
  {
    name: 'cursor',
    in: 'query',
    description:
      'Opaque cursor returned in the previous response `nextCursor` (newest_seen sort only). Preferred over `page` for stable iteration.',
    required: false,
    schema: { type: 'string' },
  },
  {
    name: 'page',
    in: 'query',
    description: '1-based page index. Used by the closing_soon/oldest_posted sorts.',
    required: false,
    schema: { type: 'integer', minimum: 1 },
  },
  {
    name: 'includeDescription',
    in: 'query',
    description:
      'When true, return descriptionText on each job. Defaults to false to keep payloads small.',
    required: false,
    schema: { type: 'boolean' },
  },
  {
    name: 'collapseDuplicates',
    in: 'query',
    description:
      'When true, fold sibling jobs sharing a duplicateGroupKey to a single representative per group. Default false — every row stays addressable. Useful when an agent wants a unique company/title/location view.',
    required: false,
    schema: { type: 'boolean' },
  },
];

export const AGENT_OPENAPI = {
  openapi: '3.0.3',
  info: {
    title: 'Job Hunt Dashboard — Agent API',
    version: '2.0.0',
    description:
      'Candidate-pull surface for an external verification workflow: the agent pulls pre-filtered early-career IT leads (Washington State) from the tank, verifies each against its live employer page, and keeps its own records. Aggregator rows are LEADS — employer/ATS-posting URLs are canonical. Authenticated via a server-side `AGENT_API_KEY`. The API never accepts application submission and never stores application statuses.',
  },
  servers: [
    {
      url: '/api/agent',
      description: 'Relative to the dashboard host (works for local + deployed).',
    },
  ],
  components: {
    securitySchemes: {
      agentApiKey: SECURITY_SCHEME,
    },
    schemas: {
      Job: JOB_SCHEMA,
      JobListResponse: {
        type: 'object',
        required: ['jobs', 'total', 'nextCursor'],
        properties: {
          jobs: { type: 'array', items: { $ref: '#/components/schemas/Job' } },
          total: {
            type: 'integer',
            description: 'Total jobs matching the filters across all pages.',
          },
          nextCursor: {
            type: 'string',
            nullable: true,
            description:
              'Pass back as `cursor` for the next page (newest_seen sort), or null when the end is reached / the sort uses offset pages.',
          },
        },
      },
      AckResponse: {
        type: 'object',
        required: ['acknowledgedAt'],
        properties: {
          acknowledgedAt: { type: 'string', format: 'date-time' },
        },
      },
      HealthResponse: {
        type: 'object',
        required: ['ok'],
        properties: { ok: { type: 'boolean' } },
      },
    },
    responses: {
      Unauthorized: {
        description: 'AGENT_API_KEY missing or wrong.',
        ...ERROR_RESPONSE,
      },
      Forbidden: {
        description: 'AGENT_API_KEY not configured on the server (fail-closed).',
        ...ERROR_RESPONSE,
      },
      NotFound: {
        description: 'Job not found.',
        ...ERROR_RESPONSE,
      },
    },
  },
  security: [{ agentApiKey: [] }],
  paths: {
    '/': {
      get: {
        summary: 'Capability summary',
        description:
          'Returns a small JSON object describing the agent surface and pointing at the OpenAPI document.',
        responses: {
          '200': {
            description: 'Capability summary.',
            content: { 'application/json': { schema: { type: 'object' } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '503': { $ref: '#/components/responses/Forbidden' },
        },
      },
    },
    '/openapi.json': {
      get: {
        summary: 'OpenAPI document',
        description: 'Returns this document (also checked in at openapi/agent.json).',
        responses: {
          '200': {
            description: 'OpenAPI 3.0 JSON document.',
            content: { 'application/json': { schema: { type: 'object' } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '503': { $ref: '#/components/responses/Forbidden' },
        },
      },
    },
    '/jobs': {
      get: {
        summary: 'Search jobs (candidate pull)',
        description:
          'Cursor-paginated (newest_seen) or page-paginated (closing_soon / oldest_posted) search across the harvested tank. Typical pulls: `eligible=true&seniorities=entry,intern&newSince=<last pull>` for fresh in-target leads; `sort=closing_soon` for postings closest to expiration.',
        parameters: JOB_QUERY_PARAMS,
        responses: {
          '200': {
            description: 'Paginated job list.',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/JobListResponse' },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '503': { $ref: '#/components/responses/Forbidden' },
        },
      },
    },
    '/jobs/{id}': {
      get: {
        summary: 'Get one job',
        description:
          'Returns the full normalised job record including descriptionText. 404 for an unknown id.',
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
        responses: {
          '200': {
            description: 'Complete job record.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['job'],
                  properties: { job: { $ref: '#/components/schemas/Job' } },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
          '503': { $ref: '#/components/responses/Forbidden' },
        },
      },
    },
    '/jobs/{id}/ack': {
      post: {
        summary: 'Mark job reviewed by agent',
        description:
          'Stamps `acknowledgedAt` so `newSince`-based incremental pulls stay meaningful. This is the ONLY write-back the tank accepts — no application statuses, no submissions.',
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
        responses: {
          '200': {
            description: 'Ack stamp.',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AckResponse' },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
          '503': { $ref: '#/components/responses/Forbidden' },
        },
      },
    },
  },
} as const;

/** Short summary returned by GET /api/agent. */
export const AGENT_API_INFO = {
  name: 'Job Hunt Dashboard — Agent API',
  version: '2.0.0',
  description:
    'Candidate-pull surface for an external verification workflow (early-career IT roles, Washington State). All routes require AGENT_API_KEY. The tank never applies to jobs and never records application statuses — the only write is the ack stamp.',
  openapiUrl: '/api/agent/openapi.json',
  endpoints: ['GET /api/agent/jobs', 'GET /api/agent/jobs/:id', 'POST /api/agent/jobs/:id/ack'],
  auth: {
    schemes: ['Authorization: Bearer <AGENT_API_KEY>', 'X-Agent-Key: <AGENT_API_KEY>'],
    note: 'AGENT_API_KEY is server-only and never bundled into client JavaScript.',
  },
} as const;
