/** Menjalankan paling banyak `max` tugas bersamaan. Yang lain menunggu giliran. */
export function createLimiter(max: number) {
  let free = max;
  const waiting: (() => void)[] = [];

  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (free > 0) free--;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };
}
