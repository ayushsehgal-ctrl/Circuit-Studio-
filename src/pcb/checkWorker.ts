import type { Board } from './board';
import { checkBoard } from './drc';

self.onmessage = (event: MessageEvent<Board>) => {
  self.postMessage(checkBoard(event.data));
};
