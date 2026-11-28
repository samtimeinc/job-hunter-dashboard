import { Router } from 'express';
import { getDashboardPanels } from '../db/queries/panels.js';
import { asyncHandler } from './middleware.js';

export const panelsRouter = Router();

/** GET /api/panels — the entire human-facing surface: the 4 best fits and
 *  the 4 jobs closest to expiration (honestly labelled). */
panelsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json(await getDashboardPanels());
  }),
);
