/** Arduino CLI representation: vendor:architecture:board[:key=value,key=value]. */
export const MAX_FQBN_LENGTH = 2048;

export function boardId(fqbn) {
  return fqbn.split(':', 3).join(':');
}

export function boardOptions(fqbn) {
  const options = fqbn.split(':')[3];
  return new Map(options ? options.split(',').map((item) => item.split('=')) : []);
}

export function checkFqbn(fqbn) {
  if (typeof fqbn !== 'string' || fqbn.length > MAX_FQBN_LENGTH
      || !/^\w[\w.-]*:[\w.-]+:[\w.-]+(?::[\w.-]+=[\w.+-]+(?:,[\w.-]+=[\w.+-]+)*)?$/.test(fqbn)) {
    throw new Error('Choose a valid Arduino board and board options.');
  }
}

export function withBoardOption(fqbn, key, value) {
  const values = boardOptions(fqbn);
  if (value) values.set(key, value);
  else values.delete(key);
  const options = Array.from(values, ([k, v]) => `${k}=${v}`).join(',');
  const next = boardId(fqbn) + (options ? `:${options}` : '');
  checkFqbn(next);
  return next;
}
