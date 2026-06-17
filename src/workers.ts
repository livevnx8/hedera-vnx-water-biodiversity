/**
 * Water / Biodiversity Credit — BitLattice Verification Workers (3–5 agents)
 */

import { WaterBiodiversityBatch } from './data-adapter.js';
import { bitlatticeVerifyBatch, computeDomainValue, validateBatch } from './data-adapter.js';

const SPECIALTY_KEYWORDS: Record<string, string[]> = {
  'sensor-prover': ['sensor', 'telemetry', 'hash', 'source', 'prove'],
  'hydrology-lattice': ['hydrology', 'flow', 'recharge', 'water', 'lattice'],
  'biodiversity-audit': ['biodiversity', 'species', 'baseline', 'delta', 'audit'],
  'credit-policy': ['credit', 'eligibility', 'retirement', 'policy', 'offset'],
};

export interface WorkerResult {
  workerId: string;
  name: string;
  specialty: string;
  recommendation: string;
  confidence: number;
  priceHbar: number;
  paymentAccount: string;
  evidence: string;
}

export class VnxWorkerAgent {
  constructor(
    public id: string,
    public name: string,
    public specialty: string,
    public priceHbar: number,
    public paymentAccount: string,
    private responseTemplate: string,
  ) {}

  private computeConfidence(task: string): number {
    const lower = task.toLowerCase();
    const keywords = SPECIALTY_KEYWORDS[this.specialty] || [];
    let matches = 0;
    for (const kw of keywords) {
      if (lower.includes(kw)) matches++;
    }
    return Math.min(0.96, 0.55 + matches * 0.09);
  }

  execute(task: string, batch?: WaterBiodiversityBatch): WorkerResult {
    const confidence = this.computeConfidence(task);
    let evidence = `Keyword match: ${this.specialty} | conf=${confidence.toFixed(3)}`;

    if (batch && validateBatch(batch).ok) {
      const lattice = bitlatticeVerifyBatch(batch);
      const { value, calcMethod } = computeDomainValue(batch);
      if (this.specialty === 'sensor-prover') {
        evidence = `BitLattice sensor ${batch.sensorBatchId} watershed=${batch.watershedId} hash ${batch.dataHash.slice(0, 12)}... score=${lattice.score.toFixed(2)}`;
      } else if (this.specialty === 'hydrology-lattice') {
        evidence = `Flow=${batch.flowRateCfs}cfs recharge=${batch.rechargeMetric} consistent=${lattice.consistent} violations=${lattice.violations.length}`;
      } else if (this.specialty === 'biodiversity-audit') {
        const delta = batch.speciesCount - batch.baselineSpeciesCount;
        evidence = `Species=${batch.speciesCount} vs baseline=${batch.baselineSpeciesCount} (delta=${delta > 0 ? '+' : ''}${delta}). ${lattice.consistent ? 'HEALTHY' : 'DEGRADED'}`;
      } else if (this.specialty === 'credit-policy') {
        evidence = `Credit gate: ${lattice.consistent ? 'APPROVED' : 'REJECTED'} value=${value} credits. ${calcMethod}`;
      } else {
        evidence = `${lattice.evidence} value=${value} (${calcMethod})`;
      }
    }

    return {
      workerId: this.id,
      name: this.name,
      specialty: this.specialty,
      recommendation: this.responseTemplate,
      confidence,
      priceHbar: this.priceHbar,
      paymentAccount: this.paymentAccount,
      evidence,
    };
  }
}

/** Register BitLattice workers for AgentRegistry */
export function createWaterBiodiversityWorkers(): Array<{
  id: string;
  name: string;
  specialty: string;
  priceHbar: number;
  paymentAccount: string;
  metadata?: Record<string, unknown>;
}> {
  return [
    {
      id: 'bitlattice-sensor-prover',
      name: 'BitLattice-SensorProver',
      specialty: 'sensor-prover',
      priceHbar: 0.006,
      paymentAccount: '0.0.10294360',
      metadata: { evidence: 'Raw telemetry hash + source consistency verified.' },
    },
    {
      id: 'hydrology-lattice',
      name: 'Hydrology-Lattice',
      specialty: 'hydrology-lattice',
      priceHbar: 0.005,
      paymentAccount: '0.0.10294361',
      metadata: { evidence: 'Flow rate / recharge metric bounds check passed.' },
    },
    {
      id: 'biodiversity-auditor',
      name: 'Biodiversity-Auditor',
      specialty: 'biodiversity-audit',
      priceHbar: 0.004,
      paymentAccount: '0.0.10294362',
      metadata: { evidence: 'Species count delta vs baseline validated.' },
    },
    {
      id: 'credit-policy-gate',
      name: 'Credit-PolicyGate',
      specialty: 'credit-policy',
      priceHbar: 0.004,
      paymentAccount: '0.0.10294363',
      metadata: { evidence: 'Eligibility + retirement quantity policy gate passed.' },
    }
  ];
}