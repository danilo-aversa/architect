//! Syntax inspection only. Never load a target package, build plugin or preload.
use super::*;
use regex::Regex;
use std::sync::LazyLock;
use tree_sitter::Node;
mod fetch;
pub(super) mod globs;
mod routes;
mod urls;

#[derive(Default, serde::Serialize, serde::Deserialize, Clone)]
pub(super) struct Facts {
    pub imports: BTreeSet<String>,
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub globs: BTreeSet<Vec<String>>,
    #[serde(
        default,
        rename = "inlineImports",
        skip_serializing_if = "BTreeSet::is_empty"
    )]
    pub inline_imports: BTreeSet<String>,
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub resources: BTreeSet<String>,
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub frames: BTreeSet<String>,
    #[serde(
        default,
        rename = "inlineFrame",
        skip_serializing_if = "std::ops::Not::not"
    )]
    pub inline_frame: bool,
    pub components: BTreeSet<String>,
    #[serde(default)]
    pub exports: BTreeSet<String>,
    pub anchors: usize,
    pub dynamic: bool,
    pub endpoints: BTreeSet<String>,
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub envelopes: BTreeSet<(String, String)>,
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub routes: BTreeSet<String>,
}
static CSS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)(?:url\(\s*|@import\s+)["']?([^"'\s)]+)"#).unwrap());
// Consume strings and comments before looking for a declaration. A label
// containing an example must not pull a second file into the shared graph.
static COMPOSES: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?s)/\*.*?\*/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[;{](?:\s|/\*.*?\*/)*composes\s*:\s*(?:[\w-]+\s+)+from\s+["']([^"'\\\r\n]+)["']"#).unwrap()
});
static INLINE_FRAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\ssrcdoc\s*=").unwrap());
static URL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)\s(?:src|href|poster)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))"#).unwrap()
});
static ID: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"\s(?:id|name|data-testid|aria-label)\s*=\s*["']([^"']+)["']"#).unwrap()
});
static GENERATED: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"\sdata-architect-id\s*=\s*["'](acq-[0-9a-f]{24})["']"#).unwrap()
});

// Match marker values across quote and spacing changes. A marker the author
// had already written in the repository belongs to the source.
pub(super) fn markers(text: &str) -> BTreeSet<String> {
    GENERATED
        .captures_iter(text)
        .map(|m| m[1].to_owned())
        .collect()
}

pub(super) fn generated(original: &str, base: &str) -> BTreeSet<String> {
    let mut ids = markers(base);
    for authored in GENERATED.captures_iter(original) {
        ids.remove(&authored[1]);
    }
    ids
}

pub(super) fn clean(original: &str, base: &str, design: &str) -> String {
    strip(design, &generated(original, base), "")
}

pub(super) fn strip(design: &str, markers: &BTreeSet<String>, original: &str) -> String {
    // An authored value in the destination always belongs to that file,
    // even if another module happened to generate exactly the same ID.
    let protected = self::markers(original);
    GENERATED
        .replace_all(design, |c: &regex::Captures| {
            if markers.contains(&c[1]) && !protected.contains(&c[1]) {
                String::new()
            } else {
                c[0].to_owned()
            }
        })
        .into_owned()
}

// An ordinal is a useful first identity for an unlabelled control, but it
// changes when a sibling is inserted. Match unchanged, unique opening tags
// and their immediate text before computing the three-way merge. Never
// rewrite an authored marker or use the designer's edits as upstream evidence.
pub(super) fn reconcile(base: &str, old: &Source, next: &mut String, new: &Source) {
    if old.facts.anchors == 0 || new.facts.anchors == 0 || base == next.as_str() {
        return;
    }
    fn unique(text: &str) -> BTreeMap<(&str, &str), Option<&str>> {
        let mut keys = BTreeMap::new();
        for cap in GENERATED.captures_iter(text) {
            let marker = cap.get(0).unwrap();
            let Some((_, tag)) = text[..marker.start()].rsplit_once('<') else {
                continue;
            };
            let tail = text[marker.end()..]
                .split(['<', '\n', '\r'])
                .next()
                .unwrap();
            let id = cap.get(1).unwrap().as_str();
            keys.entry((tag, tail.trim()))
                .and_modify(|v| *v = None)
                .or_insert(Some(id));
        }
        keys
    }
    // A project may use the same prefix for its own identifiers. Check the
    // recorded source fingerprints before treating these attributes as ours.
    let original = |text: &str| digest(GENERATED.replace_all(text, "").as_bytes());
    if original(base) != old.hash || original(next) != new.hash {
        return;
    }
    let mut matched = BTreeMap::new();
    if old.hash == new.hash {
        // A new analyzer can remove a spurious annotation and shift every
        // subsequent ordinal. Identical originals give exact byte positions
        // even when two controls have the same tag and label.
        fn positions(text: &str) -> impl Iterator<Item = (usize, &str)> {
            let mut inserted = 0;
            GENERATED.captures_iter(text).map(move |cap| {
                let marker = cap.get(0).unwrap();
                let at = marker.start() - inserted;
                inserted += marker.len();
                (at, cap.get(1).unwrap().as_str())
            })
        }
        let previous = positions(base).collect::<BTreeMap<_, _>>();
        for (at, id) in positions(next) {
            if let Some(&prior) = previous.get(&at) {
                matched.insert(id, prior);
            }
        }
    } else {
        let previous = unique(base);
        for (signature, candidate) in unique(next) {
            if let (Some(id), Some(prior)) = (candidate, previous.get(&signature).copied().flatten()) {
                matched.insert(id, prior);
            }
        }
    }
    if matched.iter().all(|(id, prior)| id == prior) {
        return;
    }
    let reserved = matched.values().copied().collect::<BTreeSet<_>>();
    *next = GENERATED
        .replace_all(next, |cap: &regex::Captures| {
            let id = &cap[1];
            if let Some(prior) = matched.get(id) {
                format!(" data-architect-id=\"{prior}\"")
            } else if reserved.contains(id) {
                // The new sibling was assigned a key retained by a moved element.
                let hash = digest(format!("{}\0{id}", new.hash).as_bytes());
                format!(" data-architect-id=\"acq-{}\"", &hash[..24])
            } else {
                cap[0].to_owned()
            }
        })
        .into_owned();
}

// The opening tag has already been isolated by the HTML walker. For inline
// code use the same raw-text end as that walker and parse JS without injecting
// any JSX annotations into the enclosing HTML.
static INLINE_STYLE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)\sstyle\s*=\s*(?:"([^"]+)"|'([^']+)')"#).unwrap());
static SRCSET: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)\ssrcset\s*=\s*(?:"([^"]+)"|'([^']+)')"#).unwrap());
// Read actual attributes in the opening tag, skipping values such as
// title='type="module"'. A script with src never executes its inline text.
static SCRIPT_ATTR: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?is)\s+([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?"#)
        .unwrap()
});

enum Script {
    Module,
    Classic,
    Inert,
}

fn script(raw: &str) -> Script {
    let mut kind = None;
    for attr in SCRIPT_ATTR.captures_iter(raw) {
        if attr[1].eq_ignore_ascii_case("src") {
            return Script::Inert;
        }
        if kind.is_none() && attr[1].eq_ignore_ascii_case("type") {
            let value = attr
                .iter()
                .skip(2)
                .flatten()
                .next()
                .map_or("", |v| v.as_str());
            kind = Some(value.trim().to_ascii_lowercase());
        }
    }
    match kind.as_deref() {
        Some("module") => Script::Module,
        None | Some("" | "text/javascript" | "application/javascript") => Script::Classic,
        _ => Script::Inert,
    }
}

// Report byte ranges from the actual revision, including any designer edits.
// These ranges are a disposable compiler input and never change saved HTML.
pub(crate) fn script_ranges(src: &str) -> (usize, Vec<[usize; 2]>) {
    let mut modules = vec![];
    let mut fixture_at = None;
    anchors::visit_html(src, |tag, start, end, body| {
        if fixture_at.is_none() {
            fixture_at = match tag {
                "head" => Some(end),
                "body" | "script" | "template" => Some(start),
                _ => None,
            };
        }
        if tag == "script"
            && !body.trim().is_empty()
            && matches!(script(&src[start..end]), Script::Module)
        {
            modules.push([end, end + body.len()]);
        }
    });
    (fixture_at.unwrap_or(src.len()), modules)
}

fn css_imports(text: &str, imports: &mut BTreeSet<String>) {
    imports.extend(CSS.captures_iter(text).map(|cap| cap[1].to_owned()));
}

fn srcset_imports(raw: &str, imports: &mut BTreeSet<String>) {
    for cap in SRCSET.captures_iter(raw) {
        let mut rest = cap.iter().skip(1).flatten().next().unwrap().as_str();
        // Commas inside a data URL are part of the URL. Descriptors end
        // at the next comma. A trailing comma permits an omitted descriptor.
        while !rest.is_empty() {
            rest = rest.trim_start_matches(|c: char| c.is_ascii_whitespace() || c == ',');
            let end = rest
                .find(|c: char| c.is_ascii_whitespace())
                .unwrap_or(rest.len());
            let (url, tail) = rest.split_at(end);
            if !url.is_empty() && !url.starts_with("data:") {
                imports.insert(url.trim_end_matches(',').to_owned());
            }
            rest = if url.ends_with(',') {
                tail
            } else {
                tail.split_once(',').map_or("", |(_, t)| t)
            };
        }
    }
}

fn literal<'a>(n: Node, src: &'a str) -> Option<&'a str> {
    let s = &src[n.byte_range()];
    if !matches!(n.kind(), "string" | "template_string")
        || s.len() < 2
        || n.has_error()
        || n.kind() == "template_string" && s.contains("${")
    {
        return None;
    }
    s.get(1..s.len() - 1)
}

// Frame URLs are diagnostics, never import edges. Do not retain external
// addresses, inline content or query parameters in the acquisition report.
fn frame(url: &str) -> String {
    if url.contains(':') || url.starts_with("//") {
        "external document".into()
    } else if url.contains(['?', '#']) || url.len() > 256 || url.is_empty() {
        "embedded document".into()
    } else {
        url.into()
    }
}

// Read only known branches. Conditions and other expressions are never run.
fn jsx_urls(
    n: Node,
    src: &str,
    bindings: Option<&fetch::Bindings>,
    depth: usize,
    urls: &mut Vec<String>,
) -> bool {
    if depth >= 10 {
        return false;
    }
    match n.kind() {
        "jsx_expression" | "parenthesized_expression" => n
            .named_child(0)
            .is_some_and(|v| jsx_urls(v, src, bindings, depth + 1, urls)),
        "ternary_expression" => {
            let mut complete = true;
            for field in ["consequence", "alternative"] {
                complete &= n
                    .child_by_field_name(field)
                    .is_some_and(|v| jsx_urls(v, src, bindings, depth + 1, urls));
            }
            complete
        }
        _ => {
            if let Some(value) = urls::path(n, src, bindings, false) {
                urls.push(value);
                true
            } else {
                false
            }
        }
    }
}

fn value_wrapper(node: Node) -> bool {
    matches!(
        node.kind(),
        "parenthesized_expression"
            | "await_expression"
            | "as_expression"
            | "satisfies_expression"
            | "non_null_expression"
    )
}

fn outer_value(mut node: Node) -> Node {
    for _ in 0..12 {
        let Some(parent) = node.parent().filter(|n| value_wrapper(*n)) else {
            break;
        };
        node = parent;
    }
    node
}

// Collect uses of one local, sharing the same budget across fetch, response
// and JSON. Do not mix in shadowed names from nested scopes.
fn local_refs<'t>(
    statement: Node<'t>,
    name: Node,
    src: &str,
    budget: &mut usize,
    found: &mut Vec<Node<'t>>,
) -> Option<()> {
    let mut cursor = statement.walk();
    'visit: loop {
        *budget = budget.checked_sub(1)?;
        let n = cursor.node();
        if n.kind() == "identifier" && src[n.byte_range()] == src[name.byte_range()] {
            let usage = outer_value(n);
            if let Some(parent) = usage.parent() {
                let written = matches!(
                    parent.kind(),
                    "assignment_expression" | "augmented_assignment_expression"
                ) && parent.child_by_field_name("left") == Some(usage);
                if written || parent.kind() == "update_expression" {
                    return None;
                }
            }
            found.push(usage);
        }
        let nested = matches!(
            n.kind(),
            "function_expression"
                | "function_declaration"
                | "generator_function_declaration"
                | "class_declaration"
                | "catch_clause"
                | "for_statement"
                | "for_in_statement"
                | "generator_function"
                | "arrow_function"
                | "method_definition"
                | "class"
                | "type_annotation"
        ) || (n.kind() == "statement_block" && n != statement);
        if !nested && cursor.goto_first_child() {
            continue;
        }
        while !cursor.goto_next_sibling() {
            if !cursor.goto_parent() {
                break 'visit;
            }
        }
    }
    Some(())
}

// Follow just one immutable binding in the same statement list. The response
// and its decoded JSON share a bounded search. Do not follow references into
// a nested scope or silently choose a field when the node budget runs out.
fn uses<'t>(value: Node<'t>, src: &str, budget: &mut usize) -> Option<Vec<Node<'t>>> {
    let value = outer_value(value);
    let mut found = vec![value];
    let Some(binding) = value.parent().filter(|n| n.kind() == "variable_declarator") else {
        return Some(found);
    };
    let name = binding.child_by_field_name("name")?;
    let declaration = binding.parent()?;
    if name.kind() != "identifier"
        || binding.child_by_field_name("value") != Some(value)
        || declaration.kind() != "lexical_declaration"
        || !declaration
            .child_by_field_name("kind")
            .is_some_and(|k| k.kind() == "const")
        || !matches!(declaration.parent()?.kind(), "statement_block" | "program")
    {
        return Some(found);
    }
    let mut statement = declaration;
    for _ in 0..16 {
        let Some(next) = statement.next_named_sibling() else {
            break;
        };
        statement = next;
        if !matches!(
            statement.kind(),
            "lexical_declaration" | "expression_statement" | "return_statement"
        ) {
            continue;
        }
        local_refs(statement, name, src, budget, &mut found)?;
        if statement.kind() == "return_statement" {
            break;
        }
    }
    Some(found)
}

fn property<'a>(object: Node, src: &'a str) -> Option<&'a str> {
    let member = object.parent()?;
    if member.kind() != "member_expression" || member.child_by_field_name("object") != Some(object)
    {
        return None;
    }
    Some(&src[member.child_by_field_name("property")?.byte_range()])
}

fn method<'t>(object: Node<'t>, src: &str, name: &str) -> Option<Node<'t>> {
    if property(object, src) != Some(name) {
        return None;
    }
    let member = object.parent()?;
    let call = member.parent()?;
    (call.kind() == "call_expression" && call.child_by_field_name("function") == Some(member))
        .then_some(call)
}

// Recognize the success handler without interpreting its body or guessing
// at external helpers. Skip defaults, rest parameters and recovery branches.
fn then_handler<'t>(object: Node<'t>, src: &str) -> Option<(Node<'t>, Node<'t>, Node<'t>)> {
    let call = method(object, src, "then")?;
    let args = call.child_by_field_name("arguments")?;
    if args.named_child_count() != 1 {
        return None;
    }
    let handler = args.named_child(0)?;
    if !matches!(handler.kind(), "arrow_function" | "function_expression") {
        return None;
    }
    let param = if let Some(parameter) = handler.child_by_field_name("parameter") {
        parameter
    } else {
        let parameters = handler.child_by_field_name("parameters")?;
        if parameters.named_child_count() != 1 {
            return None;
        }
        let p = parameters.named_child(0)?;
        if p.kind() == "required_parameter" && p.child_by_field_name("value").is_none() {
            p.child_by_field_name("pattern")?
        } else {
            p
        }
    };
    if !matches!(param.kind(), "identifier" | "object_pattern") {
        return None;
    }
    Some((call, param, handler.child_by_field_name("body")?))
}

// A common HTTP status guard throws before the JSON return. Accept only the
// direct check on this response, with no alternate return value or mutation.
fn status_guard(guard: Node, param: Node, src: &str) -> Option<()> {
    if guard.kind() != "if_statement" || guard.child_by_field_name("alternative").is_some() {
        return None;
    }
    let condition = guard.child_by_field_name("condition")?.named_child(0)?;
    if condition.kind() != "unary_expression"
        || condition.child_by_field_name("operator")?.kind() != "!"
    {
        return None;
    }
    let ok = condition.child_by_field_name("argument")?;
    let object = ok.child_by_field_name("object")?;
    if object.kind() != "identifier"
        || src[object.byte_range()] != src[param.byte_range()]
        || property(object, src) != Some("ok")
    {
        return None;
    }
    let mut fail = guard.child_by_field_name("consequence")?;
    if fail.kind() == "statement_block" && fail.named_child_count() == 1 {
        fail = fail.named_child(0)?;
    }
    (fail.kind() == "throw_statement").then_some(())
}

// Only pass through a decoder returning exactly its parameter's JSON. A
// transformed result is a different object, even if it has similar fields.
fn json_value<'t>(response: Node<'t>, src: &str) -> Option<Node<'t>> {
    if let Some(decoded) = method(response, src, "json") {
        return Some(decoded);
    }
    let (call, param, mut body) = then_handler(response, src)?;
    if param.kind() != "identifier" {
        return None;
    }
    if body.kind() == "statement_block" {
        let ret = match body.named_child_count() {
            1 => body.named_child(0)?,
            2 => {
                status_guard(body.named_child(0)?, param, src)?;
                body.named_child(1)?
            }
            _ => return None,
        };
        if ret.kind() != "return_statement" {
            return None;
        }
        body = ret.named_child(0)?;
    }
    for _ in 0..12 {
        if !value_wrapper(body) {
            break;
        }
        body = body.named_child(0)?;
    }
    let receiver = body
        .child_by_field_name("function")?
        .child_by_field_name("object")?;
    (receiver.kind() == "identifier"
        && src[receiver.byte_range()] == src[param.byte_range()]
        && method(receiver, src, "json") == Some(body)
        && body.child_by_field_name("arguments")?.named_child_count() == 0)
        .then_some(call)
}

// Only infer an envelope when a JSON consumer selects one known list field.
fn response_field<'a>(n: Node, src: &'a str, endpoint: &str) -> Option<&'a str> {
    let collection = endpoint.rsplit('/').next()?;
    let mut fields = BTreeSet::new();
    let mut observe = |key: &'a str| {
        if matches!(key, "data" | "items" | "results" | "records" | "rows") || key == collection {
            fields.insert(key);
        }
    };
    let mut budget = 768;
    for response in uses(n, src, &mut budget)? {
        let Some(decoded) = json_value(response, src) else {
            continue;
        };
        for value in uses(decoded, src, &mut budget)? {
            let pattern = if let Some((_, parameter, body)) = then_handler(value, src) {
                if parameter.kind() == "identifier" {
                    let mut refs = vec![];
                    local_refs(body, parameter, src, &mut budget, &mut refs)?;
                    for usage in refs {
                        if let Some(key) = property(usage, src) {
                            observe(key);
                        }
                    }
                    continue;
                }
                Some(parameter)
            } else if let Some(key) = property(value, src) {
                observe(key);
                continue;
            } else {
                value
                    .parent()
                    .filter(|n| n.kind() == "variable_declarator")
                    .and_then(|n| n.child_by_field_name("name"))
            };
            if let Some(pattern) = pattern.filter(|n| n.kind() == "object_pattern") {
                let mut cursor = pattern.walk();
                for field in pattern.named_children(&mut cursor) {
                    budget = budget.checked_sub(1)?;
                    let key = field.child_by_field_name("key").unwrap_or(field);
                    observe(&src[key.byte_range()]);
                }
            }
        }
    }
    (fields.len() == 1).then(|| *fields.first().unwrap())
}

fn route_segment(segment: &str) -> bool {
    !segment.is_empty()
        && segment
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
}

fn hash_route(value: &str) -> bool {
    value.len() <= 120
        && value
            .strip_prefix("#/")
            .is_some_and(|path| path.split('/').all(route_segment))
}

fn route(facts: &mut Facts, value: &str) {
    // Ordinary fragments scroll the document. Templates are not destinations.
    if facts.routes.len() < 64 && hash_route(value) {
        facts.routes.insert(value.to_owned());
    }
}

pub(super) fn destination(page: &str, link: &str) -> (String, String, String) {
    let (path, hash) = link.split_at(link.find('#').unwrap_or(link.len()));
    let hash = if hash_route(hash) { hash } else { "" };
    // Omit the entire query if it contains session-specific fields.
    let safe = |field: &str| {
        field.split_once('=').is_some_and(|(key, value)| {
            matches!(key, "page" | "tab" | "section" | "view" | "lang" | "topic")
                && route_segment(value)
        })
    };
    let query = path
        .split_once('?')
        .map(|(_, q)| q)
        .filter(|q| q.len() <= 120 && q.split('&').all(safe))
        .unwrap_or("");
    (page.to_owned(), query.to_owned(), hash.to_owned())
}

fn owner<'a>(mut n: Node, src: &'a str) -> &'a str {
    while let Some(p) = n.parent() {
        if matches!(
            p.kind(),
            "function_declaration"
                | "class_declaration"
                | "variable_declarator"
                | "method_definition"
        ) {
            if let Some(name) = p.child_by_field_name("name") {
                return &src[name.byte_range()];
            }
        }
        n = p;
    }
    ""
}

struct Tags<'a> {
    path: &'a str,
    counts: BTreeMap<String, usize>,
    edits: Vec<(usize, String)>,
}
impl Tags<'_> {
    fn tag(&mut self, tag: &str, scope: &str, raw: &str, pos: usize) {
        if raw.contains("data-architect-id") || tag.contains('.') || tag.contains(':') {
            return;
        }
        let key = ID
            .captures(raw)
            .map(|c| c[1].to_owned())
            .unwrap_or_default();
        let seed = format!("{}\0{scope}\0{tag}\0{key}", self.path);
        let count = self.counts.entry(seed.clone()).or_default();
        let hash = digest(format!("{seed}\0{count}").as_bytes());
        *count += 1;
        self.edits
            .push((pos, format!(" data-architect-id=\"acq-{}\"", &hash[..24])));
    }
}

// Module specifiers and document attributes have different bare-name
// semantics even when they are written in the same HTML file.
fn module_import(facts: &mut Facts, path: &str, name: &str) {
    if matches!(extension(path), "html" | "htm") && !name.starts_with(['.', '/']) {
        facts.inline_imports.insert(name.into());
    } else {
        facts.imports.insert(name.into());
    }
}

fn visit_js(path: &str, src: &str, facts: &mut Facts, tags: &mut Tags) -> Result<()> {
    let mut parser = tree_sitter::Parser::new();
    let language = if path.ends_with(".ts") {
        tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into()
    } else if path.ends_with(".tsx") {
        tree_sitter_typescript::LANGUAGE_TSX.into()
    } else {
        tree_sitter_javascript::LANGUAGE.into()
    };
    parser.set_language(&language)?;
    let tree = parser
        .parse(src, None)
        .context("Browser syntax parser unavailable")?;
    let bindings = fetch::Bindings::collect(tree.root_node(), src, path.ends_with('x'));
    if bindings.is_none() {
        facts.dynamic = true;
    }
    let mut cursor = tree.walk();
    loop {
        let n = cursor.node();
        match n.kind() {
            "import_statement" | "export_statement" => {
                let text = &src[n.byte_range()];
                if !text.starts_with("import type ") && !text.starts_with("export type ") {
                    if let Some(name) = n
                        .child_by_field_name("source")
                        .and_then(|v| literal(v, src))
                    {
                        module_import(facts, path, name);
                    }
                }
            }
            "export_specifier" => {
                let name = n
                    .child_by_field_name("alias")
                    .or_else(|| n.child_by_field_name("name"));
                if let Some(name) = name {
                    let value = &src[name.byte_range()];
                    if value.starts_with(|c: char| c.is_ascii_uppercase())
                        && !src[n.byte_range()].starts_with("type ")
                    {
                        facts.exports.insert(value.into());
                    }
                }
            }
            "binary_expression" | "assignment_expression" => {
                if let (Some(left), Some(right)) = (
                    n.child_by_field_name("left"),
                    n.child_by_field_name("right"),
                ) {
                    if let Some(bindings) = bindings.as_ref() {
                        routes::collect(facts, src, bindings, left, right);
                    }
                }
            }
            "call_expression" | "new_expression" => {
                let call = n
                    .child_by_field_name("function")
                    .or_else(|| n.child_by_field_name("constructor"))
                    .map(|v| &src[v.byte_range()])
                    .unwrap_or("");
                let argument = n
                    .child_by_field_name("arguments")
                    .and_then(|v| v.named_child(0));
                let arg = argument.and_then(|v| literal(v, src));
                if call == "import.meta.glob" {
                    // Preserve individual calls. An exclusion in one group must
                    // never subtract a screen selected by another.
                    if let Some(name) = arg.filter(|s| !s.contains(['*', '{', '!', '?', '['])) {
                        module_import(facts, path, name);
                    } else if let Some(patterns) = globs::patterns(n, src) {
                        facts.globs.insert(patterns);
                    } else {
                        facts.dynamic = true;
                    }
                } else if call == "import"
                    || call == "URL" && src[n.byte_range()].contains("import.meta.url")
                {
                    if let Some(name) = arg.filter(|s| !s.contains('*')) {
                        module_import(facts, path, name);
                    } else {
                        facts.dynamic = true;
                    }
                } else if n.kind() == "call_expression"
                    && n.child_by_field_name("function").is_some_and(|callee| {
                        bindings.as_ref().is_some_and(|b| b.is_fetch(callee, src))
                    })
                {
                    if let Some(path) =
                        argument.and_then(|v| urls::path(v, src, bindings.as_ref(), true))
                    {
                        if !path.contains(':') && urls::asset(&path) {
                            facts.resources.insert(path);
                        } else if path.starts_with('/') && !path.contains(':') && path.len() > 1 {
                            let collection = path.trim_end_matches('/');
                            facts.endpoints.insert(collection.into());
                            if let Some(field) = response_field(n, src, collection) {
                                facts.envelopes.insert((collection.into(), field.into()));
                            }
                        } else {
                            facts.dynamic = true;
                        }
                    } else {
                        facts.dynamic = true;
                    }
                }
            }
            "function_declaration" | "class_declaration" | "variable_declarator"
                if path.ends_with('x') =>
            {
                if let Some(name) = n.child_by_field_name("name") {
                    let value = &src[name.byte_range()];
                    if value.starts_with(|c: char| c.is_ascii_uppercase()) && value.len() <= 128 {
                        facts.components.insert(value.into());
                        let declaration = if n.kind() == "variable_declarator" {
                            n.parent()
                        } else {
                            Some(n)
                        };
                        if let Some(export) = declaration
                            .and_then(|v| v.parent())
                            .filter(|v| v.kind() == "export_statement")
                        {
                            let key = if src[export.byte_range()].starts_with("export default ") {
                                "default"
                            } else {
                                value
                            };
                            facts.exports.insert(key.into());
                        }
                    }
                }
            }
            "jsx_opening_element" | "jsx_self_closing_element" => {
                if let Some(name) = n.child_by_field_name("name") {
                    let tag = &src[name.byte_range()];
                    if matches!(
                        tag,
                        "img" | "source" | "audio" | "video" | "track" | "image" | "a" | "iframe"
                    ) {
                        let mut cursor = n.walk();
                        for attr in n
                            .named_children(&mut cursor)
                            .filter(|v| v.kind() == "jsx_attribute")
                        {
                            if let (Some(key), Some(value)) =
                                (attr.named_child(0), attr.named_child(1))
                            {
                                if tag == "iframe" && &src[key.byte_range()] == "srcDoc" {
                                    facts.inline_frame = true;
                                }
                                if matches!(&src[key.byte_range()], "src" | "poster" | "href") {
                                    let mut urls = Vec::new();
                                    let known =
                                        jsx_urls(value, src, bindings.as_ref(), 0, &mut urls);
                                    if tag == "iframe" {
                                        facts.frames.extend(urls.iter().map(|s| frame(s)));
                                        if !known {
                                            facts.dynamic = true;
                                            facts.frames.insert("dynamic document".into());
                                        }
                                        continue;
                                    }
                                    for url in urls {
                                        if tag == "a" {
                                            route(facts, &url);
                                            if !matches!(
                                                extension(url.split(['?', '#']).next().unwrap()),
                                                "html" | "htm"
                                            ) || url.contains(':')
                                                || url.starts_with("//")
                                            {
                                                continue;
                                            }
                                        }
                                        if !url.starts_with("data:") {
                                            facts.resources.insert(url);
                                        }
                                    }
                                }
                            }
                        }
                        srcset_imports(&src[n.byte_range()], &mut facts.resources);
                    }
                    // A more specific ID from a caller wins through a props spread.
                    if tag.starts_with(|c: char| c.is_ascii_lowercase())
                        || matches!(
                            tag,
                            "Button"
                                | "NavButton"
                                | "IconButton"
                                | "FieldInput"
                                | "ListRow"
                                | "TextField"
                        )
                    {
                        tags.tag(tag, owner(n, src), &src[n.byte_range()], name.end_byte());
                    }
                }
            }
            _ => {}
        }
        if cursor.goto_first_child() {
            continue;
        }
        while !cursor.goto_next_sibling() {
            if !cursor.goto_parent() {
                return Ok(());
            }
        }
    }
}

#[cfg(test)]
fn inspect(path: &str, src: &str) -> Result<(String, Facts)> {
    inspect_with_seed(path, path, src)
}

pub(super) fn inspect_with_seed(path: &str, seed: &str, src: &str) -> Result<(String, Facts)> {
    let mut facts = Facts::default();
    let mut tags = Tags {
        path: seed,
        counts: BTreeMap::new(),
        edits: vec![],
    };
    match extension(path) {
        "html" | "htm" => {
            let mut scripts = String::new();
            let mut modules = vec![];
            anchors::visit_html(src, |tag, start, end, body| {
                let raw = &src[start..end];
                if matches!(tag, "script" | "style") {
                    if tag == "style" {
                        css_imports(body, &mut facts.imports);
                    } else if !body.trim().is_empty() {
                        match script(raw) {
                            Script::Module => modules.push(body),
                            Script::Classic => {
                                scripts.push_str(body);
                                scripts.push_str("\n;\n");
                            }
                            Script::Inert => {}
                        }
                    }
                }
                for cap in INLINE_STYLE.captures_iter(raw) {
                    css_imports(
                        cap.iter().skip(1).flatten().next().unwrap().as_str(),
                        &mut facts.imports,
                    );
                }
                // An inline document is part of the source. It doesn't load a
                // frame URL, even if a fallback src attribute is also present.
                let inline_frame = tag == "iframe" && INLINE_FRAME.is_match(raw);
                facts.inline_frame |= inline_frame;
                if matches!(tag, "img" | "source") {
                    srcset_imports(raw, &mut facts.imports);
                }
                if !inline_frame
                    && matches!(
                        tag,
                        "link"
                            | "script"
                            | "img"
                            | "source"
                            | "video"
                            | "audio"
                            | "a"
                            | "image"
                            | "track"
                            | "iframe"
                    )
                {
                    for cap in URL.captures_iter(raw) {
                        if let Some(v) = cap.iter().skip(1).flatten().next() {
                            let url = v.as_str();
                            if tag == "iframe" {
                                facts.frames.insert(frame(url));
                                continue;
                            }
                            if tag == "a" {
                                route(&mut facts, url);
                            }
                            if tag != "a"
                                || matches!(
                                    extension(url.split(['?', '#']).next().unwrap()),
                                    "html" | "htm"
                                )
                            {
                                facts.imports.insert(url.to_owned());
                            }
                        }
                    }
                }
                if !matches!(
                    tag,
                    "script"
                        | "link"
                        | "meta"
                        | "style"
                        | "title"
                        | "html"
                        | "head"
                        | "body"
                        | "base"
                ) {
                    tags.tag(tag, "", raw, start + 1 + tag.len());
                }
            });
            // Module scripts have private lexical scopes. Classic scripts
            // on the same page still share their global declarations.
            for script in modules
                .into_iter()
                .chain((!scripts.is_empty()).then_some(scripts.as_str()))
            {
                let mut ignored = Tags {
                    path,
                    counts: BTreeMap::new(),
                    edits: vec![],
                };
                visit_js(path, script, &mut facts, &mut ignored)?;
            }
        }
        "css" => {
            css_imports(src, &mut facts.imports);
            if path.to_ascii_lowercase().ends_with(".module.css") {
                facts.imports.extend(
                    COMPOSES
                        .captures_iter(src)
                        .filter_map(|cap| cap.get(1).map(|name| name.as_str().to_owned())),
                );
            }
        }
        "ts" | "tsx" | "js" | "mjs" | "jsx" => visit_js(path, src, &mut facts, &mut tags)?,
        _ => {}
    }
    facts.anchors = tags.edits.len();
    let mut text = String::with_capacity(src.len() + facts.anchors * 56);
    let mut offset = 0;
    for (at, value) in tags.edits {
        text.push_str(&src[offset..at]);
        text.push_str(&value);
        offset = at;
    }
    text.push_str(&src[offset..]);
    Ok((text, facts))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn css_module_composition_follows_local_files_and_ignores_example_text() {
        let css = r#"
          /* .hidden{composes: hidden from "./hidden.module.css"} */
          .base {color:red} .badge {
            composes: base;
            /* Shared rules */ composes: large rounded from './common.module.css';
            background: url(../art.svg);
            composes: other from "../more.module.css";
            composes: imported from global;
            content: "{composes: label from './example.module.css'}";
          }"#;
        let (source, facts) = inspect("ui/title.module.css", css).unwrap();
        assert_eq!(source, css);
        assert_eq!(
            facts.imports,
            BTreeSet::from([
                "./common.module.css".into(),
                "../more.module.css".into(),
                "../art.svg".into()
            ])
        );
        let (_, plain) = inspect("ui/title.css", css).unwrap();
        assert_eq!(plain.imports, BTreeSet::from(["../art.svg".into()]));
    }
    #[test]
    fn only_global_fetch_is_an_http_dependency() {
        let (_,facts)=inspect("view.tsx",r#"
            function panel() {
                fetch('/api/local');
                async function fetch(path:string) { return path; }
            }
            const typed=(fetch:Function)=>fetch('/api/param');
            const local=fetch=>fetch('/api/short');
            function outer(){ if (ready) {var fetch = other;} fetch('/api/var'); }
            { const fetch=read; fetch('/api/block'); window.fetch('/api/explicit'); }
            function nested(window:any, {fetch}:Api){window.fetch('/api/window');fetch('/api/input');}
            try{}catch(fetch){fetch('/api/catch');}
            for(let fetch of handlers)fetch('/api/loop');
            const helper=function fetch(){fetch('/api/internal')};
            const h={fetch(){return fetch('/api/member');}};
            const pass=({source:fetch})=>fetch('/api/alias');
            fetch('/api/real');
        "#).unwrap();
        assert_eq!(
            facts.endpoints,
            BTreeSet::from([
                "/api/explicit".into(),
                "/api/member".into(),
                "/api/real".into()
            ])
        );
        assert!(!facts.dynamic);
        for prefix in [
            "import fetch from 'client';",
            "import {read as fetch} from 'client';",
            "import * as fetch from 'client';",
            "class fetch {}",
            "const {fetch}=other;",
        ] {
            let (_, facts) = inspect(
                "m.js",
                &format!("{prefix} fetch('/api/internal'); globalThis.fetch('/api/tasks');"),
            )
            .unwrap();
            assert_eq!(
                facts.endpoints,
                BTreeSet::from(["/api/tasks".into()]),
                "{prefix}"
            );
        }
    }

    #[test]
    fn immutable_fetch_aliases_retain_data_shapes_and_resources() {
        let (_, facts) = inspect(
            "requests.ts",
            r#"
            import type {fetch} from "types";
            const get=window.fetch, read=fetch;
            const {fetch:send}=globalThis;
            get('/api/library').then(r=>r.json()).then(({rows})=>rows);
            const data=await (await send('/api/queue')).json();
            const count=data.items;
            read('./labels.json');
            function f(get:Function){get('/api/param');}
            { const send=alternative;send('/api/shadowed'); }
            function local(globalThis:any){const call=globalThis.fetch;call('/api/custom');}
            function other(fetch:Function){const call=fetch;call('/api/wrapped');}
            let mutable=fetch;mutable=custom;mutable('/api/ambiguous');
            const obj=other.fetch;obj('/api/property');
            const {fetch:otherRead}=library;otherRead('/api/other');
        "#,
        )
        .unwrap();
        assert_eq!(
            facts.endpoints,
            BTreeSet::from(["/api/library".into(), "/api/queue".into()])
        );
        assert_eq!(
            facts.envelopes,
            BTreeSet::from([
                ("/api/library".into(), "rows".into()),
                ("/api/queue".into(), "items".into())
            ])
        );
        assert_eq!(facts.resources, BTreeSet::from(["./labels.json".into()]));
        assert!(!facts.dynamic);
    }

    #[test]
    fn only_a_matching_bound_receiver_preserves_the_request_argument() {
        let (_, facts) = inspect(
            "view.js",
            r#"
            const read=window.fetch.bind(window);
            const wrong=globalThis.fetch.bind(other);
            const first=window.fetch.bind(window,"/fixed");
            function nested(window){const local=window.fetch.bind(window); local("/private");}
            read("/api/orders"); wrong("/wrong"); first("/decoy");
            const {fetch}=globalThis;fetch("/api/people");
        "#,
        )
        .unwrap();
        assert_eq!(
            facts.endpoints,
            BTreeSet::from(["/api/orders".into(), "/api/people".into()])
        );
    }

    #[test]
    fn inline_modules_are_distinct_from_document_files_and_inert_examples() {
        let html = r#"<!doctype html><title>Messaggi</title>
          <!-- <script type=module>import "hidden";</script> -->
          <script data-example=' type="module" '>window.classic=true</script>
          <script type="application/json">{"label":"<script type=module>"}</script>
          <script type="module" src="boot.js">import "ignored";</script>
          <script type="MODULE">import {version} from "react"; fetch(import.meta.env.BASE_URL+"info.json");</script>
          <script type=module>const heading="Caffè"; import("./next.ts");</script>"#;
        let (stored, facts) = inspect("index.html", html).unwrap();
        assert_eq!(facts.inline_imports, BTreeSet::from(["react".into()]));
        assert_eq!(
            facts.imports,
            BTreeSet::from(["boot.js".into(), "./next.ts".into()])
        );
        assert_eq!(facts.resources, BTreeSet::from(["/info.json".into()]));
        for input in [html, &stored, &stored.replace("Messaggi", "È cambiato ☕")] {
            let (at, modules) = script_ranges(input);
            assert!(input[at..].starts_with("<script data-example"));
            assert_eq!(modules.len(), 2);
            let ranges = modules
                .iter()
                .map(|[a, b]| &input[*a..*b])
                .collect::<Vec<_>>();
            assert!(ranges[0].starts_with("import {version}"));
            assert!(ranges[1].starts_with("const heading"));
            assert!(ranges[1].ends_with("next.ts\");"));
        }
    }

    #[test]
    fn inline_module_bindings_are_private() {
        let (_, facts) = inspect(
            "view.html",
            r#"
            <script type=module>const fetch=local;fetch("/api/private");</script>
            <script type=module>fetch("/api/visible");</script>
            <script>function fetch(key){return key}</script>
            <script>fetch("/api/local");</script>"#,
        )
        .unwrap();
        assert_eq!(facts.endpoints, BTreeSet::from(["/api/visible".into()]));
    }

    #[test]
    fn embedded_documents_are_not_imports() {
        let (_,facts)=inspect("view.tsx",r#"
            const view=<><iframe src={ok ? ("./drawing-layout.html") : ready ? './mermaid-layout.html' : remote()}/>
            <img src={dark ? './dark.svg' : './light.svg'}/></>"#).unwrap();
        assert_eq!(
            facts.frames,
            BTreeSet::from([
                "./drawing-layout.html".into(),
                "./mermaid-layout.html".into(),
                "dynamic document".into()
            ])
        );
        assert!(facts.dynamic);
        assert!(facts.imports.is_empty());
        assert_eq!(
            facts.resources,
            BTreeSet::from(["./dark.svg".into(), "./light.svg".into()])
        );
        let (_,html)=inspect("index.html",r#"<iframe src="inner.html"></iframe><iframe src="https://example.test?token=x"></iframe><iframe src="inner.html?secret"></iframe>"#).unwrap();
        let (_, embedded) = inspect(
            "index.html",
            r#"<iframe src="fallback" srcdoc='<p>Inline</p>'></iframe>"#,
        )
        .unwrap();
        assert!(embedded.inline_frame);
        assert!(embedded.frames.is_empty());
        assert!(html.imports.is_empty());
        assert_eq!(
            html.frames,
            BTreeSet::from([
                "inner.html".into(),
                "external document".into(),
                "embedded document".into()
            ])
        );
    }

    #[test]
    fn recognize_vite_public_files_services_and_optional_queries() {
        let (_,facts)=inspect("view.tsx",r#"
            const root = import.meta.env.BASE_URL;
            const alias = pinned ? "?sha256="+expected : "";
            fetch(import.meta.env.BASE_URL+"kit.zip"+alias);
            fetch(root + "catalog.json" + "?secret=" + token);
            fetch(`${import.meta.env.BASE_URL}info.svg`);
            fetch((root as string)+"notes.md");
            const get=globalThis.fetch;
            get(`${root}api/customers?page=${page}`).then(r=>r.json()).then(data=>show(data.rows));
            fetch(root + "api/people/" + id);
            export function Cover(){return <img src={dark ? root+"dark.svg" : `${root}light.svg`}/>;}
        "#).unwrap();
        assert_eq!(
            facts.resources,
            BTreeSet::from(
                [
                    "/kit.zip",
                    "/catalog.json",
                    "/info.svg",
                    "/notes.md",
                    "/dark.svg",
                    "/light.svg"
                ]
                .map(String::from)
            )
        );
        assert_eq!(
            facts.endpoints,
            BTreeSet::from(["/api/customers".into(), "/api/people".into()])
        );
        assert_eq!(
            facts.envelopes,
            BTreeSet::from([("/api/customers".into(), "rows".into())])
        );
        assert!(!facts.dynamic);
    }

    #[test]
    fn do_not_guess_vite_hosts_or_unknown_path_segments() {
        for value in [
            r#"import.meta.env.VITE_API + "users""#,
            r#"import.meta.env.BASE_URL + "/example.test/answers""#,
            r#"`${base}api/${section}/people`"#,
            r#"base + "thing.zip" + (pinned ? ".part" : "")"#,
            r#"base + "thing.zip" + (pinned ? "?query" : "") + ".part""#,
            r#"base + "thing.zip" + unknown"#,
            r#"base + "thing.zip" + ".tmp" + segment"#,
            r#"base + readPath()"#,
            r#"base + "file\\folder.json""#,
        ] {
            let code = format!("const base=import.meta.env.BASE_URL;fetch({value})");
            let (_, facts) = inspect("main.ts", &code).unwrap();
            assert!(
                facts.resources.is_empty() && facts.endpoints.is_empty() && facts.dynamic,
                "{value}"
            );
        }
        let (_, facts) = inspect(
            "script.js",
            r#"
          const root=import.meta.env.BASE_URL;
          function run(root){ fetch(root+"internal.json"); }
          { let root="/"; fetch(root+"local.svg"); }
          fetch(later+"hidden.svg"); const later=root;
        "#,
        )
        .unwrap();
        assert!(facts.dynamic && facts.resources.is_empty() && facts.endpoints.is_empty());
    }

    #[test]
    fn url_budget_bounds_repeated_initializers() {
        let mut src = String::from("const a0=import.meta.env.BASE_URL;");
        for i in 0..32 {
            src.push_str(&format!("const a{}=a{i}+a{i};", i + 1));
        }
        src.push_str("fetch(a32+'tasks');");
        let (_, facts) = inspect("script.js", &src).unwrap();
        assert!(facts.dynamic && facts.endpoints.is_empty());
    }

    #[test]
    fn infer_only_literal_collections_and_direct_json_fields() {
        let (_, facts) = inspect("app.ts", r#"
          const {items: page, total}=await (await fetch(`/api/products?sort=id&page=${pageIndex}`)).json();
          const people=(await (await window.fetch("/api/people?" + query)).json()).people;
          fetch("/api/users/"+id); fetch(`/api/messages/${index}`);
          fetch(`/api/${section}/more`);fetch(`//cdn/${file}`);fetch(`/api/${tenant}/members?limit=2`);
          fetch(`/static/list.json?v=${id}`); fetch(path);
        "#).unwrap();
        assert_eq!(
            facts.endpoints,
            BTreeSet::from([
                "/api/products".into(),
                "/api/people".into(),
                "/api/users".into(),
                "/api/messages".into()
            ])
        );
        assert_eq!(
            facts.envelopes,
            BTreeSet::from([
                ("/api/products".into(), "items".into()),
                ("/api/people".into(), "people".into())
            ])
        );
        assert_eq!(
            facts.resources,
            BTreeSet::from(["/static/list.json".into()])
        );
        assert!(facts.dynamic);
    }

    #[test]
    fn promise_decoders_follow_local_success_callbacks_without_guessing() {
        let (_, facts) = inspect(
            "app.ts",
            r#"
            fetch("/api/tasks").then(r=>r.json()).then(data=>render(data.items));
            const response = window.fetch("/api/customers?page=2");
            response.then(async (r:Response) => {return await r.json();})
                .then(({customers: people, total})=>render(people,total));
            const payload = await fetch("/api/jobs").then(function(raw){return raw.json()});
            show(payload.records);
            fetch("/api/events").then(r=>r.json()).then(function(result) {
                const title=result.rows.map(row=>row.title);
                const nested=(result:any)=>result.items;
                render(title);
            });
            const catalog = await fetch("/api/catalog");
            catalog.json().then(({results})=>render(results));
            fetch("/api/feed").then(r=>{if(!r.ok){throw Error("offline")} return r.json()}).then(p=>show(p.data));
            fetch("/api/fake").then(r=>{if(!r.ok)return external; return r.json()}).then(p=>show(p.data));
            fetch("/api/ignored").then(r=>other.json()).then(x=>x.rows);
            fetch("/api/nojson").then(r=>r.text()).then(x=>x.data);
            fetch("/api/primitive").then(r=>r.json()).then(xs=>xs.map(x=>x.records));
            fetch("/api/shadow").then(r=>r.json()).then(p=>items.map(p=>p.data));
            fetch("/api/conflict").then(r=>r.json()).then(p=>render(p.results,p.rows));
            fetch("/api/changed").then(r=>r.json()).then(p=>{p=mock; render(p.rows)});
            fetch("/api/rejected").then(r=>r.json(),fail).then(x=>x.data);
            fetch("/api/wrapped").then(r=>wrap(r.json())).then(data=>render(data.rows));
            fetch("/api/unrelated").then(r=>{r.json();return external}).then(p=>p.rows);
            fetch("/api/outer").then(r=>r.json()).then(p=>() => p.items);
        "#,
        )
        .unwrap();
        assert_eq!(
            facts.envelopes,
            BTreeSet::from([
                ("/api/tasks".into(), "items".into()),
                ("/api/customers".into(), "customers".into()),
                ("/api/jobs".into(), "records".into()),
                ("/api/events".into(), "rows".into()),
                ("/api/feed".into(), "data".into()),
                ("/api/catalog".into(), "results".into()),
            ])
        );
        let long=format!("fetch('/api/huge').then(r=>r.json()).then(data=>{{render(data.items);{}render(data.rows);}});","work();".repeat(900));
        assert!(inspect("app.js", &long).unwrap().1.envelopes.is_empty());
    }

    #[test]
    fn response_bindings_are_local_immutable_and_unambiguous() {
        let (_, facts) = inspect(
            "pages.ts",
            r#"
          async function projects(page:number) {
            const response = await fetch(`/api/projects?page=${page}`);
            if (!response.ok) return [];
            const body = await response.json() as {results: string[], total:number};
            const consume = (body: any) => body.records;
            return body.results.map(item => item.toUpperCase());
          }
          async function contacts() {
            const response = await window.fetch("/api/people");
            const { people: names, total } = await response.json();
            return names;
          }
          async function plain() {
            const response = await fetch("/api/tasks");
            const tasks = await response.json();
            return tasks.map(row => row.items);
          }
          const conflict = await (await fetch("/api/unresolved")).json();
          show(conflict.results, conflict.items);
          let changed = await fetch("/api/changed");
          changed = mocked;
          const {records} = await changed.json();
          const skipped = await fetch("/api/shadowed");
          function nested(skipped: Response) { return skipped.json().items; }
          const wrong = await fetch("/api/unused");
          const notJson = await wrong.text();
          show(notJson.items);
        "#,
        )
        .unwrap();
        assert_eq!(
            facts.envelopes,
            BTreeSet::from([
                ("/api/projects".into(), "results".into()),
                ("/api/people".into(), "people".into())
            ])
        );
    }

    #[test]
    fn document_destinations_preserve_safe_views_and_discard_session_queries() {
        let page = "docs/help.html";
        assert_eq!(
            destination(page, "help.html?topic=review&lang=en#/setup"),
            (page.into(), "topic=review&lang=en".into(), "#/setup".into())
        );
        for url in [
            "help.html?topic=review&token=private#top",
            "help.html?topic=a/b",
            "help.html#//other",
        ] {
            assert_eq!(
                destination(page, url),
                (page.into(), String::new(), String::new())
            );
        }
    }

    #[test]
    fn only_concrete_routes_and_local_jsx_pages_become_destinations() {
        let (_, html) = inspect(
            "index.html",
            r##"<a href="#/orders/open">Orders</a>
        <a href="#top">Top</a><a href="#/:id">Dynamic</a><a href="#//other">External</a>
        <script>if (location.hash === "#/recent") window.location.hash="#/orders/open";</script>"##,
        )
        .unwrap();
        assert_eq!(
            html.routes,
            BTreeSet::from(["#/orders/open".into(), "#/recent".into()])
        );
        let (_, jsx) = inspect(
            "app.tsx",
            r##"const view=<><a href="info.html">Page</a>
        <a href="#/people">List</a><a href="https://example.test/a.html">Skip</a></>"##,
        )
        .unwrap();
        assert_eq!(jsx.routes, BTreeSet::from(["#/people".into()]));
        assert_eq!(jsx.resources, BTreeSet::from(["info.html".into()]));
    }

    #[test]
    fn longer_closing_names_do_not_end_html_text_or_inline_dependencies() {
        let html = r#"<title>Guide to </title-bar> and <nav></TITLE>
        <style>.legend::before{content:"</style-guide><em>Theme</em>"}
        body{background:url(./paper.svg)}</STYLE >
        <script type="module">const item="<script-card>Invoice</script-card><button>Open</button>";
        import {label} from "./summary.js";</ScRiPt>
        <textarea><textarea-field>Notes</textarea-field><strong>Draft</strong></textarea>
        <button>Copy sample</button>"#;
        let (text, facts) = inspect("index.html", html).unwrap();
        assert_eq!(facts.anchors, 2);
        assert_eq!(facts.imports, BTreeSet::from(["./paper.svg".into(), "./summary.js".into()]));
        let (_, modules) = script_ranges(html);
        assert_eq!(modules, [[html.find("const item=").unwrap(), html.find("</ScRiPt>").unwrap()]]);
        assert!(text.contains(r#"</script-card><button>Open</button>""#));
        assert!(text.contains(r#"</style-guide><em>Theme</em>""#));
        assert!(text.contains("</title-bar> and <nav></TITLE>"));
        assert!(text.contains("</textarea-field><strong>Draft</strong>"));
        assert!(text.contains("<textarea data-architect-id="));
        assert!(text.contains("<button data-architect-id="));
        assert_eq!(clean(html, &text, &text), html);
    }

    #[test]
    fn inline_code_respects_raw_text_and_collects_document_assets() {
        let html = r#"<style>@import "./base.css"; body{background:url(./paper.svg)}</style>
        <script type="application/json">{"template":"<button>"}</script>
        <!-- <script>fetch("/private")</script> -->
        <script TYPE="module">import {label} from "./ui.js"; fetch("/api/tasks?limit=1");</script>
        <script>fetch("./data.json"); const example = "<button>Click</button>";</script>
        <img src="first.svg" srcset="data:image/svg+xml;base64,YQ== 1x, second.svg 2x, third.svg 3x">
        <a href="info.html?lang=en">Help</a>
        <button style="background:url(./tile.svg)">Open</button>"#;
        let (text, facts) = inspect("index.html", html).unwrap();
        assert_eq!(clean(html, &text, &text), html);
        assert_eq!(facts.anchors, 3);
        assert_eq!(facts.endpoints, BTreeSet::from(["/api/tasks".into()]));
        assert_eq!(facts.resources, BTreeSet::from(["./data.json".into()]));
        assert_eq!(
            facts.imports,
            [
                "./base.css",
                "./paper.svg",
                "./tile.svg",
                "./ui.js",
                "first.svg",
                "second.svg",
                "third.svg",
                "info.html?lang=en"
            ]
            .into_iter()
            .map(String::from)
            .collect()
        );
    }

    #[test]
    fn reanalysis_preserves_real_picker_ids_when_source_bytes_are_unchanged() {
        let html = r#"<script>const item="</script-card><button>Save</button>"</script><button>Save</button>"#;
        // The previous analysis treated a button inside a string as the first sibling.
        let base = concat!(
            r#"<script>const item="</script-card><button data-architect-id="acq-111111111111111111111111">Save</button>"</script>"#,
            r#"<button data-architect-id="acq-222222222222222222222222">Save</button>"#
        );
        let (mut text, facts) = inspect("index.html", html).unwrap();
        let current = Source { hash: digest(html.as_bytes()), anchor_seed: None, facts };
        let previous = Source {
            hash: current.hash.clone(),
            anchor_seed: None,
            facts: Facts { anchors: 2, ..Facts::default() },
        };
        reconcile(base, &previous, &mut text, &current);
        assert_eq!(markers(&text), BTreeSet::from(["acq-222222222222222222222222".into()]));
        assert_eq!(clean(html, &text, &text), html);
    }

    #[test]
    fn refresh_preserves_unique_reordered_jsx_and_authored_controls() {
        let inspect_source = |text: &str| {
            let (annotated, facts) = inspect("Menu.tsx", text).unwrap();
            (
                annotated,
                Source {
                    hash: digest(text.as_bytes()),
                    anchor_seed: None,
                    facts,
                },
            )
        };
        let (base, old) = inspect_source(
            r#"const Menu=()=> <><button>Open</button><button>Archive</button><button data-architect-id="user">Done</button></>"#,
        );
        let fresh = r#"const Menu=()=> <><button>Archive</button><button>New</button><button>Open</button><button data-architect-id="user">Done</button></>"#;
        let (mut text, new) = inspect_source(fresh);
        reconcile(&base, &old, &mut text, &new);
        let ids = |s: &str| {
            GENERATED
                .captures_iter(s)
                .map(|c| c[1].to_owned())
                .collect::<Vec<_>>()
        };
        let original = ids(&base);
        let current = ids(&text);
        assert_eq!(current[0], original[1]);
        assert_eq!(current[2], original[0]);
        assert!(!original.contains(&current[1]));
        assert_eq!(clean(fresh, &text, &text), fresh);
    }

    #[test]
    fn export_preserves_authored_ids_and_removes_formatted_picker_ids() {
        let authored =
            r#"<p data-architect-id="acq-123456789012345678901234">Title</p><button>OK</button>"#;
        let (base, _) = inspect("index.html", authored).unwrap();
        let updated = base
            .replace("button data-architect-id=", "button data-architect-id = ")
            .replace(">OK</", ">Save</");
        assert_eq!(
            clean(authored, &base, &updated),
            authored.replace(">OK</", ">Save</")
        );
    }

    #[test]
    fn preserve_authored_values_even_when_another_file_generated_the_same_id() {
        let source = "<button>Run</button>";
        let (base, _) = inspect("A.tsx", source).unwrap();
        let generated = generated(source, &base);
        let other = base.replace("Run", "Test");
        assert_eq!(strip(&other, &generated, &base), other);
        assert_eq!(strip(&other, &generated, ""), "<button>Test</button>");
    }

    #[test]
    fn jsx_asset_paths_resolve_from_the_document() {
        let (_, facts) = inspect("src/View.tsx",r#"import icon from "./icon.svg"; export const View=()=> <img src="cover.svg" srcSet="one.svg 1x, two.svg 2x"/>;"#).unwrap();
        assert_eq!(facts.imports, BTreeSet::from(["./icon.svg".into()]));
        assert_eq!(
            facts.resources,
            BTreeSet::from(["cover.svg".into(), "one.svg".into(), "two.svg".into()])
        );
    }
}
