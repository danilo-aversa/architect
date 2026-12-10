//! Search keys for repository names and paths. Source spelling and ranges stay intact.

/// Add a search key only when the name has more than one word. Surround the
/// words with spaces so phrase matching cannot start or end inside a word.
pub(crate) fn words(value: &str) -> Option<Box<str>> {
    let mut chars = value.char_indices().chain(std::iter::once((value.len(), '\0'))).peekable();
    let mut result = String::new();
    let mut first = None;
    let mut push_word = |start, end| {
        if let Some((first_start, first_end)) = first {
            if result.is_empty() {
                result.push(' ');
                let word = &value[first_start..first_end];
                result.extend(word.chars().flat_map(char::to_lowercase));
            }
            result.push(' ');
            let word = &value[start..end];
            result.extend(word.chars().flat_map(char::to_lowercase));
        } else {
            first = Some((start, end));
        }
    };
    let mut previous: Option<char> = None;
    let mut start = 0;
    while let Some((offset, ch)) = chars.next() {
        if !ch.is_alphanumeric() {
            if previous.take().is_some() {
                push_word(start, offset);
            }
            continue;
        }
        if let Some(last) = previous {
            let starts_word = (last.is_lowercase() && ch.is_uppercase())
                || (last.is_uppercase() && ch.is_uppercase()
                    && chars.peek().is_some_and(|(_, next)| next.is_lowercase()))
                || last.is_numeric() != ch.is_numeric();
            if starts_word {
                push_word(start, offset);
                start = offset;
            }
        } else {
            start = offset;
        }
        previous = Some(ch);
    }
    (!result.is_empty()).then(|| {
        result.push(' ');
        result.into_boxed_str()
    })
}

pub(crate) struct Query {
    folded: String,
    phrase: Option<Box<str>>,
}

impl Query {
    pub(crate) fn new(literal: &str) -> Self {
        let trimmed = literal.trim();
        // Keep punctuation-bearing paths, quoted strings, and flags literal.
        let phrase = if trimmed.starts_with(char::is_alphanumeric)
            && trimmed.ends_with(char::is_alphanumeric)
            && trimmed.chars().all(|ch| ch.is_alphanumeric() || ch.is_whitespace() || matches!(ch, '_' | '-'))
        {
            words(trimmed)
        } else {
            None
        };
        Self { folded: literal.to_lowercase(), phrase }
    }

    pub(crate) fn len(&self) -> usize {
        self.folded.len()
    }

    pub(crate) fn matches(&self, value: &str, value_words: Option<&str>) -> bool {
        self.folded.is_empty()
            || self.phrase.as_deref().zip(value_words).is_some_and(|(phrase, key)| key.contains(phrase))
            || value.to_lowercase().contains(&self.folded)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expanded_names_keep_word_boundaries_and_literal_queries() {
        let value = "src/HTTPServer2/ÉnergieCircuit_config.ts";
        let key = words(value);
        for query in ["http server 2", "HTTPServer2", "ÉNERGIE circuit", "circuit-config", "src http", "CONFIG.TS"] {
            assert!(Query::new(query).matches(value, key.as_deref()), "missing {query}");
        }
        for query in ["ttp server", "http 2", "server http", "circuit.config", r#""circuit_config""#, "-http server"] {
            assert!(!Query::new(query).matches(value, key.as_deref()), "unexpected {query}");
        }
        assert!(words("scope").is_none());
        assert!(Query::new("rust scope").matches("rust_scope", words("rust_scope").as_deref()));
    }
}
