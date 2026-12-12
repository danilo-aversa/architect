//! Readable Markdown transport with metadata for stable document and section IDs.
use super::*;

const DOCUMENT: &str = "<!-- architect-document-v1 ";
const SECTION: &str = "<!-- architect-section-v1 ";
const END: &str = " -->";
const MAX_METADATA: usize = 32 * 1024;
pub(super) const MAX_BYTES: u64 =
    (2 * MAX_BODY as u64 + MAX_METADATA as u64 + 1024) * MAX_SECTIONS as u64 + MAX_METADATA as u64;

pub(super) struct Document {
    pub id: String,
    pub title: String,
    pub summary: String,
}

pub(super) struct Section {
    pub id: String,
    pub parent: Option<String>,
    pub title: String,
    pub body: String,
}

pub(super) fn marked(bytes: &[u8]) -> bool {
    bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes).starts_with(DOCUMENT.as_bytes())
}

fn encode(marker: &str, data: &Value) -> Result<String> {
    let json = serde_json::to_string(data)?.replace('-', "\\u002d");
    ensure!(json.len() <= MAX_METADATA, "Markdown metadata exceeds the export limit");
    Ok(format!("{marker}{json}{END}\n"))
}

pub(super) fn document_marker(document: &Value, section_count: usize) -> Result<String> {
    encode(DOCUMENT, &json!({
        "id": document["id"], "title": document["title"], "summary": document["summary"],
        "sectionCount": section_count
    }))
}

pub(super) fn section_marker(id: &str, parent: Option<&str>, title: &str, bytes: usize, level: usize) -> Result<String> {
    encode(SECTION, &json!({"id": id, "parentId": parent, "title": title, "bytes": bytes, "level": level}))
}

pub(super) fn heading_line(title: &str, level: usize) -> String {
    let title = title.replace(['\r', '\n'], " ");
    let closing = if title.trim_end().ends_with('#') { " #" } else { "" };
    format!("{} {title}{closing}\n", "#".repeat(level))
}

pub(super) fn section_separator(body: &str) -> std::borrow::Cow<'static, str> {
    let mut open = None;
    for line in markdown_lines(body) {
        update_fence(line.trim_end_matches(['\r', '\n']), &mut open);
    }
    match open {
        Some((ch, count)) => format!("\n{}\n\n", char::from(ch).to_string().repeat(count)).into(),
        None => "\n\n".into(),
    }
}

fn metadata<R: std::io::BufRead>(input: &mut R, marker: &str) -> Result<Value> {
    let mut line = String::new();
    let limit = (MAX_METADATA + marker.len() + END.len() + 4) as u64;
    input.take(limit).read_line(&mut line)?;
    let encoded = line.trim_start_matches('\u{feff}').strip_prefix(marker)
        .and_then(|line| line.strip_suffix('\n')).and_then(|line| line.strip_suffix(END))
        .ok_or_else(|| anyhow!("Invalid Architect Markdown metadata marker"))?;
    ensure!(encoded.len() <= MAX_METADATA, "Architect Markdown metadata exceeds the import limit");
    Ok(serde_json::from_str(encoded)?)
}

pub(super) struct Reader<R> {
    input: R,
    levels: std::collections::HashMap<String, usize>,
    section_count: Option<usize>,
}

impl<R: std::io::BufRead> Reader<R> {
    pub(super) fn open(mut input: R) -> Result<(Document, Self)> {
        let data = metadata(&mut input, DOCUMENT)?;
        let document_id = id(&data, "id")?.to_owned();
        let title = field(&data, "title", 256, true)?.to_owned();
        ensure!(!title.contains(['\r', '\n']), "Document title must be one line");
        let summary = field(&data, "summary", 4096, false)?.to_owned();
        let document = Document { id: document_id, title, summary };
        // Earlier v1 exports end at EOF without declaring the number of sections.
        let section_count = data.get("sectionCount").map(|value| {
            value.as_u64().filter(|n| *n <= MAX_SECTIONS as u64)
                .map(|n| n as usize).context("Invalid Architect Markdown section count")
        }).transpose()?;
        Ok((document, Self { input, levels: std::collections::HashMap::new(), section_count }))
    }

    pub(super) fn next(&mut self) -> Result<Option<Section>> {
        let eof = self.input.fill_buf()?.is_empty();
        if let Some(count) = self.section_count {
            ensure!(!eof || self.levels.len() == count, "Incomplete Architect Markdown export");
            ensure!(eof || self.levels.len() < count, "Architect Markdown has more sections than declared");
        }
        if eof { return Ok(None); }
        ensure!(self.levels.len() < MAX_SECTIONS as usize, "Too many Markdown sections");
        let data = metadata(&mut self.input, SECTION)?;
        let section_id = id(&data, "id")?.to_owned();
        let parent = optional_id(&data, "parentId")?.map(str::to_owned);
        let title = field(&data, "title", 256, true)?.to_owned();
        ensure!(!title.contains(['\r', '\n']), "Section title must be one line");
        let level = match &parent {
            Some(parent) => self.levels.get(parent.as_str()).map(|level| level + 1)
                .ok_or_else(|| anyhow!("Section parent is missing or out of order"))?,
            None => 1,
        };
        ensure!(level <= MAX_DEPTH as usize && data["level"] == level,
            "Architect Markdown section hierarchy is invalid");
        ensure!(self.levels.insert(section_id.clone(), level).is_none(), "Duplicate Markdown section ID");
        let bytes = data["bytes"].as_u64().filter(|n| *n <= MAX_BODY as u64)
            .ok_or_else(|| anyhow!("Invalid Markdown section size"))? as usize;
        self.read_expected(&heading_line(&title, level))?;
        let mut body = vec![0; bytes];
        self.input.read_exact(&mut body)?;
        let body = String::from_utf8(body).context("Markdown must be UTF-8")?;
        ensure!(!body.contains('\0'), "Markdown contains NUL bytes");
        self.read_expected(section_separator(&body).as_ref())?;
        Ok(Some(Section { id: section_id, parent, title, body }))
    }

    fn read_expected(&mut self, expected: &str) -> Result<()> {
        let mut actual = vec![0; expected.len()];
        self.input.read_exact(&mut actual)?;
        ensure!(actual == expected.as_bytes(), "Architect Markdown differs from its export metadata");
        Ok(())
    }

    pub(super) fn into_inner(self) -> R {
        self.input
    }
}
