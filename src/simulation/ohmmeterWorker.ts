/// <reference lib="webworker" />
import { passiveResistance } from './probes';

// The ohmmeter works while the transient worker is stopped. Large passive
// networks should not block the canvas or a subsequent change of probes.
self.onmessage = ({ data }: MessageEvent<Parameters<typeof passiveResistance>>) => {
  self.postMessage(passiveResistance(...data));
};
