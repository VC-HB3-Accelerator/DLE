/**
 * Производные названия для старых компонентов.
 * Все значения строятся только из полей публичной блокчейн-проекции.
 */
export function normalizePublicDle(dle) {
  if (!dle || typeof dle !== 'object') return dle;
  const supportedChains = Array.isArray(dle.supportedChains) ? dle.supportedChains : [];
  return {
    ...dle,
    dleAddress: dle.address || '',
    currentChainId: dle.chainId ?? null,
    okvedCodes: Array.isArray(dle.activityCodes) ? dle.activityCodes : [],
    supportedChainIds: supportedChains.map((network) => Number(network.chainId)),
    networks: supportedChains,
    deployedNetworks: supportedChains,
    totalNetworks: supportedChains.length,
    deployedMultichain: supportedChains.length > 1,
  };
}
