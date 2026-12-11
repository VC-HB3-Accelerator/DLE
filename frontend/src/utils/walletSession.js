import { unref } from 'vue';
import eventBus from './eventBus';
import { checkTokenBalance, switchToVotingNetwork } from './dle-contract';
import { i18n } from '@/locales/index.js';

/**
 * Запрашивает полное подключение кошелька через действующий SIWE-поток приложения.
 * Возвращает false, если пользователь отменил подключение или подпись.
 */
export async function ensureWalletSession(isAuthenticated) {
  if (unref(isAuthenticated) && window.ethereum) {
    const accounts = await window.ethereum.request({ method: 'eth_accounts' });
    if (accounts?.[0]) return true;
  }

  return new Promise((resolve) => {
    eventBus.emit('request-wallet-auth', {
      complete: (success) => resolve(Boolean(success)),
    });
  });
}

/**
 * Подключает кошелёк и проверяет актуальный баланс токенов конкретной DLE.
 * Проверка выполняется перед действием и не использует аналитический кэш.
 */
export async function ensureDleHolderSession(isAuthenticated, dleAddress, chainId = null) {
  if (!await ensureWalletSession(isAuthenticated)) {
    throw new Error(i18n.global.t('smartcontracts.createProposal.authRequiredHint'));
  }
  const accounts = await window.ethereum?.request({ method: 'eth_accounts' });
  const account = accounts?.[0];
  if (!account) {
    throw new Error(i18n.global.t('smartcontracts.proposals.composableErrors.metamaskNotFound'));
  }
  if (Number.isFinite(Number(unref(chainId))) && Number(unref(chainId)) > 0) {
    const switched = await switchToVotingNetwork(Number(unref(chainId)));
    if (!switched) {
      throw new Error(i18n.global.t('smartcontracts.proposals.composableErrors.networkSwitchFailed', {
        networkName: String(unref(chainId)),
        chainId: Number(unref(chainId)),
      }));
    }
  }
  const balance = await checkTokenBalance(unref(dleAddress), account);
  if (!balance.hasTokens) {
    throw new Error(i18n.global.t('smartcontracts.proposals.composableErrors.noTokensForVoting'));
  }
  return account;
}
