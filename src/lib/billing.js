import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';

export const PREMIUM_ENTITLEMENT = 'premium';

const Context = createContext(null);
let purchasesClient;
let configuredKey;

function publicApiKey() {
  if (Platform.OS === 'web') return null;
  if (__DEV__ && process.env.EXPO_PUBLIC_REVENUECAT_TEST_API_KEY) {
    return process.env.EXPO_PUBLIC_REVENUECAT_TEST_API_KEY;
  }
  if (Platform.OS === 'ios') {
    return process.env.EXPO_PUBLIC_REVENUECAT_IOS_API_KEY || null;
  }
  if (Platform.OS === 'android') {
    return process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY || null;
  }
  return null;
}

function getPurchasesClient(key) {
  if (!purchasesClient) {
    const module = require('react-native-purchases');
    purchasesClient = module.default || module;
  }
  if (configuredKey !== key) {
    purchasesClient.configure({ apiKey: key });
    configuredKey = key;
  }
  return purchasesClient;
}

async function loadStoreState() {
  const key = publicApiKey();
  if (!key) {
    return {
      configured: false,
      entitled: false,
      packages: [],
      message: 'Store billing is not configured. No purchase or restore request was sent.',
    };
  }

  try {
    const client = getPurchasesClient(key);
    const [customerInfo, offerings] = await Promise.all([
      client.getCustomerInfo(),
      client.getOfferings(),
    ]);
    return {
      configured: true,
      entitled: Boolean(customerInfo?.entitlements?.active?.[PREMIUM_ENTITLEMENT]),
      packages: offerings?.current?.availablePackages || [],
      message: '',
    };
  } catch (error) {
    return {
      configured: false,
      entitled: false,
      packages: [],
      message: error?.message || 'The store connection is unavailable in this build.',
    };
  }
}

export function SubscriptionProvider({ children }) {
  const [state, setState] = useState({
    loading: true,
    configured: false,
    entitled: false,
    packages: [],
    message: '',
  });

  const refresh = useCallback(async () => {
    const storeState = await loadStoreState();
    setState({ loading: false, ...storeState });
    return storeState;
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) return refresh();
      return null;
    });
    return () => {
      active = false;
    };
  }, [refresh]);

  const purchase = useCallback(
    async (packageToPurchase) => {
      if (!state.configured || !packageToPurchase) {
        return {
          ok: false,
          message: 'No configured store product is available. No charge was made.',
        };
      }
      try {
        const client = getPurchasesClient(publicApiKey());
        await client.purchasePackage(packageToPurchase);
        await refresh();
        return { ok: true, message: 'Purchase complete.' };
      } catch (error) {
        return {
          ok: false,
          message: error?.message || 'The store could not complete this purchase.',
        };
      }
    },
    [refresh, state.configured],
  );

  const restore = useCallback(async () => {
    const key = publicApiKey();
    if (!key) {
      return {
        ok: false,
        message: 'Restore is unavailable until the store account and API key are configured.',
      };
    }
    try {
      const client = getPurchasesClient(key);
      await client.restorePurchases();
      await refresh();
      return { ok: true, message: 'Purchases restored from the active store account.' };
    } catch (error) {
      return {
        ok: false,
        message: error?.message || 'The store could not restore purchases.',
      };
    }
  }, [refresh]);

  const value = useMemo(
    () => ({ ...state, refresh, purchase, restore }),
    [state, refresh, purchase, restore],
  );

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useSubscription() {
  const value = useContext(Context);
  if (!value) {
    throw new Error('useSubscription must be used inside SubscriptionProvider.');
  }
  return value;
}
