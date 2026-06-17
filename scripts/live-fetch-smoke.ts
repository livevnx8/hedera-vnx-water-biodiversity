#!/usr/bin/env tsx
import { fetchWaterBiodiversityBatch, bitlatticeVerifyBatch } from '../src/data-adapter.js';

async function main() {
  const batch = await fetchWaterBiodiversityBatch(1);
  const verify = bitlatticeVerifyBatch(batch);
  const live = batch.provenance !== 'stub';
  console.log(
    JSON.stringify(
      {
        domain: 'water-biodiversity',
        provenance: batch.provenance,
        flowRateCfs: batch.flowRateCfs,
        speciesCount: batch.speciesCount,
        lattice: verify.score,
        consistent: verify.consistent,
        violations: verify.violations,
        live,
      },
      null,
      2,
    ),
  );
  process.exit(live && verify.consistent ? 0 : 1);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});