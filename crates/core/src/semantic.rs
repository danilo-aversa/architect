//! Syntax-derived observations only. No compiler, runtime, configuration execution,
//! or claims about type resolution. Ranges refer to the exact input fingerprint.
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tree_sitter::{Language, Node, Parser};
use serde_json::{json, Value};

pub(crate) const MAX_PARSE_BYTES: usize = 256 * 1024;
const MAX_NODES: usize = 120_000;
pub(crate) const MAX_FACTS_PER_FILE: usize = 512;
pub(crate) const MAX_FACTS_TOTAL: usize = 100_000;
pub(crate) const MAX_CALLS_TOTAL: usize = 100_000;
pub(crate) const MAX_CALLS_PER_FILE: usize = 256;
pub(crate) const MAX_REFERENCES_PER_FILE: usize = 256;
pub(crate) const MAX_REFERENCES_TOTAL: usize = 100_000;
const MAX_NAME_BYTES: usize = 256;
pub(crate) const VERSION: &str = "syntax-v6/ts0.25.10-rs0.24.2-js0.23.1-ts0.23.2";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Grammar { Rust, JavaScript, TypeScript, Tsx }
impl Grammar {
    pub(crate) fn for_path(path: &str) -> Option<Self> {
        match Path::new(path).extension()?.to_str()?.to_ascii_lowercase().as_str() {
            "rs" => Some(Self::Rust),
            "js"|"jsx"|"mjs"|"cjs" => Some(Self::JavaScript),
            "ts"|"mts"|"cts" => Some(Self::TypeScript),
            "tsx" => Some(Self::Tsx),
            _ => None,
        }
    }
    fn language(self) -> Language {
        match self {
            Self::Rust => tree_sitter_rust::LANGUAGE.into(),
            Self::JavaScript => tree_sitter_javascript::LANGUAGE.into(),
            Self::TypeScript => tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into(),
            Self::Tsx => tree_sitter_typescript::LANGUAGE_TSX.into(),
        }
    }
    pub(crate) fn supports_type_references(self) -> bool {
        matches!(self, Self::Rust | Self::TypeScript | Self::Tsx)
    }
    pub(crate) fn label(self) -> &'static str {
        match self { Self::Rust=>"Rust",Self::JavaScript=>"JavaScript",Self::TypeScript=>"TypeScript",Self::Tsx=>"TSX" }
    }
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Range { pub start:usize, pub end:usize, pub line:usize, pub column:usize }
impl Range {
    fn of(n:Node<'_>) -> Self {
        let p=n.start_position();
        Self{start:n.start_byte(),end:n.end_byte(),line:p.row+1,column:p.column+1}
    }
    pub(crate) fn json(&self)->Value {
        json!({"startByte":self.start,"endByte":self.end,"line":self.line,"byteColumn":self.column})
    }
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Fact {
    pub kind: &'static str,
    pub name: String,
    pub name_words: Option<Box<str>>,
    pub range: Range,
    pub declaration: Range,
    pub is_import: bool,
    pub relative_literal: bool,
    pub rust_scope: Option<RustScope>,
}
impl Fact {
    pub(crate) fn cache_json(&self) -> Value {
        let mut value=self.json();
        if let Some(scope)=&self.rust_scope {
            value["rustScope"]=json!({"modules":scope.modules,"module":scope.module.as_ref().map(|m|json!({
                "inline":m.inline,"path":m.path,"conditional":m.conditional,"opaque":m.opaque
            }))});
        }
        value
    }
    pub(crate) fn json(&self)->Value {
        json!({"kind":self.kind,"name":self.name,"range":self.range.json(),"declarationRange":self.declaration.json(),
            "evidence":"syntax","isImport":self.is_import})
    }
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct RustScope {
    pub modules: Vec<String>,
    pub module: Option<RustModule>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct RustModule {
    pub inline: bool,
    pub path: Option<String>,
    pub conditional: bool,
    pub opaque: bool,
}

pub(crate) fn rust_name(value: &str) -> Option<&str> {
    let value = value.strip_prefix("r#").unwrap_or(value);
    let mut chars = value.chars();
    let first = chars.next()?;
    ((first == '_' || first.is_alphabetic())
        && chars.all(|ch| ch == '_' || ch.is_alphanumeric())
        && value.len() <= MAX_NAME_BYTES)
        .then_some(value)
}

fn rust_scope(n: Node<'_>, source: &[u8]) -> Option<RustScope> {
    let mut scope = Vec::new();
    let mut ancestor = n.parent()?;
    loop {
        match ancestor.kind() {
            "source_file" => break,
            "declaration_list" => {
                let owner = ancestor.parent()?;
                if owner.kind() != "mod_item" || scope.len() >= 24 { return None; }
                scope.push(rust_name(text(owner.child_by_field_name("name")?, source)?)?.to_owned());
                ancestor = owner.parent()?;
            }
            _ => return None,
        }
    }
    scope.reverse();
    let module = (n.kind() == "mod_item").then(|| {
        let inline = n.child_by_field_name("body").is_some();
        let mut info = RustModule { inline, path: None, conditional: false, opaque: false };
        let mut previous = n.prev_named_sibling();
        while let Some(node) = previous {
            previous = node.prev_named_sibling();
            if matches!(node.kind(), "line_comment" | "block_comment") { continue; }
            if node.kind() != "attribute_item" { break; }
            let Some(attr) = node.named_child(0) else { continue; };
            let attr_name = attr.named_child(0).and_then(|name| text(name, source));
            match attr_name {
                Some("cfg") => info.conditional = true,
                Some("cfg_attr") => { info.conditional = true; info.opaque = true; }
                Some("path") => {
                    let path = attr.child_by_field_name("value")
                        .and_then(|value| text(value, source))
                        .and_then(|value| value.strip_prefix('"')?.strip_suffix('"'))
                        .filter(|value| !value.is_empty() && value.len()<=512
                            && !value.contains(['\\',':','\0']) && !value.starts_with('/'));
                    if inline || path.is_none() || info.path.is_some() {
                        info.opaque = true;
                    } else {
                        info.path = path.map(str::to_owned);
                    }
                }
                _ => {}
            }
        }
        info
    });
    Some(RustScope { modules: scope, module })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Analysis {
    pub grammar: Grammar,
    pub facts: Vec<Fact>,
    pub calls: Vec<Fact>,
    pub calls_partial: bool,
    pub references: Vec<Fact>,
    pub references_partial: bool,
    pub status: &'static str,
    pub syntax_errors: bool,
}
impl Analysis {
    fn empty(grammar:Grammar,status:&'static str)->Self {
        Self{grammar,facts:Vec::new(),calls:Vec::new(),calls_partial:true,references:Vec::new(),references_partial:grammar.supports_type_references(),status,syntax_errors:false}
    }
}
fn text<'a>(n:Node<'_>,source:&'a [u8])->Option<&'a str>{
    if n.is_missing()||n.is_error(){return None;}
    n.utf8_text(source).ok()
}
fn name(n:Node<'_>,source:&[u8])->Option<String>{
    let s=text(n,source)?;
    if s.is_empty()||s.len()>MAX_NAME_BYTES||s.chars().any(char::is_control){return None;}
    Some(s.to_owned())
}
fn symbol(n:Node<'_>,g:Grammar,source:&[u8])->Option<Fact>{
    let k=match g {
        Grammar::Rust=>match n.kind(){
            "function_item"|"function_signature_item"=>"function","struct_item"=>"struct","enum_item"=>"enum",
            "union_item"=>"union","trait_item"=>"trait","type_item"|"associated_type"=>"type",
            "const_item"=>"constant","static_item"=>"static","mod_item"=>"module","macro_definition"=>"macro",
            _=>return None,
        },
        _=>match n.kind(){
            "function_declaration"|"generator_function_declaration"|"function_signature"=>"function",
            "class_declaration"|"abstract_class_declaration"=>"class","interface_declaration"=>"interface",
            "type_alias_declaration"=>"type","enum_declaration"=>"enum","method_definition"|"method_signature"=>"method",
            "variable_declarator"=>{
                let value=n.child_by_field_name("value");
                if value.is_some_and(|v|matches!(v.kind(),"arrow_function"|"function_expression"|"generator_function")){"function"}
                else{"variable"}
            },
            _=>return None,
        }
    };
    let ident=n.child_by_field_name("name")?;
    // Destructuring and computed properties require a different model. Do not invent names.
    if !matches!(ident.kind(),"identifier"|"type_identifier"|"property_identifier"|"private_property_identifier"){return None;}
    let name = name(ident, source)?;
    Some(Fact{kind:k,name_words:crate::identifier_search::words(&name),name,range:Range::of(ident),declaration:Range::of(n),is_import:false,relative_literal:false,rust_scope:None})
}
fn literal(n:Node<'_>,source:&[u8])->Option<(String,bool)>{
    if n.kind()!="string"{return None;}
    let raw=text(n,source)?;
    let first=raw.as_bytes().first().copied()?;
    if raw.len()<2||!matches!(first,b'\''|b'"')||raw.as_bytes().last()!=Some(&first){return None;}
    let content=&raw[1..raw.len()-1];
    if content.is_empty()||content.len()>MAX_NAME_BYTES||content.chars().any(char::is_control){return None;}
    // Escapes are deliberately not decoded: retain observed text but never resolve it.
    let relative=!content.contains('\\')&&(content.starts_with("./")||content.starts_with("../"));
    Some((content.to_owned(),relative))
}
fn import(n:Node<'_>,g:Grammar,source:&[u8])->Option<Fact>{
    let (kind,target,value,relative)=match g{
        Grammar::Rust=>{
            if n.kind()!="use_declaration"{return None;}
            let target=n.child_by_field_name("argument")?;
            let value=text(target,source)?;
            if value.is_empty() || value.len()>MAX_NAME_BYTES
                || value.chars().any(|ch|ch.is_control()&&!matches!(ch,'\r'|'\n'|'\t')){return None;}
            ("use",target,value.to_owned(),false)
        },
        _=>{
            // ESM import/export-from only. Dynamic import and require may be shadowed
            // or computed and are deliberately not resolved in this version.
            let kind=match n.kind(){"import_statement"=>"import","export_statement"=>"re-export",_=>return None};
            let target=n.child_by_field_name("source")?;
            let (value,relative)=literal(target,source)?;
            (kind,target,value,relative)
        }
    };
    Some(Fact{kind,name_words:crate::identifier_search::words(&value),name:value,range:Range::of(target),declaration:Range::of(n),is_import:true,relative_literal:relative,rust_scope:None})
}
// The terminal name is observed syntax, not a resolved function identity.
// Computed, indirect, macro and dynamically selected callees are omitted.
fn call(n:Node<'_>,source:&[u8])->Option<Fact>{
    if n.kind()!="call_expression"{return None;}
    let mut callee=n.child_by_field_name("function")?;
    for _ in 0..8{
        match callee.kind(){
            "identifier"|"field_identifier"|"property_identifier"|"private_property_identifier"=>{
                let name = name(callee, source)?;
                return Some(Fact{kind:"call",name_words:crate::identifier_search::words(&name),name,range:Range::of(callee),declaration:Range::of(n),is_import:false,relative_literal:false,rust_scope:None});
            }
            "scoped_identifier"=>callee=callee.child_by_field_name("name")?,
            "field_expression"=>callee=callee.child_by_field_name("field")?,
            "member_expression"=>callee=callee.child_by_field_name("property")?,
            "generic_function"=>callee=callee.child_by_field_name("function")?,
            _=>return None,
        }
    }
    None
}
/// Identify a Rust type spelling in the AST, including named constructions and patterns.
fn rust_reference(node: Node<'_>, source: &[u8]) -> Option<Fact> {
    if !matches!(node.kind(), "type_identifier" | "identifier") {
        return None;
    }

    let mut expression = node;
    let mut parent = expression.parent()?;
    // Only climb fields that wrap the same name. Generic arguments are separate uses.
    for _ in 0..4 {
        let field = match parent.kind() {
            "scoped_type_identifier" | "scoped_identifier" => "name",
            "generic_type" | "generic_type_with_turbofish" => "type",
            _ => break,
        };
        if parent.child_by_field_name(field) != Some(expression) {
            break;
        }
        expression = parent;
        parent = expression.parent()?;
    }

    let kind = match parent.kind() {
        "struct_expression" if parent.child_by_field_name("name") == Some(expression) => "struct construction",
        "struct_pattern" | "tuple_struct_pattern" if parent.child_by_field_name("type") == Some(expression) => "struct pattern",
        "struct_item" | "enum_item" | "union_item" | "trait_item" | "type_item" | "associated_type"
        | "type_parameter" | "enum_variant" if parent.child_by_field_name("name") == Some(expression) => return None,
        _ if node.kind() == "type_identifier" => "type use",
        _ => return None,
    };
    reference_fact(kind, node, expression, source)
}

fn typescript_reference(node: Node<'_>, source: &[u8]) -> Option<Fact> {
    if node.kind() != "type_identifier" {
        return None;
    }
    let parent = node.parent()?;
    match parent.kind() {
        "abstract_class_declaration" | "class_declaration" | "class" | "interface_declaration"
        | "type_alias_declaration" | "type_parameter" | "mapped_type_clause"
            if parent.child_by_field_name("name") == Some(node) => return None,
        "infer_type" => {
            let mut cursor = parent.walk();
            if parent.named_children(&mut cursor).find(|child| !child.is_extra()) == Some(node) {
                return None;
            }
        }
        _ => {}
    }
    let expression = if parent.kind() == "nested_type_identifier" { parent } else { node };
    reference_fact("type use", node, expression, source)
}

fn reference_fact(kind: &'static str, node: Node<'_>, expression: Node<'_>, source: &[u8]) -> Option<Fact> {
    let name = name(node, source)?;
    Some(Fact {
        kind,
        name_words: crate::identifier_search::words(&name),
        name,
        range: Range::of(node),
        declaration: Range::of(expression),
        is_import: false,
        relative_literal: false,
        rust_scope: None,
    })
}

// The pinned TS/TSX lexer consumes ?. before a digit as optional chaining.
// Retry a failed parse with whitespace before the fraction. Undo the inserted
// bytes on the tree so every observation still addresses the original source.
#[allow(deprecated)]
fn decimal_conditionals(parser: &mut Parser, source: &[u8], cancel: &AtomicBool, started: Instant) -> Option<tree_sitter::Tree> {
    use tree_sitter::{InputEdit, Point};
    let remaining = || Duration::from_millis(150).checked_sub(started.elapsed());
    const MAX_EDITS: usize = 64;
    let mut edits = Vec::new();
    let mut spaced = Vec::new();
    let mut from = 0;
    let mut row = 0;
    let mut line_start = 0;
    for (i, bytes) in source.windows(3).enumerate() {
        if !bytes.starts_with(b"?.") || !bytes[2].is_ascii_digit() { continue; }
        if edits.len() >= MAX_EDITS || cancel.load(Ordering::Relaxed) { return None; }
        for &byte in &source[from..=i] {
            spaced.push(byte);
            if byte == b'\n' { row += 1; line_start = spaced.len(); }
        }
        let at = spaced.len();
        let point = Point::new(row, at - line_start);
        edits.push(InputEdit {
            start_byte: at, old_end_byte: at + 1, new_end_byte: at,
            start_position: point, old_end_position: Point::new(row, point.column + 1), new_end_position: point,
        });
        spaced.push(b' ');
        from = i + 1;
    }
    if edits.is_empty() { return None; }
    spaced.extend_from_slice(&source[from..]);
    parser.set_timeout_micros(remaining()?.as_micros().max(1) as u64);
    let mut tree = parser.parse(&spaced, None)?;
    if tree.root_node().has_error() { return None; }
    for edit in edits.iter().rev() {
        if cancel.load(Ordering::Relaxed) || remaining().is_none() { return None; }
        tree.edit(edit);
    }
    Some(tree)
}

#[allow(deprecated)]
pub(crate) fn analyze(grammar:Grammar,source:&[u8],cancel:&AtomicBool,max_facts:usize)->Analysis{
    if source.len()>MAX_PARSE_BYTES{return Analysis::empty(grammar,"too-large");}
    if max_facts==0{return Analysis::empty(grammar,"budget");}
    if cancel.load(Ordering::Relaxed){return Analysis::empty(grammar,"cancelled");}
    let mut parser=Parser::new();
    if parser.set_language(&grammar.language()).is_err(){return Analysis::empty(grammar,"grammar-error");}
    // Supported in the pinned Tree-sitter version. A fresh parser prevents timeout
    // state from contaminating the next file. Cancellation is checked between files.
    parser.set_timeout_micros(150_000);
    let started = Instant::now();
    let Some(mut tree)=parser.parse(source,None)else{return Analysis::empty(grammar,"parse-timeout");};
    if tree.root_node().has_error() && matches!(grammar, Grammar::TypeScript | Grammar::Tsx) {
        if let Some(recovered) = decimal_conditionals(&mut parser, source, cancel, started) {
            tree = recovered;
        }
    }
    let root=tree.root_node();let syntax_errors=root.has_error();
    let mut result=Analysis{grammar,facts:Vec::new(),calls:Vec::new(),calls_partial:syntax_errors,references:Vec::new(),references_partial:grammar.supports_type_references()&&syntax_errors,status:"complete",syntax_errors};
    let max=max_facts.min(MAX_FACTS_PER_FILE);
    let start=Instant::now();
    // Iterative cursor traversal: memory use does not depend on nesting depth.
    let mut cursor=root.walk();let mut count=0usize;
    loop {
        if count>=MAX_NODES||start.elapsed()>Duration::from_millis(150)||cancel.load(Ordering::Relaxed){result.status="partial";result.calls_partial=true;result.references_partial=grammar.supports_type_references();break;}
        count+=1;
        let n=cursor.node();
        // Skip error subtrees, comments and literal contents. Recovered valid
        // declarations outside an error subtree are still marked as such at file level.
        let skip=n.is_error()||n.is_missing()||matches!(n.kind(),"comment"|"line_comment"|"block_comment"|"string"|"string_literal"|"raw_string_literal"|"template_string"|"token_tree");
        if !skip{
            let fact=if !n.has_error(){import(n,grammar,source).or_else(||symbol(n,grammar,source))}else{None};
            if let Some(mut f)=fact{
                if grammar==Grammar::Rust { f.rust_scope=rust_scope(n,source); }
                if result.facts.len()>=max{result.status="partial";}else{result.facts.push(f);}
            }
            if !n.has_error(){if let Some(f)=call(n,source){if result.calls.len()<MAX_CALLS_PER_FILE{result.calls.push(f);}else{result.calls_partial=true;}}}
            if grammar.supports_type_references() && !n.has_error() {
                let reference = match grammar {
                    Grammar::Rust => rust_reference(n, source),
                    Grammar::TypeScript | Grammar::Tsx => typescript_reference(n, source),
                    Grammar::JavaScript => None,
                };
                if let Some(reference) = reference {
                    if result.references.len() < MAX_REFERENCES_PER_FILE {
                        result.references.push(reference);
                    } else {
                        result.references_partial = true;
                    }
                }
            }
            if cursor.goto_first_child(){continue;}
        }
        loop{
            if cursor.goto_next_sibling(){break;}
            if !cursor.goto_parent(){return result;}
        }
    }
    result
}
/// Only a normalized relative literal may produce a candidate. No filesystem
/// probing or alias/package resolution. Never walk above the attached root.
pub(crate) fn relative_base(from:&str,specifier:&str)->Option<String>{
    if !(specifier.starts_with("./")||specifier.starts_with("../"))||specifier.contains(['\\',':','?','#','\0']){return None;}
    let mut parts:Vec<&str>=from.split('/').collect();parts.pop()?;
    for part in specifier.split('/'){
        match part{""|"."=>{},".."=>{parts.pop()?;},v=>parts.push(v)}
    }
    if parts.is_empty(){return None;}
    Some(parts.join("/"))
}
#[cfg(test)]
mod tests{
    use super::*;
    fn parse(g:Grammar,src:&str)->Analysis{analyze(g,src.as_bytes(),&AtomicBool::new(false),512)}
    #[test]fn rust_observations_and_utf8_ranges(){
        let src="// fn fake() {}\nuse crate::core::Thing;\nstruct Real;\nimpl Real { fn actual(&self) {} }\nconst LABEL:&str=\"🌊\";\nfn later() {}";
        let a=parse(Grammar::Rust,src);assert!(!a.syntax_errors);assert_eq!(a.status,"complete");
        assert!(a.facts.iter().any(|f|f.name=="Real"&&f.kind=="struct"));
        assert!(a.facts.iter().any(|f|f.name=="crate::core::Thing"&&f.is_import));
        assert!(a.facts.iter().any(|f|f.name=="actual"));assert!(!a.facts.iter().any(|f|f.name=="fake"));
        for f in &a.facts{assert_eq!(&src[f.range.start..f.range.end],f.name);assert!(f.declaration.start<=f.range.start&&f.range.end<=f.declaration.end);}
        let later=a.facts.iter().find(|f|f.name=="later").unwrap();assert_eq!(later.range.line,6);assert_eq!(later.range.column,4);
    }
    #[test]
    fn compact_decimal_conditionals_keep_declarations_and_original_ranges() {
        for (grammar, expr) in [
            (Grammar::TypeScript, "dim?.5:1"),
            (Grammar::Tsx, "<div style={{opacity:dim?.5:1}} />"),
            (Grammar::TypeScript, "dim?.05:other?.25e-2:1"),
        ] {
            let src=format!("/* 🌊 */ export function opacity(dim:boolean){{return {expr}}} export function later(){{return api?.get()}}");
            let a=parse(grammar,&src);
            assert!(!a.syntax_errors, "{src}");
            for name in ["opacity","later"] {
                let fact=a.facts.iter().find(|f| f.name==name).unwrap();
                assert_eq!(&src[fact.range.start..fact.range.end],name);
                assert_eq!(fact.range.column,src.find(name).unwrap()+1);
                assert!(src[fact.declaration.start..fact.declaration.end].ends_with('}'));
            }
        }
        let lines = "import './v?.5';\r\nfunction shade(){return dim?.5:dark?.25:1}\r\nfunction next(){}";
        let parsed = parse(Grammar::TypeScript, lines);
        assert!(!parsed.syntax_errors);
        assert!(parsed.facts.iter().any(|f| f.is_import && f.name == "./v?.5"));
        let next = parsed.facts.iter().find(|f| f.name == "next").unwrap();
        assert_eq!((next.range.line, next.range.column), (3, 10));
        assert_eq!(&lines[next.range.start..next.range.end], "next");
        let invalid=parse(Grammar::TypeScript,"function broken(){return dim?.5:}");
        assert!(invalid.syntax_errors);
        assert!(invalid.facts.iter().all(|f|f.name!="broken"));
    }
    #[test]fn typescript_static_imports_and_symbols(){
        let src="import {x} from './x';\nexport {y} from '../y';\ninterface Model { id: string }\nconst run = () => x();\nconst text = 'import fake from \"bad\"';\nimport('./dynamic');";
        let a=parse(Grammar::TypeScript,src);assert!(!a.syntax_errors);
        assert!(a.facts.iter().any(|f|f.name=="./x"&&f.relative_literal));
        assert!(a.facts.iter().any(|f|f.name=="../y"&&f.kind=="re-export"));
        assert!(a.facts.iter().any(|f|f.name=="Model"&&f.kind=="interface"));
        assert!(a.facts.iter().any(|f|f.name=="run"&&f.kind=="function"));
        assert_eq!(a.facts.iter().filter(|f|f.is_import).count(),2);
    }
    #[test]fn call_sites_are_bounded_observations(){
        let src="fn run() { api::save(); service.save(); save(); }";
        let a=parse(Grammar::Rust,src);
        assert_eq!(a.calls.iter().map(|f|f.name.as_str()).collect::<Vec<_>>(),vec!["save","save","save"]);
        for f in &a.calls{assert_eq!(&src[f.range.start..f.range.end],"save");}
        let a=parse(Grammar::TypeScript,"function run(){ api.save(); save(); api['computed'](); }");
        assert_eq!(a.calls.iter().map(|f|f.name.as_str()).collect::<Vec<_>>(),vec!["save","save"]);
        let a=parse(Grammar::JavaScript,&format!("{} function later(){{}}","go();".repeat(300)));
        assert_eq!(a.calls.len(),256);assert!(a.calls_partial);assert!(a.facts.iter().any(|f|f.name=="later"));
    }
    #[test]
    fn rust_references_keep_usage_ranges_and_exclude_declared_names() {
        let src = r#"
struct Hölder<T>(T);
type Alias<T> = Hölder<T>;
fn make<T: Clone>(input: lib::Hölder<T>) -> Hölder<T> {
    let _ = lib::Hölder::<T> { value: input };
    let lib::Hölder { value: _ } = input;
    let lib::Hölder(_) = input;
    // Hölder
    let _ = "Hölder";
    input
}
"#;
        let analysis = parse(Grammar::Rust, src);
        assert!(!analysis.syntax_errors);
        assert!(!analysis.references_partial);
        assert!(!analysis.references.iter().any(|reference| reference.name == "Alias"));
        let holders: Vec<_> = analysis.references.iter().filter(|reference| reference.name == "Hölder").collect();
        assert_eq!(holders.iter().map(|reference| reference.kind).collect::<Vec<_>>(),
            ["type use", "type use", "type use", "struct construction", "struct pattern", "struct pattern"]);
        for reference in holders {
            assert_eq!(&src[reference.range.start..reference.range.end], "Hölder");
        }
        let many = format!("type Alias = ({});", "Hölder,".repeat(MAX_REFERENCES_PER_FILE + 1));
        let bounded = parse(Grammar::Rust, &many);
        assert_eq!(bounded.references.len(), MAX_REFERENCES_PER_FILE);
        assert!(bounded.references_partial);
        assert!(parse(Grammar::JavaScript, "function Holder() {}").references.is_empty());
    }
    #[test]
    fn typescript_references_index_type_uses_and_skip_named_bindings() {
        let src = r#"
interface Hölder<Binding extends base.Upper> extends base.Parent<Binding> {}
type Alias<Input> = Input extends Box<infer Bound extends Constraint> ? Bound : never;
type Mapped<Keys> = { [Key in Keys]: Key };
const C = class AnonymousName { field: Hölder<base.Scoped> };
function view(row: Hölder<Mapped<string>>): base.Result { return row as unknown as base.Result; }
"#;
        let analysis = parse(Grammar::TypeScript, src);
        assert!(!analysis.syntax_errors);
        assert!(!analysis.references_partial);
        for (used_name, expected) in [("Alias",0),("AnonymousName",0),("Mapped",1),("Input",1),("Binding",1),
            ("Hölder",2),("Upper",1),("Parent",1),("Bound",1),("Constraint",1),("Key",1),("Result",2)] {
            let uses: Vec<_> = analysis.references.iter().filter(|reference| reference.name == used_name).collect();
            assert_eq!(uses.len(),expected,"{used_name}");
            for reference in uses {
                assert_eq!(&src[reference.range.start..reference.range.end], used_name);
            }
        }
        let tsx = parse(Grammar::Tsx, "interface Props {} const component = (props: Props) => <div/>;");
        assert!(!tsx.syntax_errors);
        assert_eq!(tsx.references.iter().map(|reference| reference.name.as_str()).collect::<Vec<_>>(), ["Props"]);
    }
    #[test]fn js_tsx_and_recovery_limits(){
        let js=parse(Grammar::JavaScript,"export function launch() { return 1; }");
        assert!(js.facts.iter().any(|f|f.name=="launch"));
        let tsx=parse(Grammar::Tsx,"const Card = () => <div>Hello</div>;");
        assert!(!tsx.syntax_errors);assert!(tsx.facts.iter().any(|f|f.name=="Card"));
        let broken=parse(Grammar::TypeScript,"function invalid( {");assert!(broken.syntax_errors);
        let short=analyze(Grammar::Rust,b"fn a() {} fn b() {}",&AtomicBool::new(false),1);
        assert_eq!(short.status,"partial");assert_eq!(short.facts.len(),1);
        let big=vec![b' ';MAX_PARSE_BYTES+1];assert_eq!(analyze(Grammar::Rust,&big,&AtomicBool::new(false),2).status,"too-large");
        assert_eq!(relative_base("src/app.ts","../core/x"),Some("core/x".into()));
        assert!(relative_base("src/app.ts","../../secret").is_none());
        assert!(relative_base("src/app.ts","./x?raw").is_none());
    }
}
