// The source checkout being qualified owns the oracle identity; a CLI flag or
// release manifest is an assertion against this marker, not an override.
import { fileURLToPath } from 'node:url';
import { readUpstreamPin } from '../../tools/lib/upstream-pin.mjs';
export const activePin = Object.freeze(readUpstreamPin(fileURLToPath(new URL('../../', import.meta.url))));
