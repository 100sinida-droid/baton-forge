/**
 * index.js
 *
 * Forge entry point. The manifest points every function and every UI resolver at
 * a key exported from this module.
 */

export { handler as resolver } from './resolvers';
export { buildBriefAction, coverageGapsAction, issueContextAction } from './actions';
