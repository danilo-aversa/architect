//! Advertise the JSON objects and scalars checked by Core. Keep the original
//! values on the wire, including large integer cells and unrecognized extensions.
#![allow(dead_code)]
use super::{schemars, Scalar};
use schemars::JsonSchema;

#[derive(JsonSchema)]
#[schemars(rename_all = "camelCase", inline)]
pub(super) enum Kind {
    Table,
    Diagram,
    Drawing,
    Image,
    Chart,
    Reference,
    Interactive,
}

pub(super) fn payload(generator: &mut schemars::SchemaGenerator) -> schemars::Schema {
    Payload::json_schema(generator)
}

#[derive(JsonSchema)]
#[schemars(untagged)]
enum Payload {
    Table {
        #[schemars(length(min = 1, max = 64))]
        columns: Vec<Column>,
        rows: Vec<Row>,
    },
    Source {
        source: String,
    },
    Image {
        #[schemars(rename = "assetHash")]
        asset_hash: String,
        alt: String,
    },
    Chart {
        configuration: Configuration,
        data: Data,
    },
    Reference {
        mode: Mode,
        target: Target,
        /// Required for a register. Select a table or a specific chart type.
        view: Option<RegisterView>,
    },
    Interactive(Interactive),
}

#[derive(JsonSchema)]
#[schemars(inline, deny_unknown_fields)]
struct Column {
    #[schemars(extend("format" = "uuid"))]
    id: String,
    title: String,
    r#type: ColumnType,
}

#[derive(JsonSchema)]
#[schemars(inline, rename_all = "lowercase")]
enum ColumnType {
    Text,
    Number,
    Boolean,
    Date,
}

#[derive(JsonSchema)]
#[schemars(inline, deny_unknown_fields)]
struct Row {
    #[schemars(extend("format" = "uuid"))]
    id: String,
    cells: Vec<Scalar>,
}

#[derive(JsonSchema)]
#[schemars(inline)]
struct Configuration {
    r#type: ChartType,
    unit: String,
}

#[derive(JsonSchema)]
#[schemars(inline, rename_all = "lowercase")]
enum ChartType {
    Pie,
    Donut,
    Bar,
    Line,
    Area,
    Scatter,
}

#[derive(JsonSchema)]
#[schemars(inline, rename_all = "lowercase")]
enum RegisterView {
    Table,
    Pie,
    Donut,
    Bar,
    Line,
    Area,
    Scatter,
}

#[derive(JsonSchema)]
#[schemars(inline)]
struct Data {
    categories: Vec<String>,
    series: Vec<Series>,
}

#[derive(JsonSchema)]
#[schemars(inline)]
struct Series {
    #[schemars(extend("format" = "uuid"))]
    id: String,
    label: String,
    values: Vec<Option<f64>>,
}

#[derive(JsonSchema)]
#[schemars(inline, rename_all = "lowercase")]
enum Mode {
    Live,
    Pinned,
    Snapshot,
}

#[derive(JsonSchema)]
#[schemars(inline, rename_all = "camelCase")]
struct Target {
    kind: TargetKind,
    id: Option<String>,
    revision: Option<String>,
    column_ids: Option<Vec<String>>,
}

#[derive(JsonSchema)]
#[schemars(inline, rename_all = "lowercase")]
enum TargetKind {
    Component,
    Graph,
    Prototype,
    Work,
    Register,
    Chronology,
    Event,
}

#[derive(JsonSchema)]
#[schemars(inline, deny_unknown_fields)]
struct Interactive {
    /// Required for a new interactive block.
    manifest: Option<Manifest>,
    operations: Option<Vec<FileEdit>>,
}

// A block owns its tree and cannot import a library or publish a component.
#[derive(JsonSchema)]
#[schemars(rename = "BlockManifest", rename_all = "camelCase")]
pub(super) struct Manifest {
    kind: super::source::RuntimeKind,
    entry: String,
    toolchain: Option<String>,
    dependencies: Option<std::collections::BTreeMap<String, String>>,
    viewport: Option<super::source::Viewport>,
    width: Option<u32>,
    height: Option<u32>,
    state_version: Option<String>,
    anchors: Option<Vec<super::source::SourceAnchor>>,
}

// A block cannot copy, import or consume a staged prototype upload.
#[derive(JsonSchema)]
#[schemars(
    tag = "op",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(super) enum FileEdit {
    /// Supply text or hex.
    Put {
        path: String,
        text: Option<String>,
        hex: Option<String>,
        mime: Option<String>,
        expected_hash: Option<String>,
    },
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
        expected_hash: Option<String>,
    },
    Remove {
        path: String,
        expected_hash: Option<String>,
    },
}

#[cfg(test)]
mod tests {
    use crate::{schemars, BlockEdit, DocumentSectionUpdate, Update};
    use serde_json::{json, Value};

    #[test]
    fn create_advertises_only_new_typed_puts() {
        for schema in [schemars::schema_for!(crate::Create), schemars::schema_for!(crate::DocumentSectionCreate)] {
            let schema = serde_json::to_value(schema).unwrap();
            assert!(schema["properties"]["blockEdits"].is_object());
            let fields = &schema["$defs"]["NewBlock"]["properties"];
            assert_eq!(fields["id"]["format"], "uuid");
            assert_eq!(fields["op"]["enum"], json!(["put"]));
            assert!(fields["afterText"].is_object());
            let payloads = fields["payload"]["anyOf"].as_array().unwrap();
            assert!(payloads.iter().all(|v| v["type"] == "object"));
            let chart = payloads.iter().find(|v| v["properties"]["data"].is_object()).unwrap();
            assert_eq!(chart["properties"]["data"]["properties"]["series"]["items"]["properties"]["id"]["format"], "uuid");
            let reference = payloads.iter().find(|v| v["properties"]["target"].is_object()).unwrap();
            let views = reference["properties"]["view"].to_string();
            assert!(views.contains("\"line\"") && views.contains("\"table\""));
            assert!(!views.contains("\"chart\""));
            assert!(fields.get("blockRevision").is_none());
            assert!(fields.get("bodyOffset").is_none());
        }
        let schema = serde_json::to_value(schemars::schema_for!(crate::Create)).unwrap();
        let kinds = schema["properties"]["kind"]["enum"].as_array().unwrap();
        assert!(kinds.contains(&json!("Note")));
        assert!(!kinds.contains(&json!("table")));
        let put = json!({"op":"put","id":"a","kind":"diagram","title":"Flow","summary":"","payload":{"source":"graph TD"}});
        let edit: crate::NewBlock = serde_json::from_value(put.clone()).unwrap();
        assert_eq!(serde_json::to_value(edit).unwrap(), put);
        let mut invalid = put;
        invalid["blockRevision"] = json!("1");
        assert!(serde_json::from_value::<crate::NewBlock>(invalid).is_err());
    }

    #[test]
    fn both_writers_describe_block_objects_and_typed_cells() {
        for schema in [
            schemars::schema_for!(Update),
            schemars::schema_for!(DocumentSectionUpdate),
        ] {
            let schema = serde_json::to_value(schema).unwrap();
            let defs = &schema["$defs"];
            let edits = defs["BlockEdit"]["oneOf"].as_array().unwrap();
            let fields = |op: &str| {
                &edits
                    .iter()
                    .find(|e| e["properties"]["op"]["const"] == op)
                    .unwrap()["properties"]
            };
            let put = fields("put");
            let kinds = put["kind"]["enum"].as_array().unwrap();
            assert!(kinds.contains(&json!("table")));
            let objects = put["payload"]["anyOf"].as_array().unwrap();
            assert!(objects.iter().all(|v| v["type"] == "object"));
            let table = objects
                .iter()
                .find(|v| v["properties"]["rows"].is_object())
                .unwrap();
            let columns = &table["properties"]["columns"]["items"]["properties"];
            assert_eq!(
                columns["type"]["enum"],
                json!(["text", "number", "boolean", "date"])
            );
            let cell = &table["properties"]["rows"]["items"]["properties"]["cells"]["items"];
            assert_eq!(cell["$ref"], "#/$defs/Scalar");
            assert_eq!(fields("setCell")["value"]["$ref"], cell["$ref"]);
            let source = fields("editSource");
            assert!(source["manifest"]
                .to_string()
                .contains("#/$defs/BlockManifest"));
            assert!(source["operations"]["items"]["$ref"] == "#/$defs/FileEdit");
            let operations = defs["FileEdit"]["oneOf"].as_array().unwrap();
            let names: Vec<_> = operations
                .iter()
                .map(|v| &v["properties"]["op"]["const"])
                .collect();
            assert_eq!(json!(names), json!(["put", "patch", "rename", "remove"]));
            assert!(!defs["FileEdit"].to_string().contains("uploadId"));
        }
    }

    #[test]
    fn cell_edits_forward_exact_json_without_numeric_coercion() {
        for value in [
            json!("001"),
            json!(false),
            json!(0),
            json!(9_007_199_254_740_993_i64),
            Value::Null,
        ] {
            let request = json!({"op":"setCell","id":"a","blockRevision":"1","rowId":"b","columnId":"c","value":value});
            let edit: BlockEdit = serde_json::from_value(request.clone()).unwrap();
            assert_eq!(serde_json::to_value(edit).unwrap(), request);
        }
    }
}
