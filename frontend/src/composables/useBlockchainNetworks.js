import { ref, computed } from 'vue';
import axios from 'axios';
import { i18n } from '@/locales/index.js';

const t = (key, params) => i18n.global.t(key, params);

/**
 * Composable для работы с сетями блокчейн
 * Предоставляет списки доступных сетей, URL RPC и функции для работы с ними
 */
export default function useBlockchainNetworks() {
  // Список сетей, получаемый с бэкенда
  const networks = ref([]);
  const loadingNetworks = ref(false);

  // Загрузка сетей с бэкенда
  const fetchNetworks = async () => {
    loadingNetworks.value = true;
    try {
      const { data } = await axios.get('/settings/rpc');
      const networksArr = data.data || [];
      // Несколько RPC на одну сеть — в списке сетей одна строка на network_id (первая по порядку БД)
      const seenNetworkIds = new Set();
      const uniqueNetworks = networksArr.filter((n) => {
        const key = String(n.network_id || '');
        if (seenNetworkIds.has(key)) return false;
        seenNetworkIds.add(key);
        return true;
      });
      networks.value = uniqueNetworks.map(n => ({
        value: n.network_id,
        label: n.network_id, // Можно заменить на красивое имя, если появится
        url: n.rpc_url
      }));
    } catch (e) {
      networks.value = [];
    } finally {
      loadingNetworks.value = false;
    }
  };

  const networkGroups = computed(() => [
    {
      label: t('blockchainNetworks.mainNetworks'),
      options: [
        { value: 'ethereum', label: 'Ethereum Mainnet', chainId: 1 },
        { value: 'bsc', label: 'Binance Smart Chain', chainId: 56 },
        { value: 'polygon', label: 'Polygon', chainId: 137 },
        { value: 'arbitrum', label: 'Arbitrum One', chainId: 42161 },
        { value: 'optimism', label: 'Optimism', chainId: 10 },
        { value: 'avalanche', label: 'Avalanche C-Chain', chainId: 43114 },
        { value: 'gnosis', label: 'Gnosis Chain (xDai)', chainId: 100 },
        { value: 'celo', label: 'Celo', chainId: 42220 },
        { value: 'fantom', label: 'Fantom Opera', chainId: 250 },
        { value: 'harmony', label: 'Harmony', chainId: 1666600000 },
        { value: 'metis', label: 'Metis Andromeda', chainId: 1088 },
        { value: 'aurora', label: 'Aurora', chainId: 1313161554 },
        { value: 'cronos', label: 'Cronos', chainId: 25 }
      ]
    },
    {
      label: t('blockchainNetworks.testNetworks'),
      options: [
        { value: 'sepolia', label: 'Sepolia (Ethereum testnet)', chainId: 11155111 },
        { value: 'goerli', label: 'Goerli (Ethereum testnet)', chainId: 5 },
        { value: 'holesky', label: 'Holesky (Ethereum testnet)', chainId: 17000 },
        { value: 'bsc-testnet', label: 'BSC Testnet', chainId: 97 },
        { value: 'mumbai', label: 'Mumbai (Polygon testnet)', chainId: 80001 },
        { value: 'polygon-amoy', label: 'Polygon Amoy (testnet)', chainId: 80002 },
        { value: 'arbitrum-goerli', label: 'Arbitrum Goerli', chainId: 421613 },
        { value: 'arbitrum-sepolia', label: 'Arbitrum Sepolia', chainId: 421614 },
        { value: 'optimism-goerli', label: 'Optimism Goerli', chainId: 420 },
        { value: 'fantom-testnet', label: 'Fantom Testnet', chainId: 4002 },
        { value: 'base-sepolia', label: 'Base Sepolia Testnet', chainId: 84532 }
      ]
    },
    {
      label: t('blockchainNetworks.localNetworks'),
      options: [
        { value: 'localhost', label: 'Localhost (Hardhat)', chainId: 31337 },
        { value: 'ganache', label: 'Ganache', chainId: 1337 }
      ]
    },
    {
      label: t('blockchainNetworks.other'),
      options: [
        { value: 'custom', label: t('blockchainNetworks.customNetwork'), chainId: null }
      ]
    }
  ]);
  
  // Создаем плоский список всех сетей для удобного использования в компонентах
  const networksComputed = computed(() => {
    return networkGroups.value.flatMap(group => group.options);
  });

  // Объект для хранения выбранной сети и пользовательских значений
  const networkEntry = ref({
    networkId: '',
    rpcUrl: '',
    customNetworkId: '',
    customChainId: null
  });

  // Функция для получения chainId по networkId
  const getChainIdByNetworkId = (networkId) => {
    for (const group of networkGroups.value) {
      const option = group.options.find(opt => opt.value === networkId);
      if (option) {
        return option.chainId;
      }
    }
    return null;
  };

  // Функция для добавления новой конфигурации сети
  const validateAndPrepareNetworkConfig = () => {
    let networkId = networkEntry.value.networkId;
    const rpcUrl = networkEntry.value.rpcUrl.trim();
    
    // Если выбрана опция "custom", используем пользовательский ID
    if (networkId === 'custom') {
      networkId = networkEntry.value.customNetworkId.trim();
      if (!networkId) {
        return { valid: false, error: t('blockchainNetworks.errors.customNetworkIdRequired') };
      }
    }
    
    if (!networkId || !rpcUrl) {
      return { valid: false, error: t('blockchainNetworks.errors.networkIdAndRpcRequired') };
    }
    
    // Определяем chainId
    let chainId = getChainIdByNetworkId(networkId);
    if (!chainId && networkId === networkEntry.value.customNetworkId) {
      chainId = networkEntry.value.customChainId;
    }
    
    return { 
      valid: true, 
      networkConfig: { 
        networkId, 
        rpcUrl,
        chainId 
      } 
    };
  };

  // Функция сброса формы
  const resetNetworkEntry = () => {
    networkEntry.value.networkId = '';
    networkEntry.value.rpcUrl = '';
    networkEntry.value.customNetworkId = '';
    networkEntry.value.customChainId = null;
  };

  // Функция получения списка всех доступных сетей в плоском формате
  const getAllNetworks = () => {
    return networksComputed.value;
  };

  // Функция получения метаданных сети по ID
  const getNetworkMetadata = (networkId) => {
    return networksComputed.value.find(network => network.value === networkId) || null;
  };

  // Состояние для тестирования RPC
  const testingRpc = ref(false);
  const testingRpcId = ref('');

  // Функция для тестирования RPC-соединения
  const testRpcConnection = async (networkId, rpcUrl) => {
    testingRpc.value = true;
    testingRpcId.value = networkId;
    
    try {
      // Формируем запрос на бэкенд для проверки RPC
      const expectedChainId = getChainIdByNetworkId(networkId);
      const response = await axios.post('/settings/rpc-test', { 
        networkId,
        rpcUrl,
        ...(Number(expectedChainId) > 0 ? { expectedChainId: Number(expectedChainId) } : {}),
      });
      
      if (response.data && response.data.success) {
        return {
          success: true,
          message: t('blockchainNetworks.rpcConnectionSuccess', {
            networkId,
            blockNumber: response.data.blockNumber
          }),
          blockNumber: response.data.blockNumber
        };
      } else {
        return {
          success: false,
          error: response.data?.error || t('blockchainNetworks.errors.connectionFailed')
        };
      }
    } catch (error) {
      console.error('[useBlockchainNetworks] Ошибка при тестировании RPC:', error);
      return {
        success: false,
        error: error.response?.data?.error || error.message || t('common.unknownError')
      };
    } finally {
      testingRpc.value = false;
      testingRpcId.value = '';
    }
  };

  return {
    networks,
    fetchNetworks,
    loadingNetworks,
    // Данные
    networkGroups,
    networkEntry,
    testingRpc,
    testingRpcId,
    networksComputed, // Экспортируем плоский список сетей
    
    // Методы
    getChainIdByNetworkId,
    validateAndPrepareNetworkConfig,
    resetNetworkEntry,
    getAllNetworks,
    getNetworkMetadata,
    testRpcConnection
  };
} 