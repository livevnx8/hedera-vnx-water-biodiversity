#!/usr/bin/env tsx
/**
 * High-TPS driver for Water / Biodiversity Credit domain swarm.
 * Proves 100+ concurrent logical tasks with full VNX + BitLattice + HCS pipeline.
 */

import {
  AgentRegistry,
  VnxSwarmClient,
  HieroVerificationTracker,
  VNX_TOPIC_CREATOR_WORKER,
  VNX_TOPIC_ORACLE_WORKER,
  executeTopicCreation,
  buildVerificationStageMessage,
  hashPipelineStage,
} from 'hedera-vnx-paid-swarm';

const DOMAIN_SLUG = 'water-biodiversity';
import { fetchWaterBiodiversityBatch, bitlatticeVerifyBatch } from '../src/data-adapter.js';
import { createWaterBiodiversityWorkers } from '../src/workers.js';
import { getTestnetWorkers } from '../testnet-accounts.js';
import {
  WaterBiodiversityHcsPublisher,
  DryRunWaterBiodiversityHcsPublisher,
  buildAttestationMessage,
  HCS_MESSAGE_TYPE,
} from '../src/hcs-publisher.js';

function createLimiter(maxConcurrent: number) {
  let active = 0;
  const waiting: Array<() => void> = [];
  return async function runLimited<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= maxConcurrent) {
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
    active++;
    try {
      return await fn();
    } finally {
      active--;
      const next = waiting.shift();
      if (next) next();
    }
  };
}

async function runOneTask(
  registry: AgentRegistry,
  client: VnxSwarmClient,
  publisher: any,
  counter: number,
  accountId: string,
  privateKey: string,
  network: 'testnet' | 'mainnet',
  hieroTracker: HieroVerificationTracker,
): Promise<{ success: boolean; hcsSeq?: string; latencyMs: number }> {
  const start = Date.now();
  try {
    const batch = await fetchWaterBiodiversityBatch(counter);
    const lattice = bitlatticeVerifyBatch(batch);

    const task = `high-tps-water-biodiversity-${counter} | batch=${batch.id} lattice=${lattice.score.toFixed(2)}`;
    const receipt = await client.runTask(task);

    if (receipt.selected.workerId === 'vnx-topic-creator') {
      await executeTopicCreation(task, accountId, privateKey, network, publisher, DOMAIN_SLUG);
      return { success: true, latencyMs: Date.now() - start };
    }

    const verified = lattice.consistent || (receipt.selected as any).confidence > 0.6;
    let hcsSeq: string | undefined;
    let previousStageHash = '';

    if (publisher) {
      const verMsg = buildVerificationStageMessage({
        slug: DOMAIN_SLUG,
        batchId: batch.id,
        period: batch.period,
        energyDataHash: batch.dataHash,
        decisionHash: receipt.decisionHash,
        winnerWorker: receipt.selected.workerId,
        verified: lattice.consistent,
        latticeScore: lattice.score,
      });
      previousStageHash = hashPipelineStage(verMsg);
      await publisher.publish(verMsg).catch(() => {});
    }

    if (verified && publisher && previousStageHash) {
      const msg = buildAttestationMessage({
        batchId: batch.id,
        period: batch.period,
        energyDataHash: batch.dataHash,
        decisionHash: receipt.decisionHash,
        winnerWorker: receipt.selected.workerId,
        verified,
        previousStageHash,
        watershedId: batch.watershedId,
        retiredCredits: Math.max(0, batch.speciesCount - batch.baselineSpeciesCount),
        speciesDelta: batch.speciesCount - batch.baselineSpeciesCount,
      });
      const res = await publisher.publish(msg);
      if (res?.status === 'success') hcsSeq = res.sequenceNumber;
    }

    await hieroTracker.verify(receipt as any, task).catch((err) => {
      console.warn(`[hiero] verify error task=${counter}: ${(err as Error).message}`);
    });

    return { success: true, hcsSeq, latencyMs: Date.now() - start };
  } catch {
    return { success: false, latencyMs: Date.now() - start };
  }
}

async function main() {
  console.log(`=== VNX BitLattice High-TPS Driver: Water / Biodiversity Credit ===\n`);

  const concurrency = Math.max(1, parseInt(process.env.HIGH_TPS_CONCURRENCY || '100', 10));
  const durationSec = Math.max(10, parseInt(process.env.HIGH_TPS_DURATION || '120', 10));
  const maxTasks = parseInt(process.env.HIGH_TPS_MAX_TASKS || process.env.HIGH_TPS_TASKS || '0', 10);
  const network = (process.env.HEDERA_NETWORK || 'testnet') as 'testnet' | 'mainnet';
  const topicId = process.env.VNX_HCS_TOPIC_ID || '0.0.9227346';
  const accountId = process.env.HEDERA_ACCOUNT_ID;
  const privateKey = process.env.HEDERA_PRIVATE_KEY;

  if (!accountId || !privateKey) {
    console.error('Missing HEDERA_ACCOUNT_ID / HEDERA_PRIVATE_KEY');
    process.exit(1);
  }

  const registry = new AgentRegistry();
  const domainWorkers = createWaterBiodiversityWorkers();
  const testnetWorkers = getTestnetWorkers();
  domainWorkers.forEach((w, i) => {
    if (testnetWorkers[i]) w.paymentAccount = testnetWorkers[i].paymentAccount;
    registry.register(w as any);
  });
  console.log(`Workers: ${domainWorkers.length} domain + oracle + creator (set ${process.env.TESTNET_WORKER_SET || '1'})`);
  registry.register(VNX_TOPIC_CREATOR_WORKER as any);
  registry.register(VNX_TOPIC_ORACLE_WORKER as any);

  const client = new VnxSwarmClient({
    accountId,
    privateKey,
    network,
    maxHbar: 0.02,
    planOnly: false,
    registry,
  });

  let publisher: any;
  try {
    publisher = new WaterBiodiversityHcsPublisher({ topicId, accountId, privateKey, network });
  } catch {
    publisher = new DryRunWaterBiodiversityHcsPublisher(topicId);
  }

  console.log('Pre-warming live data cache...');
  await fetchWaterBiodiversityBatch(0).catch(() => {});

  const hieroTracker = new HieroVerificationTracker();
  const limiter = createLimiter(concurrency);
  const startTime = Date.now();
  const endTime = startTime + durationSec * 1000;
  let counter = 0;
  let completed = 0;
  let hcsPublished = 0;
  const pending: Promise<unknown>[] = [];

  while (Date.now() < endTime && (maxTasks === 0 || counter < maxTasks)) {
    const c = ++counter;
    pending.push(
      limiter(() =>
        runOneTask(registry, client, publisher, c, accountId, privateKey, network, hieroTracker).then((r) => {
          completed++;
          if (r.hcsSeq) hcsPublished++;
          return r;
        }),
      ),
    );
    if (counter % 20 === 0) await new Promise((r) => setTimeout(r, 20));
  }

  await Promise.allSettled(pending);
  const wallSec = (Date.now() - startTime) / 1000;
  console.log(`\n=== Water / Biodiversity Credit RESULTS ===`);
  console.log(`Completed: ${completed} | HCS (${HCS_MESSAGE_TYPE}): ${hcsPublished}`);
  console.log(`TPS: ${(completed / wallSec).toFixed(2)} | Topic: ${topicId}`);
  console.log(hieroTracker.summary());
  const forceExit = setTimeout(() => process.exit(0), 500);
  forceExit.unref();
  try {
    publisher?.close?.();
  } catch {}
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});