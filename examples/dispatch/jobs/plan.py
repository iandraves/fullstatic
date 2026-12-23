"""Decides which van brings which parcel, in which order. Reads and writes JSON."""
import json, sys

def far(a, b):
    return abs(a[0] - b[0]) + abs(a[1] - b[1]) if b else 0

city = json.load(sys.stdin)
routes = [[van[:2]] for van in city["vans"]]
length = [0] * len(routes)

# Every place goes where it is the smallest detour, and rather to a van with little to do.
for place in sorted({(p["x"], p["y"]) for p in city["parcels"]}):
    options = []
    for van, route in enumerate(routes):
        for i, (a, b) in enumerate(zip(route, route[1:] + [None])):
            detour = far(a, place) + far(place, b) - far(a, b)
            options.append((length[van] + 2 * detour, detour, van, i + 1))
    _, detour, van, i = min(options)
    routes[van].insert(i, place)
    length[van] += detour

# Turn parts of a route around for as long as that makes it shorter.
for route in routes:
    better = True
    while better:
        better = False
        for i in range(1, len(route) - 1):
            for k in range(i + 1, len(route)):
                a, b, c, d = route[i - 1], route[i], route[k], (route + [None])[k + 1]
                if far(a, c) + far(b, d) < far(a, b) + far(c, d):
                    route[i:k + 1] = route[i:k + 1][::-1]
                    better = True

print(json.dumps([route[1:] for route in routes]))
