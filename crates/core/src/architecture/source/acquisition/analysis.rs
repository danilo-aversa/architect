//! Syntax inspection only. Never load a target package, build plugin or preload.
use super::*;
use regex::Regex;
use std::sync::LazyLock;
use tree_sitter::Node;

#[derive(Default, serde::Serialize, serde::Deserialize, Clone)]
pub(super) struct Facts {
    pub imports: BTreeSet<String>,
    pub components: BTreeSet<String>,
    #[serde(default)]
    pub exports: BTreeSet<String>,
    pub anchors: usize,
    pub dynamic: bool,
    pub endpoints: BTreeSet<String>,
}
static CSS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)(?:url\(\s*|@import\s+)["']?([^"'\s)]+)"#).unwrap());
static URL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)\s(?:src|href|poster)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))"#).unwrap()
});
static ID: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"\s(?:id|name|data-testid|aria-label)\s*=\s*["']([^"']+)["']"#).unwrap()
});
static GENERATED: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#" data-architect-id="acq-[0-9a-f]{24}""#).unwrap());

pub(super) fn clean(base: &str, design: &str) -> String {
    let markers = GENERATED
        .find_iter(base)
        .map(|m| m.as_str())
        .collect::<BTreeSet<_>>();
    GENERATED
        .replace_all(design, |c: &regex::Captures| {
            if markers.contains(&c[0]) {
                String::new()
            } else {
                c[0].to_owned()
            }
        })
        .into_owned()
}

fn literal<'a>(n: Node, src: &'a str) -> Option<&'a str> {
    let s = &src[n.byte_range()];
    (s.len() >= 2 && (n.kind() == "string" || n.kind() == "template_string" && !s.contains('$')))
        .then(|| &s[1..s.len() - 1])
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
                        facts.imports.insert(name.into());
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
            "call_expression" | "new_expression" => {
                let call = n
                    .child_by_field_name("function")
                    .or_else(|| n.child_by_field_name("constructor"))
                    .map(|v| &src[v.byte_range()])
                    .unwrap_or("");
                let arg = n
                    .child_by_field_name("arguments")
                    .and_then(|v| v.named_child(0))
                    .and_then(|v| literal(v, src));
                if matches!(call, "import" | "import.meta.glob")
                    || call == "URL" && src[n.byte_range()].contains("import.meta.url")
                {
                    if let Some(name) = arg.filter(|s| !s.contains('*')) {
                        facts.imports.insert(name.into());
                    } else {
                        facts.dynamic = true;
                    }
                } else if matches!(call, "fetch" | "window.fetch") {
                    if let Some(endpoint) =
                        arg.filter(|s| s.starts_with('/') && !s.starts_with("//"))
                    {
                        facts
                            .endpoints
                            .insert(endpoint.split('?').next().unwrap().into());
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

pub(super) fn inspect(path: &str, src: &str) -> Result<(String, Facts)> {
    let mut facts = Facts::default();
    let mut tags = Tags {
        path,
        counts: BTreeMap::new(),
        edits: vec![],
    };
    match extension(path) {
        "html" | "htm" => {
            anchors::visit_html(src, |tag, start, end| {
                let raw = &src[start..end];
                if matches!(
                    tag,
                    "link" | "script" | "img" | "source" | "video" | "audio" | "a"
                ) {
                    for cap in URL.captures_iter(raw) {
                        if let Some(v) = cap.iter().skip(1).flatten().next() {
                            let url = v.as_str();
                            if tag != "a" || url.ends_with(".html") || url.ends_with(".htm") {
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
        }
        "css" => {
            for cap in CSS.captures_iter(src) {
                facts.imports.insert(cap[1].into());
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
