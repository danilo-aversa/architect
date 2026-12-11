//! Build bounded FTS5 expressions from literal user text. The strict expression
//! remains available for identifiers, punctuation-separated words and phrases.
pub(super) struct Query {
    pub matches: String,
    pub direct_matches: String,
    pub explicit_role: bool,
    pub fields: String,
    pub phrase: String,
    pub intent: Option<Role>,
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

/// A role is a tie-breaker among topical matches. Many existing specifications
/// and reports have the generic Note kind, so also use words in their titles.
#[derive(Clone, Copy, PartialEq)]
pub(super) enum Role {
    Guidance,
    Report,
    History,
    Mandate,
    Decision,
    Requirement,
    Solution,
}

impl Role {
    fn named(word: &str) -> Option<Self> {
        Some(match word {
            "spec" | "specification" | "specifications" | "specifica" | "specifiche" => {
                Self::Guidance
            }
            "report" | "audit" | "resoconto" | "collaudo" | "retrospective" => Self::Report,
            "history" | "historical" | "cronologia" | "storico" | "storica" => Self::History,
            "mandate" | "mandato" | "assignment" | "incarico" => Self::Mandate,
            "decision" | "decisions" | "decisione" | "decisioni" => Self::Decision,
            "requirement" | "requirements" | "requisito" | "requisiti" => Self::Requirement,
            "solution" | "soluzione" => Self::Solution,
            _ => return None,
        })
    }

    pub fn titles(self) -> &'static str {
        match self {
            Self::Guidance => "spec OR specification* OR specifica OR specifiche OR contract OR contratto OR guide OR guida",
            Self::Report => "report OR audit OR resoconto OR collaudo OR retrospective OR observations",
            Self::History => "history OR historical OR cronologia OR storico OR storica OR retrospective",
            Self::Mandate => "mandate OR mandato OR assignment OR incarico",
            Self::Decision => "decision OR decisions OR decisione OR decisioni",
            Self::Requirement => "requirement* OR requisit*",
            Self::Solution => "solution OR soluzione OR fix",
        }
    }

    pub fn kinds(self) -> &'static str {
        match self {
            Self::Guidance => "|Solution|Requirement|Rule|",
            Self::History => "|Event|",
            Self::Decision => "|Decision|",
            Self::Requirement => "|Requirement|",
            Self::Solution => "|Solution|",
            Self::Report | Self::Mandate => "",
        }
    }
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
        let named = tokens.iter().find_map(|word| Role::named(word));
        let forms = concept_forms(&lower);
        let guidance = forms.contains(&"unsaved changes") || matches!(tokens.first(), Some(&"how" | &"come"));
        let intent = named.or(guidance.then_some(Role::Guidance));
        let content: Vec<_> = tokens
            .iter()
            .filter(|w| !filler(w) && Role::named(w).is_none())
            .map(|w| prefix(w))
            .collect();
        let literal_content: Vec<_> = tokens
            .iter()
            .filter(|w| !filler(w))
            .map(|w| prefix(w))
            .collect();
        if !literal_content.is_empty() && literal_content.len() < literal.len() {
            alternatives.push(literal_content.join(" AND "));
        }
        let topic = content.join(" AND ");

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
        for form in forms {
            let expression = format!("\"{form}\"");
            alternatives.push(expression.clone());
            fields.push(expression);
        }
        let direct_matches = alternatives
            .into_iter()
            .map(|s| format!("({s})"))
            .collect::<Vec<_>>()
            .join(" OR ");
        // Only a matching document role may supply words omitted from a translated query.
        let explicit_role = named.is_some() && !topic.is_empty();
        let matches = if explicit_role {
            format!("{direct_matches} OR ({topic})")
        } else {
            direct_matches.clone()
        };
        Some(Self {
            intent,
            direct_matches,
            explicit_role,
            matches,
            fields: fields.join(" OR "),
            phrase: literal.join(" + "),
        })
    }
}
