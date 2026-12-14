use rmcp::schemars;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct PrototypeSourceRead {
    pub id: String,
    /// Pin on every continuation. Omit for the latest saved revision.
    pub revision: Option<String>,
    /// Omit to page the tree. A path returns one byte window from that file.
    pub path: Option<String>,
    /// Request the paged JSON manifest with section "manifest" when the tree omits it.
    pub section: Option<String>,
    pub prefix: Option<String>,
    pub encoding: Option<SourceEncoding>,
    pub offset: Option<u64>,
    pub limit: Option<u32>,
    pub budget_bytes: Option<u32>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "lowercase")]
#[schemars(inline)]
pub enum SourceEncoding {
    Utf8,
    Hex,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "kebab-case")]
#[schemars(inline)]
pub(super) enum RuntimeKind {
    WebStatic,
    WebModule,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "lowercase")]
#[schemars(inline)]
pub(super) enum Viewport {
    Responsive,
    Fixed,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "lowercase")]
#[schemars(inline)]
enum LibraryUpdatePolicy { Follow, Pinned }

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schemars(inline)]
struct LibraryPin {
    id: String,
    revision: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    into: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    root_hash: Option<String>,
    /// Protected source imported from its published owner.
    #[serde(skip_serializing_if = "Option::is_none")]
    locked: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    update_policy: Option<LibraryUpdatePolicy>,
    #[serde(skip_serializing_if = "Option::is_none")]
    acquisition: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    module: Option<String>,
    /// Preserve per-file import mappings returned with the pinned component.
    #[serde(skip_serializing_if = "Option::is_none")]
    aliases: Option<BTreeMap<String, BTreeMap<String, String>>>,
    /// Packaged image renderers used by this pinned source.
    #[serde(skip_serializing_if = "Option::is_none")]
    image_layouts: Option<Vec<String>>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[schemars(inline)]
pub(super) struct SourceAnchor {
    id: String,
    path: String,
    r#match: String,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schemars(inline)]
pub struct SourceManifest {
    /// Explicit source mappings for dynamic and logical elements.
    #[serde(skip_serializing_if = "Option::is_none")]
    anchors: Option<Vec<SourceAnchor>>,
    kind: RuntimeKind,
    /// Relative entry file in the source tree.
    entry: String,
    /// Package names and exact versions.
    #[serde(skip_serializing_if = "Option::is_none")]
    dependencies: Option<BTreeMap<String, String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    viewport: Option<Viewport>,
    #[serde(skip_serializing_if = "Option::is_none")]
    width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    height: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    toolchain: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    state_version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    provenance: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    library_pins: Option<Vec<LibraryPin>>,
    /// Optional published component contract with properties, variants and events.
    #[serde(skip_serializing_if = "Option::is_none")]
    component: Option<Value>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(
    tag = "op",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
#[schemars(inline)]
pub enum SourceOp {
    /// Inline UTF-8, hex bytes or a completed staged upload. Supply exactly one.
    Put {
        path: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        text: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        hex: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        upload_id: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        mime: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        expected_hash: Option<String>,
    },
    /// Replace the half-open UTF-8 byte range in the exact hashed file.
    Patch {
        path: String,
        expected_hash: String,
        start_byte: u64,
        end_byte: u64,
        text: String,
    },
    Rename {
        path: String,
        to: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        expected_hash: Option<String>,
    },
    Remove {
        path: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        expected_hash: Option<String>,
    },
    Copy {
        from_id: String,
        from_revision: String,
        from_path: String,
        path: String,
    },
    /// Import the whole published component tree at an exact revision into an empty prefix.
    Import {
        from_id: String,
        from_revision: String,
        into: String,
        /// Defaults to the owner's lockImports contract.
        #[serde(skip_serializing_if = "Option::is_none")]
        locked: Option<bool>,
        #[serde(skip_serializing_if = "Option::is_none")]
        update_policy: Option<LibraryUpdatePolicy>,
    },
    /// Adopt an unchanged import and choose follow or pinned.
    SetLibraryPolicy {
        into: String,
        update_policy: LibraryUpdatePolicy,
    },
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schemars(inline)]
pub struct SourceUpload {
    upload_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    offset: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    hex: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    total_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    hash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cancel: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "kebab-case")]
#[schemars(inline)]
pub enum Template {
    ArchitectShell,
    /// Publish a reusable project shell, with automatic managed imports.
    SharedShell,
    /// Create a study with the project's canonical shell already imported.
    SharedScreen,
    /// Publish an executable Master-detail spatial layout and its contract.
    LayoutMasterDetail,
    LayoutDashboard,
    LayoutContextualWorkspace,
    LayoutGallery,
    LayoutCanvas,
    /// Create a study with the current project Master-detail layout imported and locked.
    LayoutScreen,
    DiceRoller,
    FieldNotes,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SourceEdit {
    /// Stable caller-generated prototype UUID on create.
    pub id: String,
    /// Omit for creation. Otherwise provide the exact current revision.
    pub revision: Option<String>,
    /// UUID required for a commit. Retry the identical batch with the same request ID.
    pub request_id: Option<String>,
    pub name: Option<String>,
    pub key: Option<String>,
    pub template: Option<Template>,
    /// Choose a published spatial layout in this project for layout-screen or shared-screen.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub layout_key: Option<String>,
    pub manifest: Option<SourceManifest>,
    pub operations: Option<Vec<SourceOp>>,
    /// Make a new revision from an exact historical source revision.
    pub restore_revision: Option<String>,
    /// Atomically synchronize dependent designs to this component revision. Overrides the component auto-update policy for this save.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sync_consumers: Option<bool>,
    /// Stage a chunk using offset, SHA-256, totalBytes and hex. Cancel by uploadId.
    pub upload: Option<SourceUpload>,
    pub budget_bytes: Option<u32>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SourcePurge {
    pub id: String,
    pub revision: String,
    /// Explicit confirmation is required to permanently delete an active prototype.
    pub confirm: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ResolveElement {
    pub reference: String,
    pub budget_bytes: Option<u32>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "lowercase")]
#[schemars(inline)]
pub enum PreviewOperation {
    Status,
    Capture,
    Inspect,
    Journey,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schemars(inline)]
pub struct PreviewElement {
    anchor: String,
    instance: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
#[schemars(inline, transform = group_preview_actions)]
pub enum PreviewStep {
    Click { anchor: String, instance: Option<String> },
    DoubleClick { anchor: String, instance: Option<String> },
    Hover { anchor: String, instance: Option<String> },
    /// Omit deltaY to reveal the target. Otherwise send a wheel event over the target.
    Scroll { anchor: String, instance: Option<String>, #[serde(rename="deltaY")] delta_y: Option<i32> },
    WaitFor { anchor: String, instance: Option<String>, condition: WaitCondition, text: Option<String>, #[serde(rename="timeoutMs")] timeout_ms: Option<u32> },
    Fill { anchor: String, instance: Option<String>, text: String },
    Press { key: String },
    AssertVisible { anchor: String, instance: Option<String> },
    AssertText { anchor: String, instance: Option<String>, text: String },
}

// Both preview tools describe these steps. Group actions only when their
// entire schemas, including required fields and descriptions, otherwise match.
fn group_preview_actions(schema: &mut schemars::Schema) {
    let Some(steps) = schema.get_mut("oneOf").and_then(Value::as_array_mut) else {
        return;
    };
    if steps.iter().any(|s| !s["properties"]["action"]["const"].is_string()) {
        return;
    }
    let mut groups: Vec<(Value, Vec<Value>)> = Vec::new();
    for mut step in std::mem::take(steps) {
        let name = step["properties"]["action"]["const"].take();
        if let Some((_, names)) = groups.iter_mut().find(|(shape, _)| *shape == step) {
            names.push(name);
        } else {
            groups.push((step, vec![name]));
        }
    }
    for (mut step, names) in groups {
        let tag = &mut step["properties"]["action"];
        if names.len() == 1 {
            tag["const"] = names[0].clone();
        } else {
            tag.as_object_mut().unwrap().remove("const");
            tag["enum"] = Value::Array(names);
        }
        steps.push(step);
    }
}

#[test]
fn preview_actions_keep_their_distinct_input_requirements() {
    let schema = serde_json::to_value(schemars::schema_for!(SourcePreview)).unwrap();
    let variants = schema["properties"]["steps"]["items"]["oneOf"].as_array().unwrap();
    let mut actions = BTreeMap::new();
    for step in variants {
        assert_eq!(step["additionalProperties"], false);
        let tag = &step["properties"]["action"];
        let names = match tag["enum"].as_array() {
            Some(values) => values.as_slice(),
            None => std::slice::from_ref(&tag["const"]),
        };
        for name in names {
            assert!(actions.insert(name.as_str().unwrap(), step).is_none());
        }
    }
    for name in ["doubleClick", "hover", "assertVisible"] {
        assert_eq!(actions[name], actions["click"]);
    }
    assert_eq!(actions["click"]["required"], serde_json::json!(["action","anchor"]));
    assert_eq!(actions["fill"], actions["assertText"]);
    assert_eq!(actions["fill"]["required"], serde_json::json!(["action","anchor","text"]));
    assert_eq!(actions["press"]["required"], serde_json::json!(["action","key"]));
    assert_eq!(actions["waitFor"]["required"], serde_json::json!(["action","anchor","condition"]));
    assert!(actions["scroll"]["properties"]["deltaY"].is_object());
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
#[schemars(inline)]
pub enum WaitCondition {
    Visible, Hidden, Enabled, Expanded, Selected, Focused, Text,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schemars(inline)]
pub struct SourcePreview {
    pub id: String,
    pub revision: String,
    pub operation: PreviewOperation,
    pub theme: Option<String>,
    /// Choose a CSS viewport from ui_list.sourceViewports, including 390x844 portrait.
    pub viewport: Option<String>,
    pub journey: Option<String>,
    /// Optional named profile from the source catalogue returned by status.
    pub scenario: Option<String>,
    /// Optional prototype-defined fixture parameters. Exposed as architect.<key> query parameters in an isolated capture.
    pub parameters: Option<BTreeMap<String, String>>,
    /// Bounded anchor-based interactions; no arbitrary script or selector.
    pub steps: Option<Vec<PreviewStep>>,
    /// Return actual computed styles and geometry for a selected anchor after the interactions.
    pub element: Option<PreviewElement>,
    /// Inspect a page of rendered anchors and instances after replay (zero-based offset).
    pub discover: Option<Discovery>,
    /// Capture after up to three specified one-based steps in the recipe.
    pub checkpoints: Option<Vec<u32>>,
    /// Study an animated frame instead of settling the final state. Ineligible for comparison.
    pub animated: Option<bool>,
    pub budget_bytes: Option<u32>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schemars(inline)]
pub struct Discovery {
    offset: Option<u32>,
    limit: Option<u32>,
    /// Suggest new scenarios from visible local query and hash links in an acquired capture or inspection.
    #[serde(skip_serializing_if = "Option::is_none")]
    routes: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "lowercase")]
#[schemars(inline)]
enum AcquisitionOperation {
    Discover,
    Import,
    Plan,
    Preview,
    Refresh,
    Diff,
    Publish,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct AcquirePrototype {
    operation: AcquisitionOperation,
    /// Repository snapshot from repository_overview.
    generation: String,
    /// New prototype UUID for import or publish. Existing UUID for refresh or diff.
    id: Option<String>,
    request_id: Option<String>,
    revision: Option<String>,
    name: Option<String>,
    /// Optional indexed HTML or application module path. For publish, the exported component module.
    entry: Option<String>,
    /// Named export for a reusable Design Library component (publish only).
    component: Option<String>,
    /// Explicitly approve repository-relative text paths to edit, delete or create from this revision.
    approved_paths: Option<Vec<String>>,
    /// Pin the exact read-only plan on preview or refresh and on paged continuation.
    plan_hash: Option<String>,
    /// Fresh prototype UUID for an isolated combined preview. Never overwrites the design.
    candidate_id: Option<String>,
    /// Optional accepted settled screenshot IDs from this same Lab grant and design revision.
    capture_ids: Option<Vec<String>>,
    /// Include pinned handoff metadata with the first selected diff page.
    handoff: Option<bool>,
    offset: Option<u64>,
    budget_bytes: Option<u32>,
}
