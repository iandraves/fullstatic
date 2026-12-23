import gzip, hashlib, json, time, random
def timed(fn):
    best = 1e9
    for _ in range(2):
        t = time.perf_counter(); fn(); best = min(best, time.perf_counter() - t)
    return best * 1000
def loop():
    s = 0
    for i in range(1_000_000): s += i * i
random.seed(1)
nums = [random.random() for _ in range(200_000)]
data = json.dumps(nums).encode()
print(json.dumps({"python loop": timed(loop), "python sort": timed(lambda: sorted(nums)), "json parse": timed(lambda: json.loads(data)), "gzip": timed(lambda: gzip.compress(data, 6)), "sha256": timed(lambda: hashlib.sha256(data * 4).digest())}))
