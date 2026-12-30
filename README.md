# ArchLab

ArchLab shows how a small web system queues under load: a load balancer, 1 to 6 API replicas and PostgreSQL. You draw the
system, set a workload, and it simulates every request in your browser. There is no server, and nothing you enter is uploaded.

**Open ArchLab: <https://duc256.github.io/archlab/>**

It is for developers who want to see *why* a system slows down, and what a change would do, before building it.

**It does not forecast production performance.** The model was tested against real runs once, and missed most of its accuracy targets.
Read [the case study](docs/CASE-STUDY.md) before you rely on a number.

![Design view after a run: the API replica is marked as the likely bottleneck](docs/images/design.png)

## What you can do

- **Draw the architecture.** Add, connect and configure components on a canvas, by mouse or keyboard. Undo and redo cover the
  architecture and its layout.
- **Set the workload.** Modeled users, think time, timeout, warm-up and duration, and the requirements to check.
- **Choose a model profile.** See [below](#model-profiles). You can also change every service time.
- **Run and replay.** The replay draws recorded events of a sample of requests. The results always count every request.
- **Find the likely bottleneck.** A resource that is at least 85% busy with a standing queue is marked. That is a rule of thumb, not proof of cause.
- **Compare two runs.** Both values, the change, what differs between them, and where the load sits.
- **Compare with a real measurement** from [InfraForge](https://github.com/duc256/infraforge), a companion tool that runs the same experiment in containers.
- **Keep your work.** It is saved in your browser. Export a workspace to keep or share it.

![Comparison of one and two API replicas](docs/images/compare.png)

## Install (Windows CMD)

You do not need this to use the website. To run ArchLab on your own computer, get the source from this repository or from
[Releases](https://github.com/duc256/archlab/releases). You need Node.js 22.18 or newer.

```cmd
npm ci
npm run dev
```

Open the address it prints, normally <http://127.0.0.1:5173>. Press Ctrl+C to stop.

For the production build, run `npm run build`, then `npm run preview`, and open <http://127.0.0.1:4173>.
Opening `dist\index.html` directly does not work, because browsers block module workers on `file://` pages.

## First steps

A guide at the top of the page leads through these steps. Close it at any time; **Guide** opens it again.

1. Open the "Overloaded API" example: 230 modeled users and one API replica that is too small.
2. **Run simulation.** The canvas marks the likely bottleneck.
3. Add a replica and run again.
4. Open **Compare**.

A simulation can complete successfully and still predict that your requirements are not met. ArchLab shows the two separately.

You can also simulate from the command line:

```cmd
npm run predict -- examples\baseline.json my-result
```

## Model profiles

| Profile | What it is |
| --- | --- |
| Illustrative (default) | Every value is assumed |
| i5-13500, partially calibrated (public edition) | CPU totals and one delay were fitted to real runs on one computer. The rest is assumed |

The second is a research artifact, not a better predictor for your system. It has exactly the numbers that were evaluated; only its name and
its list of sources were rewritten for publication. In the evaluation, **both profiles met only 2 of 12 accuracy targets.** Calibration improved some errors and
made others worse.

## Compare with a measurement

Run the same experiment in ArchLab and in InfraForge ([version 1.0.0](https://github.com/duc256/infraforge/releases/tag/v1.0.0)), then use **Import report** under **Compare**. The report must match the inputs exactly, otherwise ArchLab
withholds the comparison and says why. Each comparison covers that one measured run. The report stays in the page: it is not uploaded, and not saved with your workspace.

InfraForge identifies its build by a Git commit or, in releases, by a fingerprint of its source. ArchLab reads both. Both projects use the same [contract files](contracts/), including the
[definitions of every metric](https://github.com/duc256/infraforge/blob/v1.0.0/contracts/SEMANTICS.md).

`examples\import\synthetic-measured.json` shows the format. **Its numbers are invented**, so ArchLab labels it synthetic and refuses to compare with it.

## What the model assumes

- **Closed workload.** Each modeled user sends one request, waits for the answer, thinks, and repeats. 10,000
  modeled users are therefore not 10,000 requests per second.
- **CPU limits are continuous.** A service with a 250m limit works at a quarter of full speed. Real limits stop and restart
  a container in short periods, which can make slow requests much slower than predicted.
- **Queues are first in, first out**, for each CPU and for each replica's database connections.
- **Not modeled:** memory, caches, TCP, connection setup, the operating system, garbage collection, other load on the computer,
  database locks, and work that continues after a timeout.

The full specification is in [docs/MODEL.md](docs/MODEL.md).

**Not supported:** caches such as Redis, message queues, other databases or several of them, more than one service type, autoscaling, retries, failures,
open workloads with a fixed arrival rate, and a configurable load balancer. The load balancer always has 250m of CPU.

**The 10,000-user examples** show that the simulator can handle that many modeled users in a browser. They say nothing about how many users
a real system can serve.

## Browsers

| Browser | Status |
| --- | --- |
| Chrome 159, Edge 159 on Windows | Tested in full |
| Firefox 162 on Windows | Main workflow and dragging tested in the installed browser, the rest in Playwright's Firefox build |
| Safari | Not tested. Playwright's WebKit build passes, but it is not Safari |
| Phones and tablets | Layout and touch were only emulated on a desktop |
| Screen readers | Not tested |

**Accessibility:** the whole workflow works by keyboard, and automated accessibility rules pass. That does not prove that ArchLab is accessible. Components can be connected
without dragging, and on narrow screens the architecture is also shown as a list.

![A phone-sized page, with the architecture also shown as a list](docs/images/phone.png)

## Privacy

- ArchLab sends nothing. Its security policy blocks all outgoing requests.
- Work is saved in your browser's local storage, unencrypted, until you delete it or clear the site's data.
- **Other pages at the same web address can read that storage.** On GitHub Pages, all projects under one `name.github.io` address share it. Do not put
  confidential details in scenario names.
- An exported workspace contains your scenarios and results. Read it before you share it.

## Limits

- A run stops at 500,000 requests, 5 million events or 30 seconds.
- A run took about twice as long on the test computer while the browser window was covered or minimized. The results are the same.
- A workspace holds up to 60 scenarios and 60 runs. Files may be up to 2 MiB. Replay data is not saved; run a scenario again to replay it.
- The same inputs give exactly the same results in the same browser. With exponential service times, another
  browser may shift a few events by a microsecond.

## More

- [Case study](docs/CASE-STUDY.md): how the predictions compared with real runs
- [Model specification](docs/MODEL.md)
- [Hosting](docs/DEPLOYMENT.md)
- [Contributing](CONTRIBUTING.md), including tests and folder layout
- [Release notes](RELEASE-NOTES.md)
- [Security](SECURITY.md)

## License

[MIT](LICENSE). The libraries in the built site are listed in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).
