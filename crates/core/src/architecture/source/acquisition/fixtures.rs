use super::*;

// Only browser fixture code ships in a saved design. In particular, never
// acquire the target application's Electron preload or evaluate host scripts.
pub(super) fn generate(report: &mut Report) -> Result<BTreeMap<String, String>> {
    let mut files = BTreeMap::new();
    let mut scenarios = vec![("populated", "Populated"), ("empty", "Empty")];
    let mut setup = String::new();
    if report
        .files
        .contains_key("apps/desktop/renderer/ui/ArchitectShell.tsx")
    {
        report.adapter = "architect".into();
        setup.push_str("window.FontAwesomeConfig={autoAddCss:false};\n");
        let pkg: Value = serde_json::from_str(include_str!("../../../../../../package.json"))?;
        setup.push_str(&format!(
            "window.__ARCHITECT_VERSION__={};\n",
            pkg["version"]
        ));
        let preload = include_str!("../../../../../../apps/desktop/ux-lab-preload.cjs");
        let (browser, _) = preload
            .split_once("// In Electron this file")
            .context("Lab fixture boundary missing")?;
        setup.push_str(browser);
        setup.push_str("\ninstallFixture({empty,theme,variant:scenario});\n");
        let routes = [
            ("knowledge", "Knowledge", vec!["Knowledge"]),
            ("documents", "Documents", vec!["Knowledge", "Documents"]),
            ("registers", "Registers", vec!["Knowledge", "Registers"]),
            ("architecture", "Architecture", vec!["Architecture"]),
            (
                "repository",
                "Repository",
                vec!["Architecture", "Repository"],
            ),
            ("github", "GitHub", vec!["Architecture", "GitHub"]),
            ("work", "Work items", vec!["Work items"]),
            ("chat", "Chat Coordinator", vec!["Chat Coordinator"]),
            ("chronology", "Chronology", vec!["Chronology"]),
            ("lab", "Lab", vec!["Lab", "Design library"]),
            ("settings", "Settings", vec!["Settings"]),
        ];
        let mut steps = BTreeMap::new();
        for (id, label, path) in routes {
            scenarios.push((id, label));
            steps.insert(id, path);
        }
        scenarios.push(("stress", "Long lists"));
        setup.push_str(&format!(
            "openScreen({}[scenario]);\n",
            serde_json::to_string(&steps)?
        ));
    } else if report.files.contains_key("src/renderer/learning/home.tsx")
        && report.files.contains_key("src/shared/desktop.ts")
    {
        report.adapter = "praxis".into();
        scenarios.extend([
            ("library", "Library"),
            ("course", "Course overview"),
            ("lesson", "Study a lesson"),
            ("setup", "Initial storage setup"),
        ]);
        setup.push_str(include_str!("praxis.js"));
    } else if report.files.contains_key("src/app/host-launch.tsx")
        && report.files.contains_key("src/app/modern-main.tsx")
    {
        report.adapter = "session-companion".into();
        scenarios = vec![
            ("library", "Library"),
            ("adventure", "Adventure detail"),
            ("settings", "Settings"),
            ("workspace", "Workspace"),
        ];
        setup.push_str(include_str!("session-companion.js"));
    } else {
        report.adapter = "browser".into();
    }
    // A standalone published component can reach the same QR module through
    // shared UI imports without depending on the application's startup code.
    let qr = "src/domain/live/vendor/qrcode.mjs";
    if report
        .missing
        .remove("src/domain/live/qr.ts → ./vendor/qrcode.mjs")
    {
        let pkg: Value = serde_json::from_str(include_str!("../../../../../../package.json"))?;
        report.dependencies.insert(
            "qrcode-generator".into(),
            s(&pkg["devDependencies"], "qrcode-generator")?.into(),
        );
        files.insert(
            qr.into(),
            "export {qrcode} from 'qrcode-generator';\n".into(),
        );
    }
    let endpoints = report
        .files
        .values()
        .flat_map(|s| &s.facts.endpoints)
        .collect::<BTreeSet<_>>();
    if report.adapter == "browser" && !endpoints.is_empty() {
        scenarios.push(("unavailable", "Service unavailable"));
    }
    let mut groups = BTreeMap::<_, BTreeSet<_>>::new();
    for (path, field) in report.files.values().flat_map(|s| &s.facts.envelopes) {
        groups.entry(path).or_default().insert(field);
    }
    let envelopes = groups
        .into_iter()
        .filter_map(|(path, fields)| (fields.len() == 1).then(|| (path, *fields.first().unwrap())))
        .collect::<BTreeMap<_, _>>();
    let setup = format!(
        "(() => {{\nconst endpoints={};\nconst envelopes={};\n{}\n{setup}\n}})();\n",
        serde_json::to_string(&endpoints)?,
        serde_json::to_string(&envelopes)?,
        include_str!("browser.js")
    );
    files.insert(FIXTURE.into(), setup);
    let mut list = scenarios
        .into_iter()
        .map(|(id, label)| json!({"id":id,"label":label,"parameters":{"scenario":id}}))
        .collect::<Vec<_>>();
    if report.adapter == "browser" {
        for (page, query, route) in &report.destinations {
            if list.len() >= 64 {
                break;
            }
            if page.len() > 160 || page.chars().any(char::is_control) {
                continue;
            }
            let mut parameters = json!({"scenario":"populated"});
            let mut label = String::new();
            if page != &report.entry {
                parameters["acquiredPage"] = json!(page);
                label.push_str(page);
            }
            if !query.is_empty() {
                parameters["acquiredQuery"] = json!(query);
                label.push('?');
                label.push_str(query);
            }
            if !route.is_empty() {
                parameters["acquiredHash"] = json!(route);
                label.push_str(route);
            }
            let key = digest(serde_json::to_string(&(page, query, route))?.as_bytes());
            if label.len() > 120 {
                let mut end = 100;
                while !label.is_char_boundary(end) {
                    end -= 1;
                }
                label.truncate(end);
                label.push_str(&format!("… {}", &key[..8]));
            }
            list.push(
                json!({"id":format!("route-{}", &key[..16]),"label":label,"parameters":parameters}),
            );
        }
    }
    files.insert(
        PREVIEW.into(),
        serde_json::to_string_pretty(&json!({"scenarios":list}))?,
    );
    Ok(files)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn published_components_can_resolve_the_known_qr_dependency_without_the_app_shell() {
        let mut report = Report::default();
        let other = "src/unrelated.ts → ./vendor/qrcode.mjs";
        let target = "src/domain/live/vendor/qrcode.mjs";
        report.missing.insert(other.into());
        assert!(!generate(&mut report).unwrap().contains_key(target));
        report
            .missing
            .insert("src/domain/live/qr.ts → ./vendor/qrcode.mjs".into());
        let files = generate(&mut report).unwrap();
        assert_eq!(report.adapter, "browser");
        assert!(report.dependencies.contains_key("qrcode-generator"));
        assert!(files[target].contains("qrcode-generator"));
        assert_eq!(report.missing, BTreeSet::from([other.to_owned()]));
        assert!(!files[PREVIEW].contains("workspace"));
    }
}
