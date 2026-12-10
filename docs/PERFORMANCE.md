# Performance measurements

Run npm run benchmark:core after building the release Rust core. The script starts a fresh core with a temporary SQLite database, scans the actual checkout read-only, then scans a controlled 2,000-file TypeScript corpus. It measures startup, full scan, unchanged incremental scan, one-file delta, and 60 path/symbol queries with p50/p95/max. Windows working set and peak working set are sampled from the actual core process. Output is benchmark-results.json and ARCHITECT_BENCHMARK in Actions logs. The synthetic fixture checks expected files, symbols and delta results to avoid measuring a broken path. Numbers depend on disk, hardware, cache and corpus, and do not certify other workloads. The measurement is not a new development authorization gate. Use it to identify bottlenecks before optimizing and compare like-for-like workloads.

## Search within an indexed file

For an exact file path, syntax and text search use a binary lookup in the sorted snapshot. Searches without a file path still traverse eligible entries in source order. In a Windows microbenchmark, five batches of 4,000 exact lookups on 30,000 sorted paths took a median of 74.85 ms with a linear scan and 1.20 ms with binary lookup. The generated list reused names from the Architect checkout, and one in four paths was missing. These timings cover file selection only. They exclude parsing, disk, IPC and response serialization.

## Installed desktop and repository contention

Measured using the extracted Windows x64 build 88 on Windows (kernel 10.0.26300), Intel Core i7-12700K, and temporary workspaces. The executable matched the published SHA-256 manifest. The real workload was an exported snapshot of the public Architect source at the release commit. The generated workload used 10,000 TypeScript files with one interface and one function per file. Each full scan ran through the renderer and Core while the Knowledge window remained usable. [Build 88](https://github.com/danilo-aversa/architect/releases/tag/v0.24.2-build.88)

| Workload | Indexed files | Core full scan | Full scan through IPC | Unchanged Core scan | Core working set after scan | Core peak working set |
|---|---:|---:|---:|---:|---:|---:|
| Architect source snapshot | 213 | 1,202 ms | 1,479 ms | 9 ms | 23.6 MiB | 95.8 MiB |
| Generated TypeScript | 10,000 | 4,288 ms | 5,104 ms | 55 ms | 42.1 MiB | 343.2 MiB |

Windows process memory was sampled on a separate repeat of the scans. The unchanged scans reread zero source bytes. After a single edit in the generated corpus, the Core reread 229 bytes, detected one changed file, and found the new symbol after a 55 ms incremental scan. The cache directory held 11.7 MiB after the source snapshot and 25.4 MiB after both workloads.

| Knowledge search interaction | Samples | p50 | p95 |
|---|---:|---:|---:|
| Idle | 12 | 290.5 ms | 300.9 ms |
| During the source snapshot scan | 4 | 289.2 ms | 293.7 ms |
| During the generated scan | 17 | 289.8 ms | 307.7 ms |

Interaction time runs from entering a search term to observing its matching row. This includes the renderer debounce. Samples entered this comparison if the Core reported a scan at both ends of the interaction. The 30 repository path queries per workload had a p95 of 5.2 ms on the snapshot and 4.1 ms on the generated corpus. The 30 exact symbol queries per workload had p95 values of 6.4 and 4.1 ms respectively.

The first launch reached an online workspace in 2.06 s. Three launches of an existing workspace ranged from 0.66 to 3.38 s, with a median of 0.69 s. The sum of Electron process working-set readings was 365.2 MiB when idle and 375.2 MiB after the generated scan. Shared pages may appear in multiple readings. The Core used 6.3 MiB when idle. Treat this as a baseline for this machine and these workloads.
