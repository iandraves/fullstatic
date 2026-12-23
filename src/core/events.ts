type Filter = (topic: string, data: any) => boolean | Promise<boolean>;
interface Subscriber {
  topics: Set<string>;
  send: (text: string) => void;
  end: () => void;
  filter?: Filter;
  onClose?: () => void;
  /** Events that wait for an async filter, in order. */
  queue?: Promise<void>;
}

/** Topics that the server publishes to and pages subscribe to, over Server-Sent Events. */
export class Events {
  #subs = new Set<Subscriber>();
  #beat: any;

  /** Send an event to every subscriber whose filter allows it. Returns how many subscribers were asked. */
  publish(topic: string, data: unknown = null): number {
    let n = 0;
    const text = `event: ${topic}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const s of this.#subs) {
      if (!s.topics.has(topic) && !s.topics.has("*")) continue;
      n++;
      if (!s.filter && !s.queue) { s.send(text); continue; }
      // Only a filter that says true lets an event through. One that throws does not.
      let verdict: unknown = true;
      try { if (s.filter) verdict = s.filter(topic, data); } catch (e) { console.error("subscribe filter:", e); continue; }
      if (typeof (verdict as any)?.then !== "function" && !s.queue) { if (verdict === true) s.send(text); continue; }
      const mine: Promise<void> = (s.queue ?? Promise.resolve()).then(async () => {
        try { if (await verdict === true) s.send(text); } catch (e) { console.error("subscribe filter:", e); }
        if (s.queue === mine) s.queue = undefined;
      });
      s.queue = mine;
    }
    return n;
  }

  /** A streaming response with every later event of these topics. */
  subscribe(topics: string | string[], opts: { filter?: Filter; onClose?: () => void } = {}): Response {
    const enc = new TextEncoder();
    let sub: Subscriber;
    const body = new ReadableStream<Uint8Array>({
      start: (c) => {
        const send = (t: string) => { try { c.enqueue(enc.encode(t)); } catch { this.#drop(sub); } };
        sub = { topics: new Set([topics].flat()), filter: opts.filter, send, end: () => { try {
          c.close();
        } catch { /* gone already */ } }, onClose: opts.onClose };
        this.#subs.add(sub);
        send("retry: 250\n: ready\n\n");
        // Keeps the stream, and the service worker that carries it, from being taken for idle.
        this.#beat ??= setInterval(() => { for (const s of this.#subs) s.send(": \n\n"); }, 10_000);
      },
      cancel: () => this.#drop(sub),
    });
    return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
  }
  get size() { return this.#subs.size; }

  /** End every stream. */
  close() { for (const s of [...this.#subs]) { s.end(); this.#drop(s); } }
  #drop(sub: Subscriber) {
    if (!this.#subs.delete(sub)) return;
    sub.onClose?.();
    if (!this.#subs.size) { clearInterval(this.#beat); this.#beat = undefined; }
  }
}

/** Read a Server-Sent Events response, one event at a time. */
export async function* readEvents(res: Response): AsyncGenerator<{ topic: string; data: any }> {
  let rest = "";
  const dec = new TextDecoder();
  for await (const c of res.body as any) {
    const parts = (rest + dec.decode(c, { stream: true })).split("\n\n");
    rest = parts.pop()!;
    for (const p of parts) {
      const topic = /^event: (.*)$/m.exec(p)?.[1], data = /^data: (.*)$/m.exec(p)?.[1];
      if (topic && data !== undefined) yield { topic, data: JSON.parse(data) };
    }
  }
}
