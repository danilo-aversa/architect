//! Read-only TypeScript and JavaScript path alias evidence from indexed JSONC.
use jsonc_parser::{parse_to_serde_value, ParseOptions};
use serde_json::Value;

pub(super) const MAX_CONFIGS: usize = 256;
pub(super) const MAX_CONFIG_BYTES: usize = 64 * 1024;
const MAX_MAPPINGS: usize = 128;
const MAX_TARGETS: usize = 8;

#[derive(Debug, PartialEq, Eq)]
pub(super) struct Config {
    pub parents: Vec<String>,
    pub base: Option<String>,
    rules: Option<Vec<Rule>>,
}

#[derive(Debug, PartialEq, Eq)]
struct Rule {
    pattern: String,
    targets: Vec<String>,
}

pub(super) fn is_config(name: &str) -> bool {
    matches!(name, "tsconfig.json" | "jsconfig.json")
}

fn safe_literal(path: &str) -> bool {
    !path.starts_with('/') && !path.contains(['\\', ':', '?', '#'])
        && !path.chars().any(char::is_control)
}

fn joined(base: &str, path: &str) -> Option<String> {
    if !safe_literal(path) { return None; }
    let mut parts: Vec<_> = base.split('/').filter(|part| !part.is_empty()).collect();
    for part in path.split('/') {
        match part {
            "" | "." => {}
            ".." => { parts.pop()?; }
            name => parts.push(name),
        }
    }
    let joined = parts.join("/");
    (joined.len() <= 4096).then_some(joined)
}

pub(super) fn base_url_target(base: &str, specifier: &str) -> Option<String> {
    if specifier.contains('*') || specifier.split('/').any(|part| matches!(part, "" | "." | "..")) {
        return None;
    }
    joined(base, specifier)
}

impl Config {
    pub(super) fn parse(path: &str, bytes: &[u8]) -> Result<Self, &'static str> {
        if bytes.len() > MAX_CONFIG_BYTES { return Err("Alias configuration exceeds the 64 KiB limit"); }
        let text = std::str::from_utf8(bytes).map_err(|_| "Alias configuration is not UTF-8")?;
        let options = ParseOptions {
            allow_comments: true,
            allow_trailing_commas: true,
            ..Default::default()
        };
        let value: Value = parse_to_serde_value(text.trim_start_matches('\u{feff}'), &options)
            .map_err(|_| "Invalid alias configuration")?;
        let root = value.as_object().ok_or("Invalid alias configuration")?;
        let dir = path.rsplit_once('/').map_or("", |(dir, _)| dir);
        let parents = match root.get("extends") {
            None => Vec::new(),
            Some(Value::String(parent)) => vec![parent_path(dir, parent)?],
            Some(Value::Array(parents)) if parents.len() <= 8 => parents.iter()
                .map(|parent| parent_path(dir, parent.as_str().ok_or("Invalid alias inheritance")?))
                .collect::<Result<Vec<_>, _>>()?,
            Some(_) => return Err("Invalid alias inheritance"),
        };
        let mut config = Self { parents, base: None, rules: None };
        let Some(options) = root.get("compilerOptions") else { return Ok(config); };
        let options = options.as_object().ok_or("Invalid compiler options")?;
        if let Some(value) = options.get("baseUrl") {
            config.base = Some(joined(dir, value.as_str().ok_or("Invalid baseUrl")?)
                .ok_or("Alias baseUrl leaves the attached root or uses an unsupported path")?);
        }
        if let Some(paths) = options.get("paths") {
            let paths = paths.as_object().ok_or("Invalid compilerOptions.paths")?;
            if paths.len() > MAX_MAPPINGS { return Err("Too many alias mappings"); }
            let mut rules = Vec::new();
            for (pattern, targets) in paths {
                if pattern.is_empty() || pattern.len() > 512 || !safe_literal(pattern)
                    || pattern.matches('*').count() > 1 {
                    continue;
                }
                let targets = targets.as_array().ok_or("Invalid alias target list")?;
                if targets.len() > MAX_TARGETS { return Err("Too many alias targets for one mapping"); }
                let targets = targets.iter().filter_map(Value::as_str)
                    .filter(|target| !target.is_empty() && target.len() <= 512
                        && safe_literal(target) && target.matches('*').count() <= 1
                        && (pattern.contains('*') || !target.contains('*')))
                    .map(str::to_owned).collect();
                rules.push(Rule { pattern: pattern.clone(), targets });
            }
            config.rules = Some(rules);
        }
        Ok(config)
    }

    pub(super) fn has_paths(&self) -> bool { self.rules.is_some() }

    pub(super) fn base_groups(&self, base: &str, specifier: &str) -> Vec<Vec<String>> {
        if !safe_literal(specifier) || specifier.starts_with('.') {
            return Vec::new();
        }
        let matching = self.rules.as_deref().unwrap_or_default().iter().filter_map(|rule| {
            if let Some((prefix, suffix)) = rule.pattern.split_once('*') {
                let capture = specifier.strip_prefix(prefix)?.strip_suffix(suffix)?;
                Some((prefix.len(), capture, rule))
            } else {
                (rule.pattern == specifier).then_some((usize::MAX, "", rule))
            }
        }).collect::<Vec<_>>();
        let best = matching.iter().map(|(score, _, _)| *score).max();
        matching.into_iter().filter(|(score, _, _)| Some(*score) == best)
            .map(|(_, capture, rule)| {
                rule.targets.iter().filter_map(|target| {
                    let mapped = target.replacen('*', capture, 1);
                    joined(base, &mapped).filter(|path| !path.is_empty())
                }).collect()
            }).collect()
    }
}

fn parent_path(dir: &str, path: &str) -> Result<String, &'static str> {
    if !path.starts_with("./") && !path.starts_with("../") {
        return Err("External alias configuration is unsupported");
    }
    let mut parent = joined(dir, path).filter(|parent| !parent.is_empty())
        .ok_or("Alias configuration leaves the attached root or uses an unsupported path")?;
    if std::path::Path::new(&parent).extension().is_none() {
        parent.push_str(".json");
    }
    if !parent.ends_with(".json") || parent.len() > 4096 { return Err("Unsupported alias configuration format"); }
    Ok(parent)
}
