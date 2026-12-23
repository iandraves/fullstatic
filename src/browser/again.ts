/**
 * Try something that needs the network up to four times. Connections break, and a host that is just publishing
 * a new version may miss a file for a moment. "n" counts the tries, from 0.
 */
export async function again<T>(work: (n: number) => Promise<T>, unless: (e: any) => boolean = () => false): Promise<T> {
  for (let n = 0; ; n++) try { return await work(n); } catch (e) {
    if (n === 3 || !navigator.onLine || unless(e)) throw e;
    await new Promise((r) => setTimeout(r, 300 * 4 ** n));
  }
}
/** For the first try and the others: only those go past the HTTP cache. */
export const cache = (n: number): RequestCache => (n ? "reload" : "default");
