#!/usr/bin/env tsx
/**
 * VNX BitLattice Water / Biodiversity Credit — Plan-only demo.
 */

import {
  AgentRegistry,
  VnxSwarmClient,
  VNX_TOPIC_ORACLE_WORKER,
  VNX_TOPIC_CREATOR_WORKER,
  buildVerificationStageMessage,
  hashPipelineStage,
} from 'hedera-vnx-paid-swarm';
import { fetchWaterBiodiversityBatch, bitlatticeVerifyBatch, computeDomainValue } from '../src/data-adapter.js';
import { createWaterBiodiversityWorkers } from '../src/workers.js';
import { HCS_MESSAGE_TYPE, buildAttestationMessage } from '../src/hcs-publisher.js';

async function main() {
  console.log('╔══════════════════════════════════════════════════════════════╗');
  console.log('║   VNX BitLattice Water / Biodiversity Credit — Plan Demo     ║');
  console.log('║   Domain: water-biodiversity  |  HCS: vnx.water.credit.retired║');
  console.log('╚══════════════════════════════════════════════════════════════╝\n');

  const registry = new AgentRegistry();
  createWaterBiodiversityWorkers().forEach((w) => registry.register(w as any));
  registry.register(VNX_TOPIC_CREATOR_WORKER as any);
  registry.register(VNX_TOPIC_ORACLE_WORKER as any);

  const client = new VnxSwarmClient({
    accountId: '0.0.9037227',
    privateKey: '0x0000000000000000000000000000000000000000000000000000000000000001',
    network: 'testnet',
    maxHbar: 0.02,
    planOnly: true,
    registry,
  });

  console.log(`Workers registered: ${registry.list().length}`);
  registry.list().forEach((w) => console.log(`  • ${w.name} (${w.specialty}) — ${w.priceHbar} HBAR`));

  console.log('\n─── Fetching water/biodiversity sensor batch ───');
  const batch = await fetchWaterBiodiversityBatch(1);
  console.log(`  Batch ID:         ${batch.id}`);
  console.log(`  Watershed:        ${batch.watershedId}`);
  console.log(`  Sensor batch:     ${batch.sensorBatchId}`);
  console.log(`  Flow rate:        ${batch.flowRateCfs} CFS`);
  console.log(`  Species count:    ${batch.speciesCount} (baseline: ${batch.baselineSpeciesCount})`);
  console.log(`  Recharge metric:  ${batch.rechargeMetric}`);
  console.log(`  Data hash:        ${batch.dataHash.slice(0, 20)}...`);

  console.log('\n─── BitLattice verification ───');
  const lattice = bitlatticeVerifyBatch(batch);
  console.log(`  Score:      ${lattice.score.toFixed(4)}`);
  console.log(`  Consistent: ${lattice.consistent}`);
  console.log(`  Violations: ${lattice.violations.length}`);
  console.log(`  Evidence:   ${lattice.evidence}`);

  const { value, calcMethod } = computeDomainValue(batch);
  const speciesDelta = batch.speciesCount - batch.baselineSpeciesCount;
  console.log(`\n─── Domain value ───`);
  console.log(`  Water/biodiversity credits: ${value}`);
  console.log(`  Species delta:              ${speciesDelta > 0 ? '+' : ''}${speciesDelta}`);
  console.log(`  Calc:                       ${calcMethod}`);

  console.log('\n─── VNX swarm vote (plan-only) ───');
  const task = `water-bio-credit | watershed=${batch.watershedId} flow=${batch.flowRateCfs}cfs species=${batch.speciesCount} batch=${batch.id} lattice=${lattice.score.toFixed(2)}`;
  const receipt = await client.runTask(task);
  console.log(`  Winner:    ${receipt.selected.name} (${receipt.selected.specialty})`);
  console.log(`  Score:     ${receipt.selected.score.toFixed(4)}`);
  console.log(`  Task hash: ${receipt.taskHash.slice(0, 20)}...`);
  console.log(`  Decision:  ${receipt.decisionHash.slice(0, 20)}...`);

  const verMsg = buildVerificationStageMessage({
    slug: 'water-biodiversity',
    batchId: batch.id,
    period: batch.period,
    energyDataHash: batch.dataHash,
    decisionHash: receipt.decisionHash,
    winnerWorker: receipt.selected.workerId,
    verified: lattice.consistent,
    latticeScore: lattice.score,
  });
  const previousStageHash = hashPipelineStage(verMsg);

  console.log('\n─── HCS attestation message (would publish to topic) ───');
  const msg = buildAttestationMessage({
    batchId: batch.id,
    period: batch.period,
    energyDataHash: batch.dataHash,
    decisionHash: receipt.decisionHash,
    winnerWorker: receipt.selected.workerId,
    verified: lattice.consistent,
    previousStageHash,
    watershedId: batch.watershedId,
    retiredCredits: value,
    speciesDelta,
  });
  console.log(`  Type:            ${msg.type}`);
  console.log(`  Watershed:       ${msg.watershedId}`);
  console.log(`  Retired credits: ${msg.retiredCredits}`);
  console.log(`  Species delta:   ${msg.speciesDelta > 0 ? '+' : ''}${msg.speciesDelta}`);
  console.log(`  Verified:        ${msg.verified}`);
  console.log(`\n  Full message type: ${HCS_MESSAGE_TYPE}`);
  console.log(`  HCS topic (testnet): 0.0.9227346`);

  console.log('\n╔══════════════════════════════════════════════════════════════╗');
  console.log('║  PLAN-ONLY: No HBAR spent, no HCS published                 ║');
  console.log('║  To run live:  npm run demo:high-tps-driver                 ║');
  console.log('╚══════════════════════════════════════════════════════════════╝');
}

main().catch((e) => { console.error(e); process.exit(1); });
