// Reviewed host policy, not project inputs or per-session preferences.
export const reviewLimits = Object.freeze({standard:32*1024,large:64*1024});
export const recoveryPolicy = Object.freeze({
  version:1, reason:'child_evidence_uncertain', attempt:1, scopeLimit:4000,
  recordLimit:16*1024, minBootGapMs:1000, reviewBytes:reviewLimits.large
});
