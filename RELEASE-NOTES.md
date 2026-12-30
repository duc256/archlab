# Release notes

## 1.0.0

First public release.

**Included**

- A canvas for one load balancer, 1 to 6 API replicas and one PostgreSQL database, with undo and redo
- A discrete-event simulation of every request, with replay of a sample
- Predicted throughput, latency, errors, queues and the likely bottleneck, checked against your requirements
- Comparison of two runs, and of a prediction with an InfraForge report. Reports of [InfraForge 1.0.0](https://github.com/duc256/infraforge/releases/tag/v1.0.0) and of earlier builds are supported
- Two model profiles: illustrative (default), and partially calibrated for one computer
- A short guide, saved work in the browser, and import and export of workspaces and experiments

**Know before you use it**

- Both profiles met only 2 of 12 accuracy targets against real runs. See [the case study](docs/CASE-STUDY.md).
- Caches, message queues, other databases, several service types, autoscaling, retries, failures, fixed arrival rates and a configurable load balancer are not supported.
- Not tested with a screen reader, in Safari, or on real phones and tablets.

**Versions.** The simulation engine has its own version, `archlab-0.1.0`, which is written into every result. It has not changed since the model was
evaluated, so results from before and after this release can be compared. `build-info.json` in the site gives both versions and a fingerprint of the source.
