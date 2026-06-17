/**
 * Water / Biodiversity Credit — Typed HCS message publisher
 */

import { DomainHcsPublisher, DryRunDomainHcsPublisher, VNX_PIPELINE_VERSION } from 'hedera-vnx-paid-swarm';

export const HCS_MESSAGE_TYPE = 'vnx.water.credit.retired';

export interface WaterBiodiversityHcsMessage {
  type: typeof HCS_MESSAGE_TYPE;
  batchId: string;
  period: string;
  energyDataHash: string;
  decisionHash: string;
  winnerWorker: string;
  verified: boolean;
  timestamp: number;
  version: string;
  stage: 'retirement';
  previousStageHash: string;
  watershedId: string;
  retiredCredits: number;
  speciesDelta: number;
}

export { DomainHcsPublisher as WaterBiodiversityHcsPublisher, DryRunDomainHcsPublisher as DryRunWaterBiodiversityHcsPublisher };

export function buildAttestationMessage(params: {
  batchId: string;
  period: string;
  energyDataHash: string;
  decisionHash: string;
  winnerWorker: string;
  verified: boolean;
  previousStageHash: string;
  watershedId: string;
  retiredCredits: number;
  speciesDelta: number;
}): WaterBiodiversityHcsMessage {
  return {
    type: HCS_MESSAGE_TYPE,
    ...params,
    stage: 'retirement',
    timestamp: Date.now(),
    version: VNX_PIPELINE_VERSION,
  };
}