/*
 * Libre WebUI
 * Copyright (C) 2025 Kroonen AI, Inc.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at:
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { createJSONStorage, type StateStorage } from 'zustand/middleware';

const memoryStorage = new Map<string, string>();

const resolveLocalStorage = (): Storage | null => {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) {
      return null;
    }
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

/**
 * StateStorage wrapper that uses localStorage when available and falls back to
 * in-memory state when a restricted browser/iframe context denies storage
 * access (e.g. SecurityError in third-party iframes).
 */
const safeStateStorage: StateStorage = {
  getItem: name => {
    const store = resolveLocalStorage();
    if (store) {
      try {
        return store.getItem(name);
      } catch {
        // Fall through to in-memory fallback.
      }
    }
    return memoryStorage.get(name) ?? null;
  },
  setItem: (name, value) => {
    const store = resolveLocalStorage();
    if (store) {
      try {
        store.setItem(name, value);
        return;
      } catch {
        // Fall through to in-memory fallback.
      }
    }
    memoryStorage.set(name, value);
  },
  removeItem: name => {
    const store = resolveLocalStorage();
    if (store) {
      try {
        store.removeItem(name);
      } catch {
        // Fall through to in-memory fallback.
      }
    }
    memoryStorage.delete(name);
  },
};

export const createSafeJSONStorage = () =>
  createJSONStorage(() => safeStateStorage);
