# Model specification: continuous-quota queueing network, version 1

This describes what the engine computes. The metric definitions and the workload are in
[contracts/SEMANTICS.md](../contracts/SEMANTICS.md), which [InfraForge 1.0.0](https://github.com/duc256/infraforge/blob/v1.0.0/contracts/SEMANTICS.md) shares.

## Resources

Work is measured in CPU microseconds at one full logical CPU. A CPU with a limit of *m* millicores has
quota *q* = *m*/1000 and *c* = ⌈*q*⌉ first-in, first-out slots, each working at rate *q*/*c*. A visit that needs *d*
CPU microseconds holds one slot for

> max(1, ⌈*d* · *c* / *q*⌉) microseconds

So a 250m limit gives one slot at a quarter of full speed. This approximates a limit; it is not how Linux
enforces one, which is to stop the container for the rest of each period.

A replica's database connections are a separate gate. A request holds one connection from before its query until
the database's answer is back, including any time it waits for the database CPU.

The load balancer always has 250m of CPU, as the shared contract requires.

## Route of a request

1. Link from the user to the load balancer
2. Load balancer CPU, incoming part, then round-robin choice of a replica
3. Internal link, then API CPU before the query
4. Wait for a database connection
5. Internal link, database CPU, internal link; the connection is released
6. API CPU after the query, then internal link
7. Load balancer CPU, outgoing part, then the link to the user

Both load balancer parts share one CPU, and so do both API parts of a replica. Links only delay; they are never full. No CPU
is held while waiting for something further along.

## Random numbers

Every user has its own stream for products and one more for each CPU stage, all from fixed seeds. Changing service
times therefore never changes which products are requested. A stage's demand is either its mean, or drawn from an exponential
distribution with that mean: −mean · ln(1 − *u*).

## Time and events

Virtual time is a whole number of microseconds. Events at the same time are ordered by kind (timeouts, then
progress, then new requests), and after that by when they were scheduled. A request that would finish exactly
at its deadline has timed out.

A timeout ends the request at once: it leaves its queue and frees whatever it holds. Real servers often finish
such work anyway, so the model is optimistic there.

## Results

- **Modeled busy** is the average share of slots in use during the measured window. It is not measured CPU use.
- **Mean queue** is the average number of requests waiting during that window.
- **Likely bottleneck** is a resource at least 85% busy with a mean queue of at least 1. There can be several or none.

## Supplied profiles

`models/illustrative.json` holds assumed values, not fitted to any measurement. `models/i5-13500-public-v1.json` was partly fitted to runs on one
computer. How both did against real runs is in [the case study](CASE-STUDY.md).

## How it is checked

- Single-server queues are simulated and compared with exact M/M/1 results at 50% and 80% load (`npm run test:oracle`).
- Unit tests check hand-calculated schedules, conservation of requests, exact repeatability and limits (`npm test`).

These show that the engine solves the model correctly. They do not show that the model matches a real system.
