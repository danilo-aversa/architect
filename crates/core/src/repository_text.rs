//! Bounded lexical evidence for UTF-8 files outside the syntax grammars.
use crate::semantic::Range;
use std::collections::HashSet;

pub(super) const MAX_TERMS_TOTAL: usize = 100_000;
pub(super) const MAX_TERMS_PER_FILE: usize = 512;
const MAX_BYTES_PER_FILE: usize = 256 * 1024;
const MAX_TERM_BYTES: usize = 96;

#[derive(Debug, PartialEq, Eq)]
pub(super) struct Term {
    pub name: String,
    pub name_words: Option<Box<str>>,
    pub range: Range,
}

#[derive(Debug, PartialEq, Eq)]
pub(super) struct Index {
    pub terms: Vec<Term>,
    pub partial: bool,
    capacity: usize,
}

impl Index {
    pub fn reusable(&self, remaining: usize) -> bool {
        self.terms.len() <= remaining
            && (!self.partial || self.capacity == remaining.min(MAX_TERMS_PER_FILE))
    }
}

fn term_char(ch: char) -> bool {
    ch.is_alphanumeric() || ch == '_'
}

pub(super) fn index(source: &str, remaining: usize) -> Index {
    let capacity = remaining.min(MAX_TERMS_PER_FILE);
    let mut result = Index { terms: Vec::new(), partial: false, capacity };
    let end = source.floor_char_boundary(source.len().min(MAX_BYTES_PER_FILE));
    let cut_term = source[end..].chars().next().is_some_and(term_char);
    result.partial = end < source.len();

    let mut seen = HashSet::new();
    let mut start = None;
    let mut line = 1;
    let mut line_start = 0;
    for (offset, ch) in source[..end].char_indices().chain(std::iter::once((end, '\0'))) {
        if term_char(ch) {
            start.get_or_insert(offset);
            continue;
        }
        if let Some(start) = start.take() {
            if offset == end && cut_term {
                break;
            }
            let name = &source[start..offset];
            if name.len() > MAX_TERM_BYTES {
                result.partial = true;
            } else if seen.insert(name) {
                if result.terms.len() == capacity {
                    result.partial = true;
                    break;
                }
                result.terms.push(Term {
                    name: name.to_owned(),
                    name_words: crate::identifier_search::words(name),
                    range: Range { start, end: offset, line, column: start - line_start + 1 },
                });
            }
        }
        if ch == '\n' {
            line += 1;
            line_start = offset + 1;
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lexical_terms_keep_the_first_utf8_span_and_indicate_limits() {
        let source = "🌊 déjà\n  ÉnergieCircuit ÉnergieCircuit next";
        let result = index(source, 2);
        assert!(result.partial);
        assert_eq!(result.terms.len(), 2);
        let term = &result.terms[1];
        assert_eq!(&source[term.range.start..term.range.end], "ÉnergieCircuit");
        assert_eq!((term.range.line, term.range.column), (2, 3));
        assert!(result.reusable(2));
        assert!(!result.reusable(3));
        let full = index(source, 3);
        assert!(!full.partial);
        assert_eq!(full.terms[2].name, "next");
    }
}
