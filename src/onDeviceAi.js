// The AI providers that are a model on the device rather than a service:
// Apple Intelligence (appleIntelligence.js) and Gemini Nano (geminiNano.js).
// What they share is what they lack: no key, no address, no model to choose.
// Whether one can be called is the device's answer, not a setting.

import { APPLE_PROVIDER, appleAvailable, appleOffered } from './appleIntelligence.js';
import { NANO_PROVIDER, nanoAvailable, nanoOffered } from './geminiNano.js';

export const ON_DEVICE_PROVIDERS = Object.freeze([APPLE_PROVIDER, NANO_PROVIDER]);

export const isOnDeviceProvider = (provider) => ON_DEVICE_PROVIDERS.includes(provider);

/** Can this on-device provider be called right now. False for any other provider. */
export function onDeviceAvailable(provider) {
  if (provider === APPLE_PROVIDER) return appleAvailable();
  if (provider === NANO_PROVIDER) return nanoAvailable();
  return false;
}

/** Is this on-device provider worth listing on this device. False for any other provider. */
export function onDeviceOffered(provider) {
  if (provider === APPLE_PROVIDER) return appleOffered();
  if (provider === NANO_PROVIDER) return nanoOffered();
  return false;
}
