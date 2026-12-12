//! Import a bounded graph from the shared, immutable repository inventory.
//! The baseline is part of the revision tree, so copy, backup, undo and purge
//! use the existing source store and its content-addressed blobs.
use super::*;
use crate::repository::{browser_sources, BrowserSources};
use serde::{Deserialize, Serialize};
mod analysis;
pub(super) use analysis::script_ranges;
mod catalogue;
mod fixtures;
mod patches;
mod reconciliation;

const REPORT: &str = "architect-acquisition.json";
const PREVIEW: &str = "architect-preview.json";
const FIXTURE: &str = "architect-fixture.js";
const CACHE: &str = ".acquired/";
const MAX_BYTES: usize = 24 * 1024 * 1024;
const MAX_FILES: usize = 768;
const CONTENT_VISUALS: &str = "apps/desktop/renderer/ui/ContentVisuals.tsx";
const ANALYSIS_VERSION: u32 = 11;
const ANALYSIS_KEY: &str = env!("ARCHITECT_ANALYSIS_KEY");

#[derive(Serialize, Deserialize)]
struct Source {
    hash: String,
    #[serde(
        default,
        rename = "anchorSeed",
        skip_serializing_if = "Option::is_none"
    )]
    anchor_seed: Option<String>,
    #[serde(flatten)]
    facts: analysis::Facts,
}
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Report {
    #[serde(default)]
    analysis_version: u32,
    #[serde(default)]
    analysis_key: String,
    entry: String,
    generation: String,
    #[serde(default)]
    git: Value,
    #[serde(default, skip_serializing_if = "Value::is_null")]
    reconciled_from: Value,
    files: BTreeMap<String, Source>,
    screens: BTreeSet<String>,
    // Rebuilt from syntax facts on every scan, including cached files.
    #[serde(skip)]
    destinations: BTreeSet<(String, String, String)>,
    dependencies: BTreeMap<String, String>,
    #[serde(default)]
    aliases: BTreeMap<String, BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    image_layouts: BTreeSet<String>,
    missing: BTreeSet<String>,
    adapter: String,
    generated: BTreeSet<String>,
    partial_inventory: bool,
}
fn extension(path: &str) -> &str {
    path.rsplit_once('.').map_or("", |(_, ext)| ext)
}
fn directory(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(dir, _)| dir)
}
fn baseline(path: &str) -> String {
    format!("{CACHE}{}.base", digest(path.as_bytes()))
}
fn entries(repo: &BrowserSources) -> Vec<&str> {
    let mut list = repo
        .paths()
        .filter(|path| {
            matches!(extension(path), "html" | "htm")
                || matches!(
                    path.rsplit('/').next().unwrap(),
                    "index.html"
                        | "index.htm"
                        | "main.tsx"
                        | "main.jsx"
                        | "main.ts"
                        | "main.js"
                        | "index.tsx"
                        | "index.jsx"
                )
        })
        .collect::<Vec<_>>();
    list.sort_by_key(|path| {
        let auxiliary = path.split('/').any(|p| {
            matches!(
                p,
                "artifacts"
                    | "docs"
                    | "coverage"
                    | "examples"
                    | "fixtures"
                    | "templates"
                    | "tests"
                    | "test"
                    | "catalog"
                    | "storybook"
                    | "report"
            )
        });
        let html = matches!(extension(path), "htm" | "html");
        let dir = directory(path);
        let boot = html
            && [
                "main.tsx",
                "main.ts",
                "main.jsx",
                "main.js",
                "index.tsx",
                "index.jsx",
            ]
            .iter()
            .any(|name| repo.fingerprint(&format!("{dir}/{name}")).is_some());
        let index = matches!(path.rsplit('/').next(), Some("index.html" | "index.htm"));
        (
            auxiliary,
            !index,
            !boot && !dir.is_empty(),
            !html,
            path.len(),
        )
    });
    list
}
fn resolve(repo: &BrowserSources, root: &str, from: &str, spec: &str) -> Option<String> {
    let mut parts = vec![];
    let dir = if spec.starts_with('/') {
        root
    } else {
        directory(from)
    };
    for part in dir.split('/').chain(spec.split('/')) {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            p => parts.push(p),
        }
    }
    let path = parts.join("/");
    let mut options = vec![path.clone()];
    if let Some(stem) = path
        .strip_suffix(".js")
        .or_else(|| path.strip_suffix(".mjs"))
    {
        for ext in [".ts", ".tsx", ".jsx"] {
            options.push(format!("{stem}{ext}"))
        }
    }
    for suffix in [
        ".ts",
        ".tsx",
        ".jsx",
        ".js",
        ".mjs",
        ".json",
        "/index.ts",
        "/index.tsx",
        "/index.js",
        "/index.jsx",
    ] {
        options.push(format!("{path}{suffix}"));
    }
    if spec.starts_with('/') {
        if !root.is_empty() {
            options.push(format!("{root}/public{spec}"));
        }
        options.push(format!("public{spec}"));
    }
    options.into_iter().find(|p| repo.fingerprint(p).is_some())
}

fn package(spec: &str) -> &str {
    spec.match_indices('/')
        .nth(usize::from(spec.starts_with('@')))
        .map_or(spec, |(end, _)| &spec[..end])
}
// These two documents are generated by Architect's own build. Require the
// same indexed driver and engine before substituting the packaged renderers.
// Never evaluate a target build config or add a frame to the source graph.
fn image_layouts(repo: &BrowserSources, packages: &Value) -> Result<BTreeSet<String>> {
    let path = "apps/desktop/renderer/ui/content-image-layout.js";
    let driver = include_str!("../../../../../apps/desktop/renderer/ui/content-image-layout.js");
    let mut pages = BTreeSet::new();
    if repo.fingerprint(path).is_none()
        || std::str::from_utf8(&repo.read(path)?)?.replace("\r\n", "\n")
            != driver.replace("\r\n", "\n")
    {
        return Ok(pages);
    }
    pages.insert("drawing-layout.html".into());
    if repo.fingerprint("package.json").is_some() {
        let pkg = serde_json::from_slice::<Value>(&repo.read("package.json")?).unwrap_or_default();
        if pkg["dependencies"]["mermaid"] == packages["dependencies"]["mermaid"] {
            pages.insert("mermaid-layout.html".into());
        }
    }
    Ok(pages)
}

fn inspect_graph(
    repo: &BrowserSources,
    entry: &str,
    generation: &str,
    old: &mut Report,
) -> Result<(Report, BTreeMap<String, String>)> {
    let mut report = Report {
        analysis_version: ANALYSIS_VERSION,
        analysis_key: ANALYSIS_KEY.into(),
        entry: entry.into(),
        generation: generation.into(),
        partial_inventory: repo.partial(),
        ..Report::default()
    };
    let mut incoming = BTreeMap::new();
    let mut queue = vec![entry.to_owned()];
    let mut glob_budget = analysis::globs::Budget::default();
    let mut total = 0usize;
    let packages: Value = serde_json::from_str(include_str!("../../../../../package.json"))?;
    let fonts: BTreeMap<String, Vec<u16>> =
        serde_json::from_str(include_str!("../../../../../scripts/prototype-fonts.json"))?;
    // A filename reused after a rename needs a distinct seed. Reserve old
    // names before moving cached facts out of the previous report.
    let mut reserved = old
        .files
        .values()
        .filter_map(|s| s.anchor_seed.clone())
        .collect::<BTreeSet<_>>();
    let mut deps = BTreeSet::new();
    while let Some(path) = queue.pop() {
        if report.files.contains_key(&path) {
            continue;
        }
        valid_path(&path)?;
        ensure!(
            !path.starts_with(CACHE) && ![FIXTURE, REPORT, PREVIEW].contains(&path.as_str()),
            "Reserved acquisition path {path}"
        );
        ensure!(
            report.files.len() < MAX_FILES,
            "More than {MAX_FILES} browser files. Select a narrower entry"
        );
        let bytes = repo.read(&path)?;
        total += bytes.len();
        ensure!(total <= MAX_BYTES, "Browser graph exceeds 24 MiB");
        let hash = digest(&bytes);
        // Move cached facts only for unchanged files. Keep the previous
        // fingerprint of changed files for source anchor reconciliation.
        let source = if old.analysis_version == ANALYSIS_VERSION
            && old.analysis_key == ANALYSIS_KEY
            && old.files.get(&path).is_some_and(|s| s.hash == hash)
        {
            old.files.remove(&path).unwrap()
        } else {
            let anchor_seed = if let Some(prior) = old.files.get(&path) {
                prior.anchor_seed.clone()
            } else if reserved.contains(&path) {
                let mut seed = format!("{path}#{hash}");
                while !reserved.insert(seed.clone()) {
                    seed = digest(seed.as_bytes());
                }
                Some(seed)
            } else {
                None
            };
            let (text, facts) = analysis::inspect_with_seed(
                &path,
                anchor_seed.as_deref().unwrap_or(&path),
                std::str::from_utf8(&bytes)?,
            )?;
            incoming.insert(path.clone(), text);
            Source {
                hash,
                facts,
                anchor_seed,
            }
        };
        let ext = extension(&path);
        if matches!(ext, "tsx" | "jsx") {
            deps.insert("react".to_owned());
        }
        if path == entry
            || matches!(ext, "html" | "htm")
            || path
                .split('/')
                .any(|p| matches!(p, "views" | "pages" | "screens" | "routes"))
            || path.ends_with("-panel.tsx")
            || source.facts.components.iter().any(|name| {
                name.ends_with("Page")
                    || name.ends_with("View")
                    || name.ends_with("Screen")
                    || name.ends_with("Home")
            })
        {
            report.screens.insert(path.clone());
        }
        let module = matches!(ext, "ts" | "tsx" | "js" | "jsx" | "mjs");
        for route in &source.facts.routes {
            let page = if module { entry } else { &path };
            if report.destinations.len() < 64 {
                report
                    .destinations
                    .insert((page.to_owned(), String::new(), route.clone()));
            }
        }
        if !source.facts.frames.is_empty() {
            let layouts = if path == CONTENT_VISUALS {
                image_layouts(repo, &packages)?
            } else {
                BTreeSet::new()
            };
            for url in &source.facts.frames {
                if let Some(name) = url.strip_prefix("./").filter(|v| layouts.contains(*v)) {
                    if !repo.occupied(&format!("apps/desktop/renderer/{name}")) {
                        report.image_layouts.insert(name.into());
                        continue;
                    }
                }
                report
                    .missing
                    .insert(format!("{path} → unsupported frame {url}"));
            }
        }
        // Cache syntax, never a membership list. A new or removed page
        // changes the graph even when its importing module is byte-identical.
        for group in &source.facts.globs {
            let paths = glob_budget
                .expand(repo.paths(), directory(entry), &path, group)
                .with_context(|| format!("Cannot expand import.meta.glob in {path}"))?;
            queue.extend(paths);
        }
        // fetch and JSX resource URLs resolve against the document, even
        // when the script lives several module directories below it.
        for (raw, document_url, module_specifier) in source
            .facts
            .imports
            .iter()
            .map(|s| (s, false, module))
            .chain(source.facts.inline_imports.iter().map(|s| (s, false, true)))
            .chain(source.facts.resources.iter().map(|s| (s, true, false)))
        {
            let spec = raw.split(['?', '#']).next().unwrap_or("");
            if spec.is_empty() || spec.starts_with("data:") {
                continue;
            }
            if spec.contains(':') || spec.starts_with("//") {
                report.missing.insert(format!("{path} → external resource"));
                continue;
            }
            if let Some(style) = spec.strip_prefix("@fontsource/") {
                let allowed = style.split_once('/').is_some_and(|(family, file)| {
                    fonts
                        .get(family)
                        .is_some_and(|weights| weights.iter().any(|w| file == format!("{w}.css")))
                });
                if !allowed {
                    report.missing.insert(format!("{path} → {spec}"));
                } else {
                    deps.insert(package(spec).into());
                }
                continue;
            }
            if module_specifier && !spec.starts_with(['.', '/']) {
                if let Some(target) = repo.alias(&path, raw)? {
                    report
                        .aliases
                        .entry(path.clone())
                        .or_default()
                        .insert(spec.into(), target.clone());
                    queue.push(target);
                } else {
                    deps.insert(package(spec).to_owned());
                }
                continue;
            }
            if let Some(found) = resolve(
                repo,
                directory(entry),
                if document_url { entry } else { &path },
                spec,
            ) {
                if report.destinations.len() < 64
                    && found != entry
                    && matches!(extension(&found), "html" | "htm")
                {
                    report
                        .destinations
                        .insert(analysis::destination(&found, raw));
                }
                queue.push(found);
            } else {
                report.missing.insert(format!("{path} → {spec}"));
            }
        }
        report.files.insert(path, source);
    }
    for name in deps {
        if let Some(version) = packages["dependencies"][&name]
            .as_str()
            .or_else(|| packages["devDependencies"][&name].as_str())
            .filter(|_| {
                matches!(
                    name.as_str(),
                    "react" | "react-dom" | "@flatten-js/core" | "clipper2-ts"
                ) || name.starts_with("@fortawesome/")
                    || name.starts_with("@fontsource/")
            })
        {
            report.dependencies.insert(name, version.into());
        } else {
            report.missing.insert(format!("package {name}"));
        }
    }
    Ok((report, incoming))
}

fn text(c: &Connection, p: &str, tree: &Tree, path: &str) -> Result<String> {
    let file = tree
        .get(path)
        .with_context(|| format!("Missing acquisition file {path}"))?;
    Ok(String::from_utf8(blob(c, p, s(file, "hash")?)?)?)
}

pub(super) fn dispatch(c: &mut Connection, p: &str, a: &Value, b: usize) -> Result<Value> {
    let operation = s(a, "operation")?;
    let repo = browser_sources(c, p, a)?;
    let generation = s(a, "generation")?;
    if operation == "discover" {
        let options = entries(&repo);
        let offset = a["offset"].as_u64().unwrap_or(0) as usize;
        let mut n = options.len().saturating_sub(offset).min(20);
        ensure!(offset <= options.len(), "Entry offset out of range");
        loop {
            let result = json!({"entries":options[offset..offset+n],"generation":generation,"partialInventory":repo.partial(),"nextOffset":(offset+n<options.len()).then_some(offset+n)});
            if context::fits(&result, b)? {
                return Ok(result);
            }
            ensure!(n > 1, "Increase the entry response budget");
            n -= 1;
        }
    }
    let i = id(a, "id")?;
    let candidate = operation == "preview";
    let target = if candidate { id(a, "candidateId")? } else { i };
    ensure!(!candidate || target != i, "Choose a new candidate identity");
    if !matches!(operation, "diff" | "plan") {
        let request = id(a, "requestId")?;
        if c.query_row("SELECT EXISTS(SELECT 1 FROM source_requests WHERE project_id=? AND entity_id=? AND request_id=?)",params![p,target,request],|r|r.get::<_,bool>(0))?{
            return commit(c,p,&json!({"id":target,"requestId":request}),b,Some((a,Value::Null)));
        }
    }
    let mut design_root = String::new();
    let (tree, mut manifest, mut previous) = match operation {
        "refresh" | "diff" | "plan" | "preview" => {
            let current = selected(c, p, i, None)?;
            ensure!(
                current["revision"] == s(a, "revision")?,
                "Prototype changed, reload before acquisition"
            );
            let root = root_of(&current)?;
            design_root = root.to_owned();
            let tree = read_tree(c, p, root)?;
            let manifest = load_manifest(c, p, root)?;
            ensure!(
                manifest["provenance"]["acquisition"] == "repository-v1",
                "Choose an acquired source prototype"
            );
            let report: Report = serde_json::from_str(&text(c, p, &tree, REPORT)?)?;
            ensure!(
                report.files.len() <= MAX_FILES && report.generated.len() <= 16,
                "Invalid acquisition inventory"
            );
            if operation == "diff" {
                let mut request = a.clone();
                request["designRootHash"] = json!(design_root);
                if a["handoff"] == true && a["offset"].as_u64().unwrap_or_default() == 0 {
                    // Report unresolved paths even when outside the approved patch subset.
                    // Ask exactly the same read-only planner used for a preview.
                    let mut query = a.clone();
                    query["operation"] = json!("plan");
                    let plan = dispatch(c, p, &query, 32768)?;
                    let unresolved = plan["items"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .filter(|item| item["classification"] == "conflict")
                        .take(8)
                        .map(|item| &item["path"])
                        .collect::<Vec<_>>();
                    request["review"] = json!({"planHash":plan["planHash"],"conflictCount":plan["conflictCount"],
                      "paths":unresolved,"truncated":plan["conflictCount"].as_u64().unwrap_or_default()>unresolved.len() as u64});
                    request["upstream"] = plan["upstream"].clone();
                }
                return patches::export(c, p, &request, b, &repo, &tree, &report);
            }
            (tree, manifest, report)
        }
        "import" | "publish" => {
            ensure!(
                a["revision"].is_null(),
                "Import requires a new prototype identity"
            );
            (
                Tree::new(),
                json!({"viewport":"responsive","dependencies":{}}),
                Report::default(),
            )
        }
        _ => bail!("Unknown acquisition operation"),
    };
    let refresh = matches!(operation, "refresh" | "plan" | "preview");
    let entry = if refresh {
        previous.entry.clone()
    } else {
        a["entry"]
            .as_str()
            .or_else(|| entries(&repo).first().copied())
            .context("Specify an indexed browser entry")?
            .to_owned()
    };
    ensure!(
        matches!(
            extension(&entry),
            "html" | "htm" | "js" | "mjs" | "jsx" | "ts" | "tsx"
        ),
        "Choose a browser HTML or module entry"
    );
    let old_paths = previous
        .files
        .keys()
        .chain(&previous.generated)
        .cloned()
        .collect::<BTreeSet<_>>();
    let base_hashes = previous
        .files
        .iter()
        .map(|(k, f)| (k.clone(), f.hash.clone()))
        .collect::<BTreeMap<_, _>>();
    let (mut report, mut incoming) = inspect_graph(&repo, &entry, generation, &mut previous)?;
    report.git = repo.git_evidence(c, p, report.files.keys().map(String::as_str))?;
    let parsed = incoming.len();
    let mut generated = fixtures::generate(&mut report)?;
    if operation == "publish" || manifest.get("component").is_some() {
        let exports = &report.files[&entry].facts.exports;
        let selection = if refresh {
            manifest["component"]["export"].as_str()
        } else {
            a["component"].as_str()
        };
        let name = selection
            .or_else(|| exports.first().map(String::as_str))
            .context("No exported component in this module")?
            .to_owned();
        ensure!(
            exports.contains(&name),
            "Component export not found in the selected module"
        );
        if !refresh {
            manifest["component"] = json!({"module":entry,"export":name,"exports":exports});
            manifest["entry"] = json!("architect-component.tsx");
            manifest["kind"] = json!("web-module");
        }
        let pkg: Value = serde_json::from_str(include_str!("../../../../../package.json"))?;
        for dep in ["react", "react-dom"] {
            report
                .dependencies
                .insert(dep.into(), s(&pkg["dependencies"], dep)?.into());
        }
        generated.insert("architect-component.tsx".to_owned(),format!(
            "import {{ createRoot }} from 'react-dom/client';\nimport * as library from {};\nconst Component = library[{}];\nconst props = {};\ncreateRoot(document.getElementById('root')!).render(<Component {{...props}} />);\n",
            serde_json::to_string(&format!("./{entry}"))?,serde_json::to_string(&name)?,fixtures::component_props(&report,&name)));
    }
    for (path, body) in generated {
        ensure!(
            !report.files.contains_key(&path),
            "Generated file collision at {path}"
        );
        report.generated.insert(path.clone());
        incoming.insert(path, body);
    }
    if !refresh && operation != "publish" {
        manifest["kind"] = json!(if matches!(extension(&entry), "html" | "htm") {
            "web-static"
        } else {
            "web-module"
        });
        manifest["entry"] = json!(entry);
    }
    if !refresh {
        manifest["provenance"] = json!({"acquisition":"repository-v1","report":REPORT});
        if report.adapter == "session-companion" {
            manifest["provenance"]["browserEnv"] = json!({"VITE_SC_DIAGNOSTIC_STORAGE":"browser"});
        }
    }
    let layout_change = previous.image_layouts != report.image_layouts;
    if !report.image_layouts.is_empty() || layout_change {
        manifest["provenance"]["imageLayouts"] = json!(report.image_layouts);
    }
    let alias_change = previous.aliases != report.aliases;
    if !report.aliases.is_empty() || alias_change {
        manifest["provenance"]["aliases"] = json!(report.aliases);
    }
    let deps = manifest["dependencies"]
        .as_object_mut()
        .context("Expected dependency map")?;
    for (pkg, version) in &report.dependencies {
        deps.entry(pkg).or_insert(json!(version));
    }
    let mut ops = vec![];
    // Repository MCP shares text only. Reuse an installed asset only when its
    // fingerprint matches the indexed reference. No binary read from the host.
    let texture = "apps/desktop/renderer/styles/white-carbon.png";
    let png = include_bytes!("../../../../../apps/desktop/renderer/styles/white-carbon.png");
    if report.adapter == "architect" && repo.matches_asset(texture, png) {
        report
            .missing
            .remove("apps/desktop/renderer/styles/foundation.css → ./white-carbon.png");
        if !refresh {
            let hex = png.iter().map(|b| format!("{b:02x}")).collect::<String>();
            ops.push(json!({"op":"put","path":texture,"hex":hex}));
        }
    }
    let mut conflicts = vec![];
    let mut merges = BTreeMap::new();
    let new_paths = report
        .files
        .keys()
        .chain(&report.generated)
        .cloned()
        .collect::<BTreeSet<_>>();
    let renames = reconciliation::renames(&repo, &base_hashes, &report);
    let mut relocated = BTreeSet::new();
    for (from, to) in &renames {
        let key = baseline(from);
        let base = tree
            .get(&key)
            .context("Acquisition baseline missing on rename")?;
        let edited = tree.get(from).map(|file| &file["hash"]) != Some(&base["hash"]);
        // Relative imports added in a design may not resolve in a new directory.
        if !tree.contains_key(from) || (edited && directory(from) != directory(to)) {
            conflicts.push(from.clone());
        } else if reconciliation::target_occupied(&tree, to) || tree.contains_key(&baseline(to)) {
            conflicts.push(to.clone());
        } else {
            let original = String::from_utf8(repo.read(to)?)?;
            let annotated = text(c, p, &tree, &key)?;
            ensure!(
                analysis::clean(&original, &annotated, &annotated) == original,
                "Baseline mismatch at {from}"
            );
            let prior = &previous.files[from];
            let next = report.files.get_mut(to).unwrap();
            next.anchor_seed = Some(prior.anchor_seed.clone().unwrap_or_else(|| from.clone()));
            incoming.insert(to.clone(), annotated);
            ops.push(json!({"op":"rename","path":from,"to":to}));
            ops.push(json!({"op":"rename","path":key,"to":baseline(to)}));
        }
        relocated.insert(from);
        relocated.insert(to);
    }
    for path in old_paths.union(&new_paths) {
        if relocated.contains(path) {
            continue;
        }
        let key = baseline(path);
        let existing = tree.get(path);
        let old = tree.get(&key);
        if let (Some(prior), Some(source), Some(fresh)) = (
            previous.files.get(path),
            report.files.get(path),
            incoming.get_mut(path),
        ) {
            if prior.facts.anchors > 0 && source.facts.anchors > 0 {
                analysis::reconcile(&text(c, p, &tree, &key)?, prior, fresh, source);
            }
        }
        let next = incoming.get(path);
        if old_paths.contains(path) {
            ensure!(old.is_some(), "Acquisition baseline missing at {path}");
        }
        if next.is_none() && new_paths.contains(path) {
            continue;
        }
        if !old_paths.contains(path) && (existing.is_some() || old.is_some()) {
            conflicts.push(path.clone());
            continue;
        }
        let changed = existing.map(|v| &v["hash"]) != old.map(|v| &v["hash"]);
        let merged = if !changed {
            next.cloned()
        } else if let Some(next) = next {
            let base = text(c, p, &tree, &key)?;
            if next == &base {
                continue;
            }
            let merged = if existing.is_some() {
                text(c, p, &tree, path)
                    .ok()
                    .filter(|v| !v.contains('\0') && v.len() <= 4 * 1024 * 1024)
                    .and_then(|v| {
                        if path == PREVIEW {
                            let result = catalogue::merge(&base, &v, next)?;
                            merges.insert(path.clone(), digest(result.as_bytes()));
                            return Some(result);
                        }
                        patches::merge(&base, &v, next).or_else(|| {
                            if !matches!(extension(path), "html" | "htm") {
                                return None;
                            }
                            let result = patches::merge_html(&base, &v, next)?;
                            merges.insert(path.clone(), digest(result.as_bytes()));
                            Some(result)
                        })
                    })
            } else {
                None
            };
            if merged.is_none() {
                conflicts.push(path.clone());
                continue;
            }
            merged
        } else if existing.is_some() {
            conflicts.push(path.clone());
            continue;
        } else {
            None
        };
        for (target, value) in [(path, merged.as_ref()), (&key, next)] {
            if let Some(value) = value {
                if tree
                    .get(target)
                    .is_none_or(|v| v["hash"] != digest(value.as_bytes()))
                {
                    ops.push(json!({"op":"put","path":target,"text":value}));
                }
            } else if tree.contains_key(target) {
                ops.push(json!({"op":"remove","path":target}));
            }
        }
    }
    if refresh {
        let plan = reconciliation::Plan {
            base: &previous,
            base_hashes: &base_hashes,
            upstream: &report,
            tree: &tree,
            root: &design_root,
            incoming: &incoming,
            renames: &renames,
            conflicts: &conflicts,
            merges: &merges,
        };
        let fingerprint = plan.fingerprint(p, a)?;
        if candidate || a.get("planHash").is_some() || a["offset"].as_u64().unwrap_or(0) > 0 {
            ensure!(
                a["planHash"] == fingerprint,
                "Stale reconciliation plan. Request a fresh plan for this revision and generation"
            );
        }
        if operation == "plan" {
            return plan.page(c, p, a, b, &fingerprint);
        }
        if candidate {
            manifest["provenance"]["reconciliation"] = json!({"id":i,"revision":a["revision"],"rootHash":design_root,"planHash":fingerprint});
        }
        if a["planHash"].is_string() {
            ensure!(
                repo.git_evidence(c, p, report.files.keys().map(String::as_str))? == report.git,
                "Upstream commit changed"
            );
        }
    }
    if !conflicts.is_empty() {
        let mut result = json!({"id":i,"revision":a["revision"],"saved":false,"conflictCount":conflicts.len(),"conflicts":[]});
        for path in conflicts.into_iter().take(20) {
            result["conflicts"]
                .as_array_mut()
                .unwrap()
                .push(json!(path));
            if !context::fits(&result, b)? {
                result["conflicts"].as_array_mut().unwrap().pop();
                break;
            }
        }
        return context::bounded(result, b);
    }
    let summary = json!({"files":report.files.len(),"parsed":parsed,"screens":report.screens.len(),"components":report.files.values().map(|f|f.facts.components.len()).sum::<usize>(),"anchors":report.files.values().map(|f|f.facts.anchors).sum::<usize>(),"missing":report.missing.len(),"adapter":report.adapter,"report":REPORT});
    if refresh
        && !candidate
        && previous.git == report.git
        && previous.missing == report.missing
        && previous.dependencies == report.dependencies
        && previous.partial_inventory == report.partial_inventory
        && !alias_change
        && !layout_change
        && ops.is_empty()
        && report.files.keys().eq(old_paths
            .iter()
            .filter(|p| !previous.generated.contains(*p)))
        && parsed == 0
    {
        return context::bounded(
            json!({"id":i,"revision":a["revision"],"saved":false,"unchanged":true,"acquisition":summary}),
            b,
        );
    }
    if refresh {
        report.reconciled_from = reconciliation::origin(&previous);
    }
    ops.push(json!({"op":"put","path":REPORT,"text":serde_json::to_string_pretty(&report)?}));
    let name = a["name"]
        .as_str()
        .or_else(|| a["component"].as_str())
        .or_else(|| (!refresh).then_some("Acquired interface"));
    if candidate {
        let mut copy=tree.keys().map(|path|json!({"op":"copy","path":path,"fromId":i,"fromRevision":a["revision"],"fromPath":path})).collect::<Vec<_>>();
        copy.append(&mut ops);
        ops = copy;
    }
    let edit = json!({"id":target,"requestId":a["requestId"],"revision":if candidate{Value::Null}else{a["revision"].clone()},"manifest":manifest,"name":name.or(candidate.then_some("Reconciliation preview")),"operations":ops});
    commit(c, p, &edit, b, Some((a, summary)))
}
