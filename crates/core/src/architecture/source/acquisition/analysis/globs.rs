//! Match Vite file groups against the shared text snapshot, never the disk.
//! The installed compiler uses the same subset against each saved revision.
use super::super::{directory, FIXTURE, PREVIEW, REPORT};
use super::{literal, Node};
use anyhow::{ensure, Result};
use globset::{GlobBuilder, GlobMatcher};

fn valid(pattern: &str) -> bool {
    let path = pattern.strip_prefix('!').unwrap_or(pattern);
    if path.len() > 512
        || !(path.starts_with("./")
            || path.starts_with("../")
            || path.starts_with('/')
            || pattern.starts_with("!**/"))
        || path.contains(['\\', ':', '?', '#', '[', ']', '!', '(', ')', '%'])
        || path.chars().any(char::is_control)
        || path.matches('*').count() > 16
    {
        return false;
    }
    // A single flat list is enough for mixed TS/JS or image extensions.
    // Avoid nested alternatives and combinatorial expansion.
    if path.contains(['{', '}']) {
        let Some((head, list)) = path.split_once('{') else {
            return false;
        };
        let Some((options, tail)) = list.split_once('}') else {
            return false;
        };
        if head.contains('}')
            || tail.contains(['{', '}'])
            || !options.contains(',')
            || options.split(',').count() > 16
            || options.split(',').any(|s| {
                s.is_empty()
                    || !s
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
            })
        {
            return false;
        }
    }
    true
}

pub(super) fn patterns(n: Node, src: &str) -> Option<Vec<String>> {
    let args = n.child_by_field_name("arguments")?;
    let mut cursor = args.walk();
    let first = args.named_children(&mut cursor).find(|v| !v.is_extra())?;
    let mut group = Vec::new();
    if first.kind() == "array" {
        let mut c = first.walk();
        for v in first.named_children(&mut c).filter(|v| !v.is_extra()) {
            if group.len() == 32 {
                return None;
            }
            group.push(literal(v, src)?.to_owned());
        }
    } else {
        group.push(literal(first, src)?.to_owned());
    }
    (group.iter().any(|s| !s.starts_with('!')) && group.iter().all(|s| valid(s))).then_some(group)
}

struct Matcher {
    exclude: bool,
    base: String,
    glob: GlobMatcher,
}

impl Matcher {
    fn new(root: &str, from: &str, raw: &str) -> Result<Self> {
        ensure!(valid(raw), "Expected a local module pattern");
        let exclude = raw.starts_with('!');
        let path = raw.strip_prefix('!').unwrap_or(raw);
        let (mut base, mut pattern) = if let Some(rel) = path.strip_prefix('/') {
            (root, rel)
        } else if path.starts_with("**/") {
            ("", path)
        } else {
            (directory(from), path.strip_prefix("./").unwrap_or(path))
        };
        while let Some(rest) = pattern.strip_prefix("../") {
            ensure!(
                path.starts_with("../") && !base.is_empty(),
                "Module pattern leaves the shared project"
            );
            base = directory(base);
            pattern = rest;
        }
        ensure!(
            pattern
                .split('/')
                .all(|p| !matches!(p, "" | "." | "..") && (!p.contains("**") || p == "**")),
            "Expected a normalized module pattern"
        );
        let glob = GlobBuilder::new(pattern)
            .literal_separator(true)
            .build()?
            .compile_matcher();
        Ok(Self {
            exclude,
            base: if base.is_empty() {
                String::new()
            } else {
                format!("{base}/")
            },
            glob,
        })
    }
}

// Bound work across the whole graph, including reused or imported reports.
// All matching files still pass through the normal size and hash checks.
#[derive(Default)]
pub(in super::super) struct Budget {
    patterns: usize,
    comparisons: usize,
}

impl Budget {
    pub(in super::super) fn expand<'a>(
        &mut self,
        paths: impl Iterator<Item = &'a str>,
        root: &str,
        from: &str,
        group: &[String],
    ) -> Result<Vec<String>> {
        self.patterns += group.len();
        ensure!(
            (1..=32).contains(&group.len()) && self.patterns <= 512,
            "Too many module patterns"
        );
        let matchers = group
            .iter()
            .map(|p| Matcher::new(root, from, p))
            .collect::<Result<Vec<_>>>()?;
        let mut found = Vec::new();
        for path in paths {
            self.comparisons += matchers.len();
            ensure!(
                self.comparisons <= 8_000_000,
                "Module pattern search too large"
            );
            if path == from
                || matches!(path, FIXTURE | REPORT | PREVIEW | "architect-component.tsx")
                || path
                    .split('/')
                    .any(|s| s.starts_with('.') || s == "node_modules")
            {
                continue;
            }
            let mut selected = false;
            for m in &matchers {
                if path
                    .strip_prefix(&m.base)
                    .is_some_and(|s| m.glob.is_match(s))
                {
                    selected = !m.exclude;
                    if m.exclude {
                        break;
                    }
                }
            }
            if selected {
                ensure!(
                    found.len() < super::super::MAX_FILES,
                    "Too many matched browser files"
                );
                found.push(path.to_owned());
            }
        }
        Ok(found)
    }
}

#[cfg(test)]
mod tests {
    use super::super::inspect;
    use super::*;

    #[test]
    fn typed_glob_sets_survive_caching_without_freezing_membership() {
        let (_, facts) = inspect(
            "web/src/router.ts",
            r#"
            const lazy=import.meta.glob<Page>([
                "./pages/**/*.{tsx,jsx}", /* no tests */ "!**/*.test.tsx"
            ]);
            const labels=import.meta.glob("/i18n/*.json", {import:"default", eager:true});
            const notes=import.meta.glob("../notes/*.md", {query:"?raw", import:"default"});
        "#,
        )
        .unwrap();
        assert!(!facts.dynamic);
        assert_eq!(facts.globs.len(), 3);
        let cached: super::super::Facts =
            serde_json::from_slice(&serde_json::to_vec(&facts).unwrap()).unwrap();
        let mut inventory = vec![
            "web/src/pages/First.tsx",
            "web/src/pages/more/Second.jsx",
            "web/src/pages/a.test.tsx",
            "web/src/pages/a.ts",
            "web/src/pages/.private/b.tsx",
            "web/i18n/it.json",
            "i18n/it.json",
            "web/notes/help.md",
        ];
        let expand = |paths: &[&str]| {
            let mut budget = Budget::default();
            let mut files = cached
                .globs
                .iter()
                .flat_map(|group| {
                    budget
                        .expand(paths.iter().copied(), "web", "web/src/router.ts", group)
                        .unwrap()
                })
                .collect::<Vec<_>>();
            files.sort();
            files
        };
        assert_eq!(
            expand(&inventory),
            [
                "web/i18n/it.json",
                "web/notes/help.md",
                "web/src/pages/First.tsx",
                "web/src/pages/more/Second.jsx"
            ]
        );
        inventory[0] = "web/src/pages/Next.tsx";
        assert!(expand(&inventory).contains(&"web/src/pages/Next.tsx".to_string()));
    }

    #[test]
    fn no_partial_expansion_of_unknown_patterns_or_out_of_scope_paths() {
        for expr in [
            r#"["./*.js", unknown]"#,
            r#""./**/*.{a,{b,c}}""#,
            "prefix + '*.js'",
            r#""https://example.test/*.js""#,
        ] {
            let code = format!("import.meta.glob({expr})");
            let (_, facts) = inspect("index.js", &code).unwrap();
            assert!(facts.dynamic && facts.globs.is_empty(), "{expr}");
        }
        let mut budget = Budget::default();
        for pat in [
            "/../*.md",
            "../../*.ts",
            "./app/../*.ts",
            "//outside/*",
            "./a**b.ts",
        ] {
            assert!(budget
                .expand(["other.ts"].into_iter(), "", "src/view.ts", &[pat.into()])
                .is_err());
        }
        let files = [
            "architect-fixture.js",
            "architect-preview.json",
            "architect-acquisition.json",
            "index.js",
            "node_modules/app/main.js",
            ".env",
            ".acquired/file.base",
            "real.js",
        ];
        assert_eq!(
            budget
                .expand(files.into_iter(), "", "index.js", &["./**/*".into()])
                .unwrap(),
            ["real.js"]
        );
    }
}
