import { testIndex, sourceCheck, dependencyEvidence } from './test-source.mjs';
import { junitMethod } from './catalog.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './runtime.mjs';

function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function validateId(id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) {
    throw new Error('Invalid plan ID');
  }
}

export class PlanStore {
  constructor(directory = join(root, '.local', 'plans')) {
    this.directory = directory;
    mkdirSync(directory, { recursive: true });
  }

  save(snapshot) {
    const planId = digest(snapshot);
    const file = join(this.directory, planId + '.json');
    const content = JSON.stringify(snapshot, null, 2);
    const temporary = join(this.directory, randomUUID() + '.tmp');
    writeFileSync(temporary, content, { flag: 'wx' });
    try {
      // Publish only a complete snapshot. Concurrent identical requests share the same ID.
      linkSync(temporary, file);
    } catch (error) {
      if (error.code === 'EEXIST') {
        // Already published by another concurrent writer.
      } else if (['EPERM', 'EXDEV', 'ENOTSUP', 'ENOSYS'].includes(error.code)) {
        try {
          writeFileSync(file, content, { flag: 'wx' });
        } catch (fallback) {
          if (fallback.code !== 'EEXIST') throw fallback;
        }
      } else {
        throw error;
      }
    } finally {
      unlinkSync(temporary);
    }
    return this.read(planId);
  }

  read(planId) {
    validateId(planId);
    const snapshot = JSON.parse(readFileSync(join(this.directory, planId + '.json'), 'utf8'));
    if (digest(snapshot) !== planId) throw new Error('Plan integrity check failed');
    return { planId, ...snapshot };
  }

  list({ search = '', status, offset = 0, limit = 20 } = {}) {
    const rows = [];
    const warnings = [];
    const needle = search.trim().toLowerCase();
    for (const file of readdirSync(this.directory)) {
      if (!/^[a-f0-9]{64}\.json$/.test(file)) continue;
      const planId = file.slice(0, -5);
      try {
        const plan = this.read(planId);
        if (status && plan.status !== status) continue;
        const { projectId, baseSha, targetSha, catalogVersion } = plan.analysis;
        if (![planId, projectId, baseSha, targetSha].some(s => s?.toLowerCase().includes(needle))) continue;
        rows.push({ planId, draftId: plan.draftId, originalDraftId: plan.originalDraftId, status: plan.status, projectId, baseSha, targetSha,
          catalogVersion, strategy: plan.schedule?.strategy, parentPlanId: plan.schedule?.parentPlanId,
            savedAt: statSync(join(this.directory, file)).mtime.toISOString(),
          selected: plan.items.filter(item => item.selected).length, total: plan.items.length });
      } catch (error) {
        warnings.push({ planId, message: error.message });
      }
    }
    rows.sort((a, b) => b.savedAt.localeCompare(a.savedAt) || a.planId.localeCompare(b.planId));
    return { total: rows.length, plans: rows.slice(offset, offset + limit), warnings };
  }

  draft(analysis, catalog) {
    const remaining = new Map(analysis.recommendations.map(item => [item.caseId, item]));
    const before = testIndex(analysis.baseTests);
    const after = testIndex(analysis.targetTests);
    const bindings = new Set();
    const items = catalog.cases.map(({ id, title, revision, types, junit }) => {
      const recommendation = remaining.get(id);
      if (recommendation && (recommendation.revision !== revision || recommendation.title !== title)) {
        throw new Error('Catalog changed since analysis: ' + id);
      }
      remaining.delete(id);
      let testImpact;
      if (junit !== undefined) {
        if (!junitMethod.safeParse(junit).success || bindings.has(junit)) throw Error('Invalid or duplicate JUnit binding');
        bindings.add(junit);
        const base = before.get(junit);
        const target = after.get(junit);
        const kind = !before.has(junit) && target ? 'TEST_ADDED'
          : base && !after.has(junit) ? 'TEST_REMOVED' : sourceCheck(base, target);
        testImpact = { kind, ...dependencyEvidence(base, target) };
      }
      const recommended = Boolean(recommendation || (testImpact && testImpact.kind !== 'UNCHANGED'));
      return { caseId: id, title, revision, types, recommended, ...(junit ? { junit, testImpact } : {}),
        selected: recommended, reasons: recommendation?.reasons ?? [],
        methodPaths: recommendation?.methodPaths ?? [] };
    });
    if (remaining.size || new Set(items.map(item => item.caseId)).size !== items.length) {
      throw new Error('Catalog does not match recommendations');
    }
    return this.save({ schemaVersion: 1, status: 'DRAFT', analysis, items });
  }

  review(draftId, adjustments, final) {
    const draft = this.read(draftId);
    if (draft.status !== 'DRAFT') throw new Error('Expected a draft');
    if (adjustments === undefined) {
      adjustments = draft.items.filter(i => i.selected !== i.recommended)
        .map(i => ({ caseId: i.caseId, selected: i.selected, reason: i.adjustmentReason }));
    }
    if (!Array.isArray(adjustments)) throw new Error('Expected adjustments array');
    const byId = new Map(draft.items.map(item => [item.caseId, item]));
    const edits = new Map();
    for (const { caseId, selected, reason } of adjustments) {
      const item = byId.get(caseId);
      if (!item || edits.has(caseId) || typeof selected !== 'boolean' || selected === item.recommended
          || typeof reason !== 'string' || (final && !reason.trim())) {
        throw new Error('Invalid adjustment: ' + caseId);
      }
      edits.set(caseId, { selected, adjustmentReason: reason.trim() });
    }
    const items = draft.items.map(({ adjustmentReason, ...item }) =>
      ({ ...item, selected: item.recommended, ...edits.get(item.caseId) }));
    return { draft, items };
  }

  saveReview(draftId, adjustments) {
    const { draft, items } = this.review(draftId, adjustments, false);
    const originalDraftId = draft.originalDraftId ?? draftId;
    if (items.every(i => i.selected === i.recommended)) return this.read(originalDraftId);
    return this.save({ schemaVersion: 1, status: 'DRAFT', originalDraftId, analysis: draft.analysis, items });
  }

  confirm(draftId, adjustments) {
    const { draft, items } = this.review(draftId, adjustments, true);
    if (!items.some(item => item.selected)) throw new Error('Select at least one case');
    return this.save({ schemaVersion: 1, status: 'CONFIRMED', draftId, analysis: draft.analysis, items });
  }

  execution(planId, targetSha) {
    const plan = this.read(planId);
    if (plan.status !== 'CONFIRMED') throw new Error('Plan requires confirmation');
    if (targetSha !== plan.analysis.targetSha) throw new Error('Target revision mismatch');
    return plan.items.filter(item => item.selected);
  }
}
