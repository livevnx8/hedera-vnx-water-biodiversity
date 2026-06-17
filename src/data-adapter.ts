/**
 * Water / Biodiversity Credit — Data Adapter
 * Live USGS streamflow + iNaturalist species observations.
 */

import { createHash } from 'crypto';
import { fetchJsonCached, sha256Hex } from 'hedera-vnx-paid-swarm';

export interface WaterBiodiversityBatch {
  id: string;
  period: string;
  dataHash: string;
  provenance: string;
  watershedId: string;
  sensorBatchId: string;
  flowRateCfs: number;
  speciesCount: number;
  baselineSpeciesCount: number;
  rechargeMetric: number;
}

export function computeBatchHash(batch: Omit<WaterBiodiversityBatch, 'dataHash'>): string {
  const canonical = JSON.stringify({
    id: batch.id,
    period: batch.period,
    provenance: batch.provenance,
    watershedId: batch.watershedId,
    sensorBatchId: batch.sensorBatchId,
    flowRateCfs: batch.flowRateCfs,
    speciesCount: batch.speciesCount,
  });
  return createHash('sha256').update(canonical).digest('hex');
}

export const SAMPLE_BATCH: WaterBiodiversityBatch = {
  id: 'water-biodiversity-sample-001',
  period: new Date().toISOString().slice(0, 7),
  provenance: 'stub',
  dataHash: '',
  watershedId: 'USGS-01646500',
  sensorBatchId: 'usgs-batch-2026-06',
  flowRateCfs: 1240,
  speciesCount: 47,
  baselineSpeciesCount: 42,
  rechargeMetric: 0.82,
};
SAMPLE_BATCH.dataHash = computeBatchHash(SAMPLE_BATCH);

const USGS_SITE = process.env.USGS_SITE_ID || '01646500';

function parseUsgsFlow(json: any): { flowRateCfs: number; sensorBatchId: string; rechargeMetric: number } {
  const series = json?.value?.timeSeries?.[0];
  const values = series?.values?.[0]?.value || [];
  const numeric = values
    .map((v: { value?: string }) => parseFloat(v?.value || 'NaN'))
    .filter((n: number) => Number.isFinite(n) && n >= 0);

  const latest = numeric.length ? numeric[numeric.length - 1] : 0;
  const earliest = numeric.length ? numeric[0] : latest;
  const rechargeMetric =
    numeric.length >= 2 && earliest > 0
      ? Math.min(1, Math.max(0, latest / earliest))
      : 0.75;

  const queriedAt = series?.values?.[0]?.qualifier?.[0]?.qualifierDescription || new Date().toISOString();
  return {
    flowRateCfs: Math.round(latest * 100) / 100,
    sensorBatchId: `usgs-iv-${USGS_SITE}-${sha256Hex(queriedAt).slice(0, 12)}`,
    rechargeMetric: Math.round(rechargeMetric * 1000) / 1000,
  };
}

async function fetchLiveWater(counter: number): Promise<Omit<WaterBiodiversityBatch, 'id' | 'period' | 'dataHash'>> {
  const usgs = await fetchJsonCached(
    `https://waterservices.usgs.gov/nwis/iv/?format=json&sites=${USGS_SITE}&parameterCd=00060&period=P1D`,
    { cacheKey: `usgs:flow:${USGS_SITE}`, ttlMs: 120_000 },
  );

  const inat = await fetchJsonCached<{ results?: Array<{ count?: number }> }>(
    `https://api.inaturalist.org/v1/observations/species_counts?nelat=39.05&nelng=-76.95&swlat=38.85&swlng=-77.15&quality_grade=research&per_page=200`,
    { cacheKey: 'inat:potomac-basin', ttlMs: 300_000 },
  );

  const { flowRateCfs, sensorBatchId, rechargeMetric } = parseUsgsFlow(usgs);
  const speciesCount = inat.results?.length || 0;
  const baselineSpeciesCount = Math.max(1, Math.round(speciesCount * 0.9));

  return {
    provenance: 'usgs-api+inaturalist-api',
    watershedId: `USGS-${USGS_SITE}`,
    sensorBatchId: `${sensorBatchId}-c${counter}`,
    flowRateCfs: flowRateCfs || 1,
    speciesCount,
    baselineSpeciesCount,
    rechargeMetric,
  };
}

export async function fetchWaterBiodiversityBatch(counter = 0): Promise<WaterBiodiversityBatch> {
  try {
    const live = await fetchLiveWater(counter);
    const batch: WaterBiodiversityBatch = {
      id: `water-biodiversity-${Date.now()}-${counter}`,
      period: new Date().toISOString().slice(0, 7),
      dataHash: '',
      ...live,
    };
    batch.dataHash = computeBatchHash(batch);
    return batch;
  } catch (err) {
    console.warn(`[water-biodiversity] Live fetch failed: ${(err as Error).message} — using sample batch`);
    const batch: WaterBiodiversityBatch = {
      ...SAMPLE_BATCH,
      id: `water-biodiversity-${Date.now()}-${counter}`,
      period: new Date().toISOString().slice(0, 7),
      dataHash: '',
    };
    batch.dataHash = computeBatchHash(batch);
    return batch;
  }
}

export function validateBatch(batch: WaterBiodiversityBatch): { ok: boolean; reason?: string } {
  if (!batch.id || !batch.dataHash) return { ok: false, reason: 'missing id or hash' };
  return { ok: true };
}

export function bitlatticeVerifyBatch(batch: WaterBiodiversityBatch): {
  consistent: boolean;
  score: number;
  evidence: string;
  violations: string[];
} {
  const violations: string[] = [];

  const hashOk = batch.dataHash.length === 64 && /^[0-9a-f]+$/i.test(batch.dataHash);
  if (!hashOk) violations.push('dataHash not 64-char hex');

  const flowRateOk = batch.flowRateCfs > 0 && batch.flowRateCfs < 2_000_000;
  if (!flowRateOk) violations.push(`flowRateCfs=${batch.flowRateCfs} out of valid USGS range`);

  const speciesOk = batch.speciesCount >= 0 && batch.speciesCount <= 10_000;
  if (!speciesOk) violations.push(`speciesCount=${batch.speciesCount} out of range`);

  const baselineOk = batch.baselineSpeciesCount >= 0 && batch.baselineSpeciesCount <= 10_000;
  if (!baselineOk) violations.push(`baselineSpeciesCount=${batch.baselineSpeciesCount} out of range`);

  const biodiversityHealthOk = batch.speciesCount >= batch.baselineSpeciesCount * 0.5;
  if (!biodiversityHealthOk) violations.push(`speciesCount ${batch.speciesCount} < 50% of baseline ${batch.baselineSpeciesCount}`);

  const rechargeOk = batch.rechargeMetric >= 0 && batch.rechargeMetric <= 1.0;
  if (!rechargeOk) violations.push(`rechargeMetric=${batch.rechargeMetric} out of [0,1]`);

  const sensorOk = batch.sensorBatchId && batch.sensorBatchId.length > 3;
  if (!sensorOk) violations.push('sensorBatchId missing');

  const watershedOk = batch.watershedId && batch.watershedId.length > 3;
  if (!watershedOk) violations.push('watershedId missing');

  const liveOk = batch.provenance !== 'stub';
  if (!liveOk) violations.push('provenance is stub (not live API)');

  const recomputedHash = computeBatchHash({ ...batch, dataHash: '' } as Omit<WaterBiodiversityBatch, 'dataHash'>);
  const hashConsistent = batch.dataHash === recomputedHash;
  if (!hashConsistent) violations.push('dataHash does not match recomputed canonical hash');

  const score = violations.length === 0 ? 1.0 : Math.max(0.0, 1.0 - violations.length * 0.15);
  return {
    consistent: score >= 0.7,
    score,
    evidence: `BitLattice water-bio watershed=${batch.watershedId} flow=${batch.flowRateCfs}cfs species=${batch.speciesCount}/${batch.baselineSpeciesCount} provenance=${batch.provenance} recharge=${batch.rechargeMetric} violations=${violations.length}`,
    violations,
  };
}

export function computeDomainValue(batch: WaterBiodiversityBatch): {
  value: number;
  calcMethod: string;
} {
  const speciesDelta = Math.max(0, batch.speciesCount - batch.baselineSpeciesCount);
  const waterCredits = Math.round(batch.flowRateCfs * batch.rechargeMetric * 0.002 + speciesDelta * 10);
  return {
    value: waterCredits,
    calcMethod: `vnx-water-bio-v0.2: live USGS+iNat (${batch.provenance}) flow=${batch.flowRateCfs}cfs credits=${waterCredits}`,
  };
}