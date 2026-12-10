//! Candidate paths from observed Rust module declarations under conventional Cargo targets.
use super::{Entry, Snapshot};
use crate::semantic::{rust_name, Fact, Grammar};
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap};
use tree_sitter::{Node, Parser};

const MAX_ROOTS: usize = 128;
const MAX_MODULES: usize = 8192;
const MAX_DEPTH: usize = 32;
const MAX_BRANCHES: usize = 32;
const MAX_CANDIDATES: usize = 24;
const EVIDENCE: &str = "Rust module declarations under conventional Cargo targets";

#[derive(Default)]
pub(super) struct Graph {
    modules: Vec<Module>,
    file_modules: HashMap<usize, Vec<usize>>,
    partial: bool,
}

struct Module {
    file: usize,
    scope: Vec<String>,
    directory: String,
    parent: Option<usize>,
    root: usize,
    depth: usize,
    conditional: bool,
    children: HashMap<String, Vec<usize>>,
}

fn parent(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(dir, _)| dir)
}

fn join(dir: &str, name: &str) -> String {
    if dir.is_empty() { name.to_owned() } else { format!("{dir}/{name}") }
}

fn indexed_file(files: &[Entry], path: &str) -> Option<usize> {
    files.binary_search_by(|entry| entry.path.as_str().cmp(path)).ok()
        .filter(|&i| files[i].kind == "text" && Grammar::for_path(path) == Some(Grammar::Rust))
}

fn safe_relative(directory: &str, path: &str) -> Option<String> {
    if path.starts_with('/') || path.contains(['\\',':','\0']) { return None; }
    let mut parts: Vec<_> = directory.split('/').filter(|part| !part.is_empty()).collect();
    for piece in path.split('/') {
        match piece {
            "" | "." => {}
            ".." => { parts.pop()?; }
            name => parts.push(name),
        }
    }
    (!parts.is_empty()).then(|| parts.join("/"))
}

fn cargo_roots(files: &[Entry]) -> (BTreeSet<usize>, bool) {
    let mut roots = BTreeSet::new();
    for manifest in files.iter().filter(|e| e.kind == "text" && e.path.rsplit('/').next() == Some("Cargo.toml")) {
        let dir = parent(&manifest.path);
        for name in ["src/lib.rs", "src/main.rs"] {
            if let Some(file) = indexed_file(files, &join(dir, name)) {
                roots.insert(file);
            }
        }
        for area in ["src/bin/", "examples/", "tests/", "benches/"] {
            let prefix = join(dir, area);
            let start = files.partition_point(|entry| entry.path < prefix);
            for (file, entry) in files.iter().enumerate().skip(start) {
                let Some(tail) = entry.path.strip_prefix(&prefix) else { break; };
                let conventional = tail.ends_with(".rs") && !tail.contains('/')
                    || tail.split_once('/').is_some_and(|(_, rest)| rest == "main.rs");
                if conventional && entry.kind == "text" { roots.insert(file); }
                if roots.len() > MAX_ROOTS { return (roots, true); }
            }
        }
        if roots.len() > MAX_ROOTS { return (roots, true); }
    }
    (roots, false)
}

impl Graph {
    pub(super) fn build(files: &[Entry]) -> Self {
        let (roots, partial) = cargo_roots(files);
        let mut graph = Self { partial, ..Self::default() };
        for file in roots.into_iter().take(MAX_ROOTS) {
            let root = graph.modules.len();
            graph.add_module(Module {
                file, scope: Vec::new(), directory: parent(&files[file].path).to_owned(),
                parent: None, root, depth: 0, conditional: false, children: HashMap::new(),
            });
        }
        let mut next = 0;
        while next < graph.modules.len() && graph.modules.len() < MAX_MODULES {
            graph.expand(files, next);
            next += 1;
        }
        graph.partial |= next < graph.modules.len();
        graph
    }

    fn add_module(&mut self, module: Module) -> usize {
        let id = self.modules.len();
        self.file_modules.entry(module.file).or_default().push(id);
        self.modules.push(module);
        id
    }

    fn expand(&mut self, files: &[Entry], id: usize) {
        let module = &self.modules[id];
        let Some(analysis) = &files[module.file].analysis else { self.partial=true; return; };
        self.partial |= analysis.syntax_errors || analysis.status!="complete";
        let definitions: Vec<_> = analysis.facts.iter().filter_map(|fact| {
            let rust = fact.rust_scope.as_ref()?;
            let spec = rust.module.as_ref()?;
            (rust.modules == module.scope).then_some((fact, spec))
        }).collect();
        if module.depth >= MAX_DEPTH {
            self.partial |= !definitions.is_empty();
            return;
        }
        let (file, directory, scope, root, depth, conditional) = (
            module.file, module.directory.clone(), module.scope.clone(), module.root,
            module.depth+1, module.conditional,
        );
        for (fact, spec) in definitions {
            if spec.opaque { self.partial=true; continue; }
            let Some(name) = rust_name(&fact.name) else { continue; };
            let mut candidates = Vec::new();
            if spec.inline {
                let mut nested = scope.clone();
                nested.push(name.to_owned());
                candidates.push((file, nested, join(&directory, name)));
            } else if let Some(path) = &spec.path {
                // In an external file's root scope #[path] is relative to that file.
                let base = if scope.is_empty() { parent(&files[file].path) } else { &directory };
                if let Some(path) = safe_relative(base, path) {
                    if let Some(child) = indexed_file(files, &path) {
                        candidates.push((child, Vec::new(), parent(&path).to_owned()));
                    }
                }
            } else {
                let nested = join(&directory, name);
                for path in [format!("{nested}.rs"),format!("{nested}/mod.rs")] {
                    if let Some(child) = indexed_file(files, &path) {
                        candidates.push((child, Vec::new(), nested.clone()));
                    }
                }
            }
            for (child, scope, directory) in candidates {
                if self.modules.len() >= MAX_MODULES { self.partial = true; return; }
                if !spec.inline && self.has_ancestor_file(id, child) { self.partial = true; continue; }
                let index = self.add_module(Module {
                    file:child, scope, directory, parent:Some(id), root, depth,
                    conditional:conditional || spec.conditional, children:HashMap::new(),
                });
                self.modules[id].children.entry(name.to_owned()).or_default().push(index);
            }
        }
    }

    fn has_ancestor_file(&self, mut id: usize, file: usize) -> bool {
        loop {
            let node = &self.modules[id];
            if node.file == file { return true; }
            let Some(parent) = node.parent else { return false; };
            id = parent;
        }
    }

    fn anchored_start<'a>(&self, id: usize, path: &'a [String]) -> Option<(usize, &'a [String])> {
        match path.first()?.as_str() {
            "crate" => Some((self.modules[id].root, &path[1..])),
            "self" => Some((id, &path[1..])),
            "super" => {
                let mut current = id;
                let mut rest = path;
                while rest.first().is_some_and(|piece|piece=="super") {
                    current = self.modules[current].parent?;
                    rest = &rest[1..];
                }
                Some((current, rest))
            }
            _ => None,
        }
    }

    fn leaf(&self, files: &[Entry], id: usize, leaf: &UsePath, target: &mut BTreeSet<usize>, partial: &mut bool, conditional: &mut bool) {
        let Some((start, path)) = self.anchored_start(id, &leaf.parts) else { return; };
        let (terminal, parents) = if leaf.glob { (None, path) } else {
            path.split_last().map_or((None, path), |(name, rest)|(Some(name),rest))
        };
        let mut nodes = vec![start];
        for piece in parents {
            let mut next = Vec::new();
            for module in nodes {
                if let Some(children) = self.modules[module].children.get(piece) {
                    for &child in children {
                        if next.len() == MAX_BRANCHES { *partial = true; break; }
                        next.push(child);
                    }
                }
            }
            nodes = next;
            if nodes.is_empty() { return; }
        }
        for node in nodes {
            let m = &self.modules[node];
            if let Some(name) = terminal {
                if let Some(children) = m.children.get(name) {
                    for &child in children.iter().take(MAX_CANDIDATES) {
                        target.insert(self.modules[child].file);
                        *conditional |= self.modules[child].conditional;
                    }
                    *partial |= children.len()>MAX_CANDIDATES;
                }
                let symbol = files[m.file].analysis.as_ref().is_some_and(|analysis|analysis.facts.iter().any(|f|
                    !f.is_import && f.kind!="module" && rust_name(&f.name)==Some(name)
                        && f.rust_scope.as_ref().is_some_and(|scope|scope.modules==m.scope)
                ));
                if !symbol { continue; }
            }
            target.insert(m.file);
            *conditional |= m.conditional;
        }
    }

    fn resolve(&self, files: &[Entry], file: usize, fact: &Fact, partial_inventory: bool) -> Value {
        let Some(scope) = &fact.rust_scope else {
            return unresolved("Use expression outside an indexed module scope", partial_inventory);
        };
        let origins: Vec<_> = self.file_modules.get(&file).into_iter().flatten().copied()
            .filter(|&id|self.modules[id].scope==scope.modules).take(MAX_BRANCHES+1).collect();
        if origins.is_empty() {
            return unresolved("File is outside the indexed conventional crate targets", partial_inventory || self.partial);
        }
        let Some(paths) = use_paths(&fact.name) else {
            return unresolved("Unsupported Rust use path", partial_inventory);
        };
        let mut all = BTreeSet::new();
        let mut ambiguous = false;
        let mut partial = self.partial || origins.len()>MAX_BRANCHES;
        let mut conditional = false;
        for leaf in paths {
            let mut matches = BTreeSet::new();
            for &id in origins.iter().take(MAX_BRANCHES) {
                self.leaf(files,id,&leaf,&mut matches,&mut partial,&mut conditional);
            }
            ambiguous |= matches.len()>1;
            partial |= matches.is_empty();
            all.extend(matches);
        }
        if all.is_empty() {
            return unresolved("No declared candidate for this Rust path", partial_inventory || partial);
        }
        let truncated = all.len()>MAX_CANDIDATES;
        let candidates: Vec<_> = all.into_iter().take(MAX_CANDIDATES).map(|file|&files[file].path).collect();
        json!({"status":if ambiguous{"ambiguous"}else{"candidate"},"candidates":candidates,"evidence":EVIDENCE,
            "conditional":conditional,"partialResolution":partial || truncated,"partialInventory":partial_inventory})
    }
}

pub(super) fn resolve(snapshot: &Snapshot, from: &str, fact: &Fact) -> Value {
    let Ok(file) = snapshot.files.binary_search_by(|entry|entry.path.as_str().cmp(from)) else {
        return unresolved("Source file is outside the indexed snapshot", snapshot.partial);
    };
    snapshot.rust_modules.resolve(&snapshot.files,file,fact,snapshot.partial)
}

fn unresolved(reason: &str, partial: bool) -> Value {
    json!({"status":"unresolved","reason":reason,"evidence":EVIDENCE,"partialInventory":partial})
}

struct UsePath {
    parts: Vec<String>,
    glob: bool,
}

fn path_segments<'a>(node: Node<'a>, text: &'a str) -> Option<Vec<&'a str>> {
    text.get(node.byte_range())?.split("::").map(|part|rust_name(part.trim())).collect()
}

fn collect_use(node: Node<'_>, source: &str, prefix: &[&str], paths: &mut Vec<UsePath>, depth: usize) -> Option<()> {
    if depth>16 || paths.len()>=MAX_BRANCHES || prefix.len()>MAX_DEPTH { return None; }
    match node.kind() {
        "scoped_use_list" => {
            let mut next = prefix.to_vec();
            next.extend(path_segments(node.child_by_field_name("path")?,source)?);
            collect_use(node.child_by_field_name("list")?,source,&next,paths,depth+1)
        }
        "use_list" => {
            let mut cursor = node.walk();
            for item in node.named_children(&mut cursor) {
                if matches!(item.kind(),"line_comment"|"block_comment"){continue;}
                collect_use(item,source,prefix,paths,depth+1)?;
            }
            Some(())
        }
        "use_as_clause" => collect_use(node.child_by_field_name("path")?,source,prefix,paths,depth+1),
        "use_wildcard" => {
            let mut parts = prefix.to_vec();
            if let Some(head) = node.named_child(0) { parts.extend(path_segments(head,source)?); }
            paths.push(UsePath{parts:parts.into_iter().map(str::to_owned).collect(),glob:true});
            Some(())
        }
        "identifier" | "scoped_identifier" | "crate" | "self" | "super" => {
            let mut parts = prefix.to_vec();
            if node.kind()!="self" || prefix.is_empty() { parts.extend(path_segments(node,source)?); }
            paths.push(UsePath{parts:parts.into_iter().map(str::to_owned).collect(),glob:false});
            Some(())
        }
        _ => None,
    }
}

#[allow(deprecated)]
fn use_paths(observed: &str) -> Option<Vec<UsePath>> {
    let source = format!("use {observed};");
    let mut parser = Parser::new();
    parser.set_language(&tree_sitter_rust::LANGUAGE.into()).ok()?;
    parser.set_timeout_micros(20_000);
    let tree = parser.parse(&source,None)?;
    let root = tree.root_node();
    if root.has_error() || root.named_child_count()!=1 { return None; }
    let decl = root.named_child(0)?;
    if decl.kind()!="use_declaration" { return None; }
    let mut paths = Vec::new();
    collect_use(decl.child_by_field_name("argument")?,&source,&[],&mut paths,0)?;
    (!paths.is_empty()).then_some(paths)
}
