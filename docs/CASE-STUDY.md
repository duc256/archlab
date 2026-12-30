# Case study: can a simulation predict a real service?

## Short answer

Partly. In the four cases tested, ArchLab pointed to the right bottleneck and was within 3% on throughput under moderate load. It did not
predict latency well. **Both model profiles met only 2 of 12 accuracy targets.** Calibration improved some errors and made others worse.

## What was compared

**The real system** was a small product catalog, run by [InfraForge](https://github.com/duc256/infraforge) on one Windows 11 computer (Core i5-13500, Docker Desktop): a load balancer, one
or three API replicas, and PostgreSQL.

**The simulation** was ArchLab, which follows each request through queues for the same components, with two profiles:

- **Illustrative:** every value is assumed.
- **Partially calibrated:** CPU totals and one network delay were fitted to earlier runs. The rest is assumed.

| Case | Users | Pause between requests | API replicas |
| --- | ---: | ---: | ---: |
| A1 | 75 | 100 ms | 1 |
| A3 | 75 | 100 ms | 3 |
| B1 | 150 | 50 ms | 1 |
| B3 | 150 | 50 ms | 3 |

A is a moderate load and B a heavy one.

## How the test was kept fair

**Calibration and evaluation used different runs.** The calibrated profile was fitted to ten runs with one replica and 50 or 100 users. None of the four cases
above was used for that, and neither profile was changed after the test began.

1. Both profiles and all eight predictions were fixed first.
2. Only then was the real system measured. Each case ran five times, in an order chosen in advance.
3. The accuracy targets were set beforehand: throughput within 10%, median latency (p50) within 20%, and p95 within 30%. With four cases, that makes 12 targets
   per profile. There was no target for p99.

All 890,952 measured requests succeeded.

## Results

"Measured" is the median of five runs, with the lowest and highest in brackets.

| Case | Metric | Measured | Illustrative | Partially calibrated |
| --- | --- | ---: | ---: | ---: |
| A1 | Requests/s | 716.7 (714.3 to 721.5) | 736.2 (+2.7%) | 719.8 (+0.4%) |
| A1 | p50, ms | 2.70 (2.54 to 2.88) | 1.80 (-33.4%) | 4.38 (+62.0%) |
| A1 | p95, ms | 7.98 (7.51 to 8.74) | 1.88 (-76.4%) | 4.38 (-45.1%) |
| A1 | p99, ms | 13.78 (12.09 to 13.94) | 1.88 (-86.4%) | 4.38 (-68.2%) |
| A3 | Requests/s | 716.5 (713.5 to 720.2) | 736.2 (+2.8%) | 720.0 (+0.5%) |
| A3 | p50, ms | 2.79 (2.51 to 3.19) | 1.80 (-35.5%) | 4.18 (+49.8%) |
| A3 | p95, ms | 7.56 (7.00 to 8.28) | 1.88 (-75.1%) | 4.18 (-44.7%) |
| A3 | p99, ms | 13.71 (11.54 to 14.03) | 1.88 (-86.3%) | 4.18 (-69.5%) |
| B1 | Requests/s | 2,267.9 (2,248.6 to 2,310.2) | 2,500.0 (+10.2%) | 1,984.2 (-12.5%) |
| B1 | p50, ms | 4.15 (4.08 to 4.34) | 10.00 (+141.1%) | 25.60 (+517.1%) |
| B1 | p95, ms | 48.02 (46.58 to 48.68) | 10.00 (-79.2%) | 25.60 (-46.7%) |
| B1 | p99, ms | 52.53 (51.71 to 55.07) | 10.00 (-81.0%) | 25.60 (-51.3%) |
| B3 | Requests/s | 2,229.0 (2,214.7 to 2,242.8) | 2,500.0 (+12.2%) | 1,984.2 (-11.0%) |
| B3 | p50, ms | 4.92 (4.68 to 5.05) | 10.00 (+103.5%) | 25.60 (+420.8%) |
| B3 | p95, ms | 49.01 (47.33 to 49.26) | 10.00 (-79.6%) | 25.60 (-47.8%) |
| B3 | p99, ms | 53.57 (52.41 to 54.48) | 10.00 (-81.3%) | 25.60 (-52.2%) |

Measured and predicted error rates were all zero.

### Average error and targets met

| Metric | Target | Illustrative | Partially calibrated | Targets met, each profile |
| --- | ---: | ---: | ---: | ---: |
| Throughput | 10% | 6.97% | 6.10% | 2 of 4 (A1, A3) |
| p50 | 20% | 78.35% | 262.42% | **0 of 4** |
| p95 | 30% | 77.58% | 46.07% | **0 of 4** |
| p99 | none | 83.74% | 60.31% | |

The average is the mean absolute percentage error, with the four cases weighted equally.

**What calibration changed.** Throughput under moderate load and tail latency (p95 and p99) came closer. Median latency got much worse, and the throughput error in B1
was slightly larger than with the illustrative profile.

## The bottleneck

- **Under heavy load (B)**, both profiles named the load balancer, and the measurements agree. It used about 98% of its CPU limit and was held back in over 99% of the
  periods in which the limit is enforced. No other container used more than 19% of its limit.
- **Under moderate load (A)**, neither profile found a standing queue. The real load balancer used about 36% of its limit.

## More replicas did not help

With three replicas instead of one, the median throughput changed by -0.03% in A and -1.72% in B. That fits the bottleneck: more API replicas do not relieve a load
balancer. Both profiles predicted almost no benefit. The small decrease in B is not evidence that replicas reduce throughput in general.

## Why the predictions missed

These are plausible explanations. None was tested separately.

- **CPU limits work in bursts.** Docker lets a container run, then stops it until the next period. The model spreads the limit evenly. That could explain why real requests
  were mostly fast with a slow tail, while the model gives p50, p95 and p99 the same value in B.
- **CPU time per request depends on load.** In B, the load balancer used about 108 to 110 µs per request, against 126 µs in the calibrated profile. That alone would make the
  model's maximum throughput too low.
- **The fitted network delay includes waiting.** The model then adds its own waiting, which pushes the median up.

## Limits of this study

- One computer, one session, four cases, five runs each. It says nothing about other hardware, other designs, production traffic or maximum capacity.
- It is descriptive. No statistical significance is claimed.
- The raw reports are not published, so readers cannot check these figures independently. They can repeat the predictions: both profiles are in `models/`.
- The four cases are now known. A changed model would need new calibration and new test cases.

**The 10,000-user examples are something else.** They show how quickly a browser can simulate that many modeled users. No real system with 10,000 users was measured.

## What this means for you

Use ArchLab to compare designs and find likely bottlenecks. Do not promise its latency figures. The illustrative profile stays the default, because calibration to one computer
did not make predictions reliable even there.
