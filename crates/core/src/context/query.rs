//! Build bounded FTS5 expressions from literal user text. The strict expression
//! remains available for identifiers, punctuation-separated words and phrases.
pub(super) struct Query {
    pub matches: String,
    pub fields: String,
    pub phrase: String,
}

fn prefix(word: &str) -> String {
    format!("\"{word}\"*")
}

fn words(text: &str) -> impl Iterator<Item = &str> {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty())
}

fn filler(word: &str) -> bool {
    matches!(
        word,
        "a" | "an"
            | "the"
            | "how"
            | "to"
            | "do"
            | "does"
            | "i"
            | "we"
            | "what"
            | "is"
            | "are"
            | "for"
            | "of"
            | "in"
            | "can"
            | "where"
            | "find"
            | "come"
            | "il"
            | "lo"
            | "la"
            | "le"
            | "gli"
            | "di"
            | "per"
            | "un"
            | "una"
    )
}

pub(crate) fn concept_forms(text: &str) -> Vec<&'static str> {
    let lower = text.to_lowercase();
    let normalized = format!(" {} ", words(&lower).collect::<Vec<_>>().join(" "));
    [
        &[
            "dirty guard",
            "dirty guards",
            "unsaved changes",
            "unsaved edits",
            "losing edits",
            "modifiche non salvate",
        ][..],
        &["handoff", "passaggio di consegne"][..],
        &["source reference", "riferimento al sorgente"][..],
    ]
    .into_iter()
    .filter(|forms| {
        forms
            .iter()
            .any(|form| normalized.contains(&format!(" {form} ")))
    })
    .flatten()
    .copied()
    .collect()
}

impl Query {
    pub fn parse(text: &str) -> Option<Self> {
        let lower = text.to_lowercase();
        let tokens: Vec<_> = words(&lower).take(16).collect();
        if tokens.is_empty() {
            return None;
        }
        let literal: Vec<_> = tokens.iter().map(|w| prefix(w)).collect();
        let strict = literal.join(" AND ");
        let mut alternatives = vec![strict.clone()];
        let content: Vec<_> = tokens
            .iter()
            .filter(|w| !filler(w))
            .map(|w| prefix(w))
            .collect();
        if !content.is_empty() && content.len() < literal.len() {
            alternatives.push(content.join(" AND "));
        }

        // Maintain the literal spelling of identifiers alongside split camel-case terms.
        let mut expanded = String::new();
        let mut previous_lower = false;
        for c in text.chars() {
            if previous_lower && c.is_uppercase() {
                expanded.push(' ');
            }
            expanded.push(c);
            previous_lower = c.is_lowercase() || c.is_numeric();
        }
        let split = words(&expanded)
            .take(16)
            .map(prefix)
            .collect::<Vec<_>>()
            .join(" AND ");
        if !strict.eq_ignore_ascii_case(&split) {
            alternatives.push(split);
        }

        // Project terminology with observed alternative names. Match word
        // boundaries and complete expressions, never isolated words like "edit".
        let mut fields = if content.is_empty() {
            literal.clone()
        } else {
            content
        };
        for form in concept_forms(&lower) {
            let expression = format!("\"{form}\"");
            alternatives.push(expression.clone());
            fields.push(expression);
        }
        Some(Self {
            matches: alternatives
                .into_iter()
                .map(|s| format!("({s})"))
                .collect::<Vec<_>>()
                .join(" OR "),
            fields: fields.join(" OR "),
            phrase: literal.join(" + "),
        })
    }
}
