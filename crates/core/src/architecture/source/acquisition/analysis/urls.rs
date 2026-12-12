//! Recover URL paths from browser syntax without running a target's code.
//! BASE_URL is the fixed value used by the acquired module compiler. No other
//! environment variable, function call or imported constant is evaluated.
use super::{fetch::Bindings, literal, Node};

// Preserve where an unknown value occurs. It may stand for the final record
// identifier or be inside a query, never for a host or a middle path segment.
enum Part<'s> {
    Text(&'s str),
    Value,
    OptionalQuery,
}

fn parts<'s>(
    n: Node,
    src: &'s str,
    bindings: Option<&Bindings>,
    remaining: &mut usize,
    depth: u8,
    out: &mut Vec<Part<'s>>,
) -> Option<()> {
    *remaining = remaining.checked_sub(1)?;
    let next = depth.checked_sub(1)?;
    let mut add = |part| parts(part, src, bindings, remaining, next, out);
    if let Some(s) = literal(n, src) {
        out.push(Part::Text(s));
    } else {
        match n.kind() {
            "member_expression" if &src[n.byte_range()] == "import.meta.env.BASE_URL" => {
                out.push(Part::Text("/"));
            }
            "parenthesized_expression"
            | "as_expression"
            | "satisfies_expression"
            | "non_null_expression"
            | "template_substitution" => add(n.named_child(0)?)?,
            "identifier" => {
                if let Some(init) = bindings.and_then(|b| b.initializer(n, src)) {
                    add(init)?;
                } else {
                    out.push(Part::Value);
                }
            }
            "binary_expression" if n.child_by_field_name("operator")?.kind() == "+" => {
                add(n.child_by_field_name("left")?)?;
                add(n.child_by_field_name("right")?)?;
            }
            "template_string" => {
                let mut cursor = n.walk();
                for child in n.named_children(&mut cursor) {
                    add(child)?;
                }
            }
            "string_fragment" => out.push(Part::Text(&src[n.byte_range()])),
            // A cache suffix like pinned ? "?hash=" + digest : "" can
            // disappear entirely. Never use it to discard a later path part.
            "ternary_expression" => {
                let mut branch = Vec::new();
                for field in ["consequence", "alternative"] {
                    branch.clear();
                    parts(
                        n.child_by_field_name(field)?,
                        src,
                        bindings,
                        remaining,
                        next,
                        &mut branch,
                    )?;
                    if !branch.iter().all(|v| matches!(v, Part::Text("")))
                        && !matches!(branch.first(),Some(Part::Text(t)) if t.starts_with(['?', '#']))
                    {
                        return None;
                    }
                }
                out.push(Part::OptionalQuery);
            }
            "escape_sequence" => return None,
            _ => out.push(Part::Value),
        }
    }
    Some(())
}

pub(super) fn path(n: Node, src: &str, bindings: Option<&Bindings>, fetch: bool) -> Option<String> {
    let mut chunks = Vec::new();
    parts(n, src, bindings, &mut 64, 16, &mut chunks)?;
    let mut value = String::new();
    let mut chunks = chunks.into_iter().peekable();
    while let Some(chunk) = chunks.next() {
        match chunk {
            Part::Text(s) => {
                let path = if fetch {
                    s.split(['?', '#']).next()?
                } else {
                    s
                };
                if path.len() + value.len() > 4096
                    || path.contains('\\')
                    || path.chars().any(char::is_control)
                {
                    return None;
                }
                value.push_str(path);
                if path.len() != s.len() {
                    break;
                }
            }
            Part::OptionalQuery if fetch && chunks.peek().is_none() => break,
            Part::Value
                if fetch
                    && chunks.peek().is_none()
                    && value.ends_with('/')
                    && value.starts_with('/')
                    && value.len() > 1 =>
            {
                break
            }
            _ => return None,
        }
    }
    (!value.is_empty() && (!fetch || !value.starts_with("//"))).then_some(value)
}

// A browser file request is never a request for a simulated JSON collection.
// Binary files unavailable from the shared text inventory stay visible in
// the missing resource report.
pub(super) fn asset(path: &str) -> bool {
    matches!(
        super::extension(path).to_ascii_lowercase().as_str(),
        "json"
            | "svg"
            | "txt"
            | "csv"
            | "md"
            | "xml"
            | "webmanifest"
            | "pdf"
            | "zip"
            | "png"
            | "jpg"
            | "jpeg"
            | "webp"
            | "gif"
            | "ico"
            | "avif"
            | "woff"
            | "woff2"
            | "ttf"
            | "otf"
            | "wav"
            | "mp3"
            | "ogg"
            | "mp4"
            | "webm"
            | "wasm"
    )
}
