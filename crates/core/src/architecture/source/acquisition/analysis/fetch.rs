//! Resolve URL inputs, local route helpers and the browser fetch function.
//! A local named "fetch" need not be HTTP. A declaration anywhere in the same scope shadows the
//! global, even when it follows the call. Only follow direct const aliases.
use std::collections::{HashMap, HashSet};
use tree_sitter::Node;

#[derive(Copy, Clone)]
enum Binding<'t> {
    Local,
    Constant(Node<'t>),
    Function(Node<'t>),
    Fetch(&'static str, Node<'t>),
}

#[derive(Default)]
pub(super) struct Bindings<'s, 't> {
    entries: HashMap<(usize, &'s str), Binding<'t>>,
    aliases: HashSet<&'s str>,
}

fn function(n: Node) -> bool {
    matches!(
        n.kind(),
        "function_declaration"
            | "generator_function_declaration"
            | "function_expression"
            | "generator_function"
            | "arrow_function"
            | "method_definition"
    )
}

fn scope(mut n: Node, hoisted: bool) -> Option<Node> {
    for _ in 0..96 {
        n = n.parent()?;
        if function(n)
            || n.kind() == "program"
            || !hoisted
                && matches!(
                    n.kind(),
                    "statement_block"
                        | "for_statement"
                        | "for_in_statement"
                        | "switch_body"
                        | "class_static_block"
                )
        {
            return Some(n);
        }
    }
    None
}

fn global(n: Node, src: &str) -> Option<&'static str> {
    if n.kind() != "identifier" {
        return None;
    }
    match &src[n.byte_range()] {
        "window" => Some("window"),
        "globalThis" => Some("globalThis"),
        _ => None,
    }
}

fn direct(n: Node, src: &str) -> Option<&'static str> {
    match n.kind() {
        "identifier" if &src[n.byte_range()] == "fetch" => Some("fetch"),
        "member_expression" if &src[n.child_by_field_name("property")?.byte_range()] == "fetch" => {
            global(n.child_by_field_name("object")?, src)
        }
        _ => None,
    }
}

// Binding the original browser receiver preserves the URL position. A
// pre-applied argument or a different receiver can change its meaning.
fn alias(n: Node, src: &str) -> Option<&'static str> {
    if n.kind() != "call_expression" {
        return direct(n, src);
    }
    let method = n.child_by_field_name("function")?;
    let args = n.child_by_field_name("arguments")?;
    if method.kind() != "member_expression"
        || &src[method.child_by_field_name("property")?.byte_range()] != "bind"
        || args.named_child_count() != 1
    {
        return None;
    }
    let host = global(args.named_child(0)?, src)?;
    (direct(method.child_by_field_name("object")?, src)? == host).then_some(host)
}

fn fetch_property<'t>(child: Node<'t>, src: &str) -> Option<Node<'t>> {
    let (key, value) = match child.kind() {
        "pair_pattern" => (
            child.child_by_field_name("key")?,
            child.child_by_field_name("value")?,
        ),
        "shorthand_property_identifier_pattern" => (child, child),
        _ => return None,
    };
    (&src[key.byte_range()] == "fetch"
        && matches!(
            value.kind(),
            "identifier" | "shorthand_property_identifier_pattern"
        ))
    .then_some(value)
}

impl<'s, 't> Bindings<'s, 't> {
    fn bind(
        &mut self,
        src: &'s str,
        owner: Node,
        name: Node,
        binding: Option<Binding<'t>>,
    ) -> Option<()> {
        if self.entries.len() >= 8192 {
            return None;
        }
        let key = &src[name.byte_range()];
        let binding = binding.unwrap_or(Binding::Local);
        if matches!(binding, Binding::Fetch(..)) {
            self.aliases.insert(key);
        }
        self.entries
            .entry((owner.id(), key))
            .and_modify(|v| *v = Binding::Local)
            .or_insert(binding);
        Some(())
    }

    fn pattern(
        &mut self,
        src: &'s str,
        owner: Node,
        pattern: Node,
        init: Option<Node<'t>>,
        depth: u8,
    ) -> Option<()> {
        if depth >= 16 {
            return None;
        }
        let bind = |this: &mut Self, child| this.pattern(src, owner, child, None, depth + 1);
        match pattern.kind() {
            "identifier" | "shorthand_property_identifier_pattern" => {
                let binding = init.map(|n| match alias(n, src) {
                    Some(global) => Binding::Fetch(global, n),
                    None => Binding::Constant(n),
                });
                self.bind(src, owner, pattern, binding)?;
            }
            "object_pattern" | "array_pattern" | "formal_parameters" => {
                let origin = init
                    .filter(|_| pattern.kind() == "object_pattern")
                    .and_then(|n| Some((global(n, src)?, n)));
                let mut c = pattern.walk();
                for child in pattern.named_children(&mut c) {
                    if let Some((origin, name)) = origin.zip(fetch_property(child, src)) {
                        self.bind(src, owner, name, Some(Binding::Fetch(origin.0, origin.1)))?;
                    } else {
                        bind(self, child)?;
                    }
                }
            }
            "pair_pattern" => bind(self, pattern.child_by_field_name("value")?)?,
            "assignment_pattern" | "object_assignment_pattern" => {
                bind(self, pattern.child_by_field_name("left")?)?
            }
            "optional_parameter" | "required_parameter" => {
                bind(self, pattern.child_by_field_name("pattern")?)?
            }
            "rest_pattern" => bind(self, pattern.named_child(0)?)?,
            _ => {}
        }
        Some(())
    }

    fn declaration(&mut self, n: Node<'t>, src: &'s str) -> Option<()> {
        if function(n) {
            if n.kind() != "method_definition" {
                if let Some(name) = n.child_by_field_name("name") {
                    let owner = if n.kind().ends_with("_declaration") {
                        scope(n, false)?
                    } else {
                        n
                    };
                    let helper =
                        (n.kind() == "function_declaration").then_some(Binding::Function(n));
                    self.bind(src, owner, name, helper)?;
                }
            }
            if let Some(params) = n
                .child_by_field_name("parameters")
                .or_else(|| n.child_by_field_name("parameter"))
            {
                self.pattern(src, n, params, None, 0)?;
            }
        } else {
            match n.kind() {
                "variable_declarator" => {
                    let decl = n.parent()?;
                    let owner = scope(n, decl.kind() == "variable_declaration")?;
                    let init = decl
                        .child_by_field_name("kind")
                        .filter(|k| k.kind() == "const")
                        .and_then(|_| n.child_by_field_name("value"));
                    self.pattern(src, owner, n.child_by_field_name("name")?, init, 0)?;
                }
                "class_declaration" | "class" => {
                    if let Some(name) = n.child_by_field_name("name") {
                        let owner = if n.kind() == "class" {
                            n
                        } else {
                            scope(n, false)?
                        };
                        self.bind(src, owner, name, None)?;
                    }
                }
                "catch_clause" => {
                    if let Some(arg) = n.child_by_field_name("parameter") {
                        self.pattern(src, n, arg, None, 0)?;
                    }
                }
                "for_in_statement" => {
                    if let Some(kind) = n.child_by_field_name("kind") {
                        let owner = if kind.kind() == "var" {
                            scope(n, true)?
                        } else {
                            n
                        };
                        self.pattern(src, owner, n.child_by_field_name("left")?, None, 0)?;
                    }
                }
                "import_clause" | "namespace_import" | "import_specifier" => {
                    if n.kind() == "import_specifier" && src[n.byte_range()].starts_with("type ") {
                        return Some(());
                    }
                    let local = if n.kind() == "import_specifier" {
                        n.child_by_field_name("alias")
                            .or_else(|| n.child_by_field_name("name"))
                    } else {
                        n.named_child(0)
                    };
                    if let Some(name) = local.filter(|v| v.kind() == "identifier") {
                        self.bind(src, scope(n, false)?, name, None)?;
                    }
                }
                _ => {}
            }
        }
        Some(())
    }

    pub(super) fn collect(root: Node<'t>, src: &'s str, jsx: bool) -> Option<Self> {
        let mut bindings = Self::default();
        if !jsx && !src.contains("fetch") && !src.contains("location.hash") {
            return Some(bindings);
        }
        let mut cursor = root.walk();
        loop {
            let n = cursor.node();
            bindings.declaration(n, src)?;
            let type_only =
                n.kind() == "import_statement" && src[n.byte_range()].starts_with("import type ");
            if !type_only && cursor.goto_first_child() {
                continue;
            }
            while !cursor.goto_next_sibling() {
                if !cursor.goto_parent() {
                    return Some(bindings);
                }
            }
        }
    }

    // Resolve only direct aliases of an unshadowed browser global.
    fn lookup(&self, mut n: Node, key: &str) -> Option<Binding<'t>> {
        for _ in 0..96 {
            if let Some(found) = self.entries.get(&(n.id(), key)) {
                return Some(*found);
            }
            n = n.parent()?;
        }
        Some(Binding::Local)
    }

    pub(super) fn initializer(&self, n: Node, src: &str) -> Option<Node<'t>> {
        match self.lookup(n, &src[n.byte_range()])? {
            Binding::Constant(init) if init.end_byte() <= n.start_byte() => Some(init),
            _ => None,
        }
    }

    pub(super) fn is_global(&self, n: Node, name: &str) -> bool {
        self.lookup(n, name).is_none()
    }

    pub(super) fn function_body(&self, callee: Node, src: &str) -> Option<Node<'t>> {
        if callee.kind() != "identifier" {
            return None;
        }
        let function = match self.lookup(callee, &src[callee.byte_range()])? {
            Binding::Function(n) => n,
            Binding::Constant(n)
                if n.end_byte() <= callee.start_byte()
                    && matches!(n.kind(), "arrow_function" | "function_expression") =>
            {
                n
            }
            _ => return None,
        };
        if function.child(0)?.kind() == "async" {
            return None;
        }
        function.child_by_field_name("body")
    }

    pub(super) fn is_fetch(&self, callee: Node, src: &str) -> bool {
        if callee.kind() == "identifier" {
            let key = &src[callee.byte_range()];
            if key != "fetch" && !self.aliases.contains(key) {
                return false;
            }
            match self.lookup(callee, key) {
                None => key == "fetch",
                Some(Binding::Local | Binding::Function(_) | Binding::Constant(_)) => false,
                Some(Binding::Fetch(name, init)) => {
                    init.end_byte() <= callee.start_byte() && self.lookup(init, name).is_none()
                }
            }
        } else {
            direct(callee, src).is_some_and(|name| self.lookup(callee, name).is_none())
        }
    }
}
