import { createRequire } from 'node:module';
// Static ESM imports so Vercel's file tracer bundles the Format Factory modules
// into the api/index.mjs serverless function (dynamic computed imports are not traced).
import * as ffCatalog from '../lib/format-factory/catalog.mjs';
import * as ffEstimator from '../lib/format-factory/estimator.mjs';
import * as ffDxf from '../lib/format-factory/dxf.mjs';
import * as ffRights from '../lib/format-factory/rights.mjs';
import * as ffStore from '../lib/format-factory/store.mjs';
import * as ffWorkflow from '../lib/format-factory/workflow.mjs';

const require = createRequire(import.meta.url);
const app = require('../server/index.cjs');
app.locals.formatFactoryModules = {
  catalog: ffCatalog,
  estimator: ffEstimator,
  dxf: ffDxf,
  rights: ffRights,
  store: ffStore,
  workflow: ffWorkflow,
};

export default app;
