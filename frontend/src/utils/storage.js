/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 * 
 * This software is proprietary and confidential.
 * Unauthorized copying, modification, or distribution is prohibited.
 * 
 * For licensing inquiries: info@hb3-accelerator.com
 * Website: https://hb3-accelerator.com
 * GitHub: https://github.com/VC-HB3-Accelerator
 */

export const isLocalStorageAvailable = () => {
  try {
    const test = '__storage_test__';
    window.localStorage.setItem(test, test);
    window.localStorage.removeItem(test);
    return true;
  } catch (e) {
    // console.error('localStorage is not available:', e);
    return false;
  }
};

export const getFromStorage = (key, defaultValue = null) => {
  if (!isLocalStorageAvailable()) return defaultValue;
  try {
    const item = window.localStorage.getItem(key);
    // Пытаемся распарсить JSON, если не получается - возвращаем как есть или defaultValue
    try {
        return item ? JSON.parse(item) : defaultValue;
    } catch (e) {
        return item || defaultValue;
    }
  } catch (e) {
    // console.error(`Error getting ${key} from localStorage:`, e);
    return defaultValue;
  }
};

export const setToStorage = (key, value) => {
  if (!isLocalStorageAvailable()) return false;
  try {
    // Сериализуем объекты и массивы в JSON
    const valueToStore = typeof value === 'object' || Array.isArray(value)
      ? JSON.stringify(value)
      : value;
    window.localStorage.setItem(key, valueToStore);
    return true;
  } catch (e) {
    // console.error(`Error setting ${key} in localStorage:`, e);
    return false;
  }
};

export const removeFromStorage = (key) => {
  if (!isLocalStorageAvailable()) return false;
  try {
    window.localStorage.removeItem(key);
    return true;
  } catch (e) {
    // console.error(`Error removing ${key} from localStorage:`, e);
    return false;
  }
}; 

const sessionStorageAvailable = () => {
  try {
    const test = '__session_storage_test__';
    window.sessionStorage.setItem(test, test);
    window.sessionStorage.removeItem(test);
    return true;
  } catch (_) {
    return false;
  }
};

export const getFromSessionStorage = (key, defaultValue = null) => {
  if (!sessionStorageAvailable()) return defaultValue;
  try {
    const item = window.sessionStorage.getItem(key);
    if (item == null) return defaultValue;
    try {
      return JSON.parse(item);
    } catch (_) {
      return item;
    }
  } catch (_) {
    return defaultValue;
  }
};

export const setToSessionStorage = (key, value) => {
  if (!sessionStorageAvailable()) return false;
  try {
    const valueToStore = typeof value === 'object' ? JSON.stringify(value) : value;
    window.sessionStorage.setItem(key, valueToStore);
    return true;
  } catch (_) {
    return false;
  }
};

export const removeFromSessionStorage = (key) => {
  if (!sessionStorageAvailable()) return false;
  try {
    window.sessionStorage.removeItem(key);
    return true;
  } catch (_) {
    return false;
  }
};