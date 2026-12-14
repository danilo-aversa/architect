use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};

fn read(path: &Path) -> Vec<u8> {
    println!("cargo:rerun-if-changed={}", path.display());
    fs::read(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

fn add(files: &mut Vec<Value>, path: &str, bytes: Vec<u8>) {
    if path.ends_with(".png") || path.ends_with(".woff2") {
        let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        files.push(json!({"path":path,"hex":hex,"mime":if path.ends_with(".png") {"image/png"} else {"font/woff2"}}));
    } else {
        files.push(
            json!({"path":path,"text":String::from_utf8(bytes).expect("UTF-8 template source")}),
        );
    }
}

fn collect(root: &Path, dir: &Path, files: &mut Vec<Value>) {
    println!("cargo:rerun-if-changed={}", dir.display());
    let mut entries: Vec<_> = fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().path())
        .collect();
    entries.sort();
    for path in entries {
        if path.is_dir() {
            collect(root, &path, files);
        } else if path.file_name().unwrap() != "template.json" {
            add(
                files,
                &path
                    .strip_prefix(root)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/"),
                read(&path),
            );
        }
    }
}

fn acquire_shell(files: &mut Vec<Value>) {
    let source = Path::new("../../apps/desktop/renderer");
    for name in [
        "ShellSurface.tsx",
        "layout-model.ts",
        "interaction-model.ts",
        "Structure.tsx",
        "Buttons.tsx",
        "Navigation.tsx",
        "Collections.tsx",
        "Icon.tsx",
        "OutlineIcon.tsx",
        "Tooltip.tsx",
        "ArchitectShell.tsx",
    ] {
        let mut code = String::from_utf8(read(&source.join("ui").join(name))).unwrap();
        if name == "ArchitectShell.tsx" {
            // The standalone shell has no desktop connection, command or drawer provider.
            let palette = code.find("{experience&&<OperationalPalette").expect("desktop palette");
            let controls = code[palette..].find("{windowControls}").expect("window controls");
            code.replace_range(palette..palette+controls, "");
            code = code.lines().filter(|line| !line.starts_with("import {OperationalPalette")
                && !line.starts_with("import {WorkspaceDrawer") && !line.contains("useWorkspaceExperience()")
                && !line.contains("const experience=instanceId")).collect::<Vec<_>>().join("\n")
                .replace("{experience?<WorkspaceStatusControls/>:", "{")
                .replace("{experience&&<WorkspaceDrawer/>}", "")
                .replace(r#"className={"app"+(experience?" workspace-experience":"")}"#, r#"className="app""#)
                .replace("selector=<ActionMenu data-architect-id=\"project-selector\" label=", "selector=<ProjectSelector label=")
                .replace(
                    "selector=<ActionMenu label=\"Select project\"",
                    "selector=<ProjectSelector label=\"Select project\"",
                )
                .replace(
                    "<header className=\"top\">",
                    "<header data-architect-id=\"topbar\" className=\"top\">",
                )
                .replace(
                    "<div className=\"brand\">",
                    "<div data-architect-id=\"brand\" className=\"brand\">",
                )
                .replace(
                    "<aside className=",
                    "<aside data-architect-id=\"sidebar\" className=",
                )
                .replace(
                    "<footer className=\"status\">",
                    "<footer data-architect-id=\"status-bar\" className=\"status\">",
                )
                .replace(
                    "<Layout className=\"window-controls\">",
                    "<Layout data-architect-id=\"window-controls\" className=\"window-controls\">",
                );
            code.insert_str(0, "import {ProjectSelector} from './ProjectSelector.js';\n");
        }
        if name == "Navigation.tsx" {
            let start = code
                .find("export function ActionMenu(")
                .expect("shared ActionMenu");
            let end = code[start..]
                .find("export function OverflowToolbar(")
                .expect("end of ActionMenu");
            let selector=code[start..start+end].replace("function ActionMenu(", "function ProjectSelector(").replace("<button ref={trigger}", "<button data-architect-id=\"project-selector\" ref={trigger}").replace("<div id={id} hidden=", "<div data-architect-id=\"project-menu\" id={id} hidden=").replace("<button key={a.id}", "<button data-architect-id=\"project-choice\" data-architect-instance={a.id} key={a.id}");
            let imports="import {useEffect,useId,useRef,useState} from 'react';\nimport {Icon} from './Icon.js';\nimport type {NavAction} from './Navigation.js';\n";
            add(
                files,
                "ui/ProjectSelector.tsx",
                format!("{imports}{selector}").into_bytes(),
            );
        }
        add(files, &format!("ui/{name}"), code.into_bytes());
    }
    for name in ["foundation.css", "architect-layout.css", "white-carbon.png"] {
        add(
            files,
            &format!("styles/{name}"),
            read(&source.join("styles").join(name)),
        );
    }
}

// A numeric schema alone cannot distinguish builds from parallel branches.
// Hash the syntax inputs once at build time. Source line endings and local
// checkout directories must not invalidate an otherwise identical cache.
fn analysis_key() {
    use sha2::{Digest, Sha256};
    let root = Path::new("src/architecture/source");
    let mut files = vec![
        root.join("anchors.rs"),
        root.join("acquisition/analysis.rs"),
    ];
    let dir = root.join("acquisition/analysis");
    println!("cargo:rerun-if-changed={}", dir.display());
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_some_and(|ext| ext == "rs") {
            files.push(path);
        }
    }
    files.sort();
    let mut digest = Sha256::new();
    for path in files {
        let source = String::from_utf8(read(&path))
            .unwrap()
            .replace("\r\n", "\n");
        let body = source.split("\n#[cfg(test)]\nmod tests").next().unwrap();
        digest.update(path.file_name().unwrap().as_encoded_bytes());
        digest.update([0]);
        digest.update(body.as_bytes());
        digest.update([0]);
    }
    let packages = String::from_utf8(read(Path::new("Cargo.toml"))).unwrap();
    for dep in packages
        .lines()
        .filter(|line| line.starts_with("tree-sitter") || line.starts_with("globset "))
    {
        digest.update(dep.as_bytes());
        digest.update([0]);
    }
    println!(
        "cargo:rustc-env=ARCHITECT_ANALYSIS_KEY={:x}",
        digest.finalize()
    );
}


fn spatial_templates(out: &Path) {
    let dir=Path::new("templates/layout-patterns");
    let main=String::from_utf8(read(&dir.join("main.tsx"))).unwrap();
    let html=read(&dir.join("index.html"));
    let styles=read(&dir.join("styles/specimen.css"));
    // A published layout has a single contract at the manifest path.
    let component=String::from_utf8(read(&dir.join("ui/SpatialLayout.tsx"))).unwrap()
        .replace("../dashboard.json","../spatial-layout.json").into_bytes();
    let css=read(&dir.join("styles/spatial-pattern.css"));
    let manifest=json!({"kind":"web-module","entry":"index.html","viewport":"responsive",
        "dependencies":{"react":"19.1.1","react-dom":"19.1.1"}});
    for kind in ["dashboard","contextual-workspace","gallery","canvas"] {
        let bytes=read(&dir.join(format!("{kind}.json")));
        let contract:Value=serde_json::from_slice(&bytes).unwrap();
        let mut m=manifest.clone();
        m["component"]=json!({"role":"spatial-layout","module":"ui/SpatialLayout.tsx","export":"SpatialLayout",
            "contractPath":"spatial-layout.json","lockImports":true,"autoUpdateConsumers":true,
            "slots":["header","primary","secondary","card"]});
        let mut files=Vec::new();
        add(&mut files,"index.html",html.clone());
        add(&mut files,"main.tsx",main.as_bytes().to_vec());
        add(&mut files,"ui/SpatialLayout.tsx",component.clone());
        add(&mut files,"styles/specimen.css",styles.clone());
        add(&mut files,"styles/spatial-pattern.css",css.clone());
        add(&mut files,"spatial-layout.json",bytes);
        let t=json!({"name":contract["name"],"manifest":m,"files":files});
        fs::write(out.join(format!("layout-{kind}.json")),serde_json::to_vec(&t).unwrap()).unwrap();
    }
    let mut files=Vec::new();
    add(&mut files,"index.html",html);
    add(&mut files,"main.tsx",main.replace("./ui/SpatialLayout.js","./shared/layout/ui/SpatialLayout.js").into_bytes());
    add(&mut files,"styles/specimen.css",styles);
    let t=json!({"name":"Layout study","manifest":manifest,"files":files});
    fs::write(out.join("layout-grid-screen.json"),serde_json::to_vec(&t).unwrap()).unwrap();
}

fn main() {
    analysis_key();
    let out = PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    spatial_templates(&out);
    for name in ["architect-shell", "shared-shell", "shared-screen", "layout-master-detail", "layout-screen", "dice-roller", "field-notes"] {
        let root = Path::new("templates").join(name);
        let mut template: Value =
            serde_json::from_slice(&read(&root.join("template.json"))).unwrap();
        let mut files = Vec::new();
        collect(&root, &root, &mut files);
        if matches!(name, "architect-shell" | "shared-shell") {
            acquire_shell(&mut files);
        }
        template["files"] = Value::Array(files);
        fs::write(
            out.join(format!("{name}.json")),
            serde_json::to_vec(&template).unwrap(),
        )
        .unwrap();
    }
}
