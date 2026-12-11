import { ethers } from 'ethers';
import {
  createProposal,
  switchToVotingNetwork,
} from '@/utils/dle-contract';

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    return Object.keys(value).sort().reduce((result, key) => {
      if (value[key] !== undefined) result[key] = stableValue(value[key]);
      return result;
    }, {});
  }
  return value;
}

export function canonicalGovernancePayload(payload) {
  return JSON.stringify(stableValue(payload));
}

export async function createGovernanceActionProposal(challenge) {
  const config = challenge?.governance;
  const payload = challenge?.publicPayload;
  if (!challenge?.actionId || !challenge?.payloadHash || !config?.dleAddress || !payload) {
    throw new Error('Системная служба не вернула полные данные решения');
  }

  const canonical = canonicalGovernancePayload(payload);
  const calculatedHash = ethers.keccak256(ethers.toUtf8Bytes(canonical));
  if (calculatedHash.toLowerCase() !== challenge.payloadHash.toLowerCase()) {
    throw new Error('Данные системной команды были изменены по пути к кошельку');
  }

  const chainId = Number(config.chainId);
  const switched = await switchToVotingNetwork(chainId);
  if (!switched) {
    throw new Error(`Не удалось переключить кошелёк на сеть ${chainId}`);
  }

  const iface = new ethers.Interface([
    'function offchainAction(bytes32,string,bytes32)',
  ]);
  const operation = iface.encodeFunctionData('offchainAction', [
    challenge.actionId,
    'custom',
    challenge.payloadHash,
  ]);
  const description = [
    challenge.title || 'Системное действие',
    '',
    'Точные открытые данные действия:',
    canonical,
  ].join('\n');
  if (challenge.description !== description) {
    throw new Error('Описание системной команды было изменено по пути к кошельку');
  }

  return createProposal(config.dleAddress, {
    description,
    duration: 3600,
    operation,
    targetChains: [chainId],
    timelockDelay: 0,
  });
}

