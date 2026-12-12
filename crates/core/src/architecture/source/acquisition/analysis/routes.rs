//! Infer only complete destinations passed to the browser's hash property.
//! Look through one direct local call. Read return values, never arguments,
//! predicates, nested callback bodies or the prefix of a dynamic route.
use super::{fetch::Bindings, route, urls, Facts, Node};

pub(super) fn collect(facts: &mut Facts, src: &str, bindings: &Bindings, left: Node, right: Node) {
    let host = match &src[left.byte_range()] {
        "location.hash" => "location",
        "window.location.hash" => "window",
        _ => return,
    };
    if bindings.is_global(left, host)
        && matches!(
            src[left.end_byte()..right.start_byte()].trim(),
            "=" | "===" | "=="
        )
    {
        visit(facts, src, bindings, right, true, 16, &mut 128);
    }
}

fn visit(
    facts: &mut Facts,
    src: &str,
    bindings: &Bindings,
    n: Node,
    allow_call: bool,
    depth: u8,
    remaining: &mut usize,
) {
    if depth == 0 || *remaining == 0 || facts.routes.len() >= 64 {
        return;
    }
    *remaining -= 1;
    let limit = *remaining;
    let mut follow = |child| {
        visit(
            facts,
            src,
            bindings,
            child,
            allow_call,
            depth - 1,
            remaining,
        )
    };
    match n.kind() {
        "statement_block" | "else_clause" | "switch_body" | "switch_case" | "switch_default" => {
            let mut cursor = n.walk();
            for child in n.named_children(&mut cursor).take(limit) {
                if matches!(
                    child.kind(),
                    "return_statement"
                        | "if_statement"
                        | "switch_statement"
                        | "switch_case"
                        | "switch_default"
                        | "statement_block"
                ) {
                    follow(child);
                }
            }
        }
        "switch_statement" => {
            if let Some(body) = n.child_by_field_name("body") {
                follow(body);
            }
        }
        "return_statement"
        | "parenthesized_expression"
        | "as_expression"
        | "satisfies_expression" => {
            let mut cursor = n.walk();
            let value = n.named_children(&mut cursor).find(|v| !v.is_extra());
            if let Some(value) = value {
                follow(value);
            }
        }
        "if_statement" | "ternary_expression" => {
            for field in ["consequence", "alternative"] {
                if let Some(value) = n.child_by_field_name(field) {
                    follow(value);
                }
            }
        }
        "identifier" => {
            if let Some(value) = bindings.initializer(n, src) {
                follow(value);
            }
        }
        "call_expression" if allow_call => {
            if let Some(body) = n
                .child_by_field_name("function")
                .and_then(|f| bindings.function_body(f, src))
            {
                visit(facts, src, bindings, body, false, depth - 1, remaining);
            }
        }
        _ => {
            if let Some(value) = urls::path(n, src, Some(bindings), false) {
                route(facts, &value);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::inspect;

    #[test]
    fn use_complete_routes_from_the_local_helper_only() {
        let (_, facts) = inspect(
            "router.ts",
            r##"
            export function navigate(route: Route) { location.hash = toHash(route); }
            export function toHash(route: Route): string {
                const callback = () => { return "#/unrelated"; };
                if (route.title === "#/condition") return "#/settings";
                return route.page === "list" ? "#/characters" : "#/characters/" + route.id;
            }
            const other = (id: string) => {
                switch (id) {
                    case "book": return "#/library";
                    default: return `#/items/${id}`;
                }
            };
            window.location.hash = other("#/argument");
            const prefix = "#/team";
            const url = (old: boolean) => old ? prefix + "/past" : "#/team/:person";
            const target = flag ? url(false) : ("#/new" as const);
            location.hash = target;
        "##,
        )
        .unwrap();
        assert_eq!(
            facts.routes,
            [
                "#/characters",
                "#/library",
                "#/new",
                "#/settings",
                "#/team/past"
            ]
            .into_iter()
            .map(String::from)
            .collect()
        );
    }

    #[test]
    fn skip_shadowed_bindings_promises_and_recursive_calls() {
        let (_, facts) = inspect(
            "router.ts",
            r##"
            const hash = () => "#/unrelated";
            function nav(hash: Function) { location.hash = hash(); }
            function local(location: Obj, window: Obj) {
                location.hash = "#/private";
                window.location.hash = hash();
            }
            { location.hash = hash(); const hash = () => "#/later"; }
            async function promise() { return "#/later"; }
            function recurse() { return recurse(); }
            location.hash = promise();
            location.hash = recurse();
            location.hash = external.hash();
            location.hash = "#/outside" + id;
        "##,
        )
        .unwrap();
        assert!(facts.routes.is_empty(), "{:?}", facts.routes);
    }
}
