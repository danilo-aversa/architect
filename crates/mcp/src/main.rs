//! Local MCP transport. The desktop owns the database and authorizes every call.
use anyhow::{anyhow, ensure, Context, Result};
use rmcp::{handler::server::wrapper::Parameters, model::{CallToolResult, ContentBlock}, schemars, tool, tool_router, ServiceExt, transport::stdio};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{io::Read, path::PathBuf, time::Duration};
use tokio::{io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader}, net::TcpStream, time::timeout};

#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
struct Config { port:u16, token:String, project_id:String }

#[derive(Clone)]
struct Architect { config: PathBuf }

impl Architect {
    async fn request(&self, method:&str, mut params:Value) -> Result<Value> {
        let config:Config = {
            let file=std::fs::File::open(&self.config).context("Enable local MCP in Architect first")?;
            let mut raw=Vec::new(); file.take(8193).read_to_end(&mut raw)?;
            ensure!(raw.len()<=8192,"Invalid connection configuration");
            serde_json::from_slice(&raw).context("Invalid connection configuration")?
        };
        ensure!(config.port>0 && config.token.len()==64,"Invalid connection configuration");
        params["projectId"]=json!(config.project_id);
        let mut frame=serde_json::to_vec(&json!({"token":config.token,"method":method,"params":params}))?;
        ensure!(frame.len()<=1024*1024,"Request too large"); frame.push(b'\n');
        let response=timeout(Duration::from_secs(20),async {
            let mut stream=TcpStream::connect(("127.0.0.1",config.port)).await?;
            stream.write_all(&frame).await?;
            let mut reader=BufReader::new(stream).take(65537);
            let mut reply=Vec::new(); reader.read_until(b'\n',&mut reply).await?;
            ensure!(!reply.is_empty() && reply.len()<=65536 && reply.ends_with(b"\n"),"Invalid desktop reply");
            let value:Value=serde_json::from_slice(&reply)?;
            if value["ok"]==true {Ok(value["result"].clone())}
            else {Err(anyhow!("{}",value["error"].as_str().unwrap_or("Architect rejected the request")))}
        }).await.context("Architect request timed out; retrieve the record before retrying a write")??;
        Ok(response)
    }
    async fn call(&self, method:&str, args:impl Serialize)->CallToolResult{
        let result=match serde_json::to_value(args){
            Ok(v)=>self.request(method,v).await,
            Err(e)=>Err(e.into())
        };
        match result {
            Ok(v)=>CallToolResult::success(vec![ContentBlock::text(v.to_string())]),
            Err(e)=>CallToolResult::error(vec![ContentBlock::text(e.to_string())])
        }
    }
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all="camelCase")]
struct Overview { #[serde(skip_serializing_if="Option::is_none")] budget_bytes:Option<u32> }
#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all="camelCase")]
struct Search {
    /// Targeted search terms. Empty returns a compact list.
    query:String,
    #[serde(skip_serializing_if="Option::is_none")] limit:Option<u32>,
    #[serde(skip_serializing_if="Option::is_none")] budget_bytes:Option<u32>,
    /// Continue with the same query after receiving a nextCursor.
    #[serde(skip_serializing_if="Option::is_none")] cursor:Option<String>
}
#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all="camelCase")]
struct Detail {
    id:String,
    #[serde(skip_serializing_if="Option::is_none")] revision:Option<String>,
    /// Omit for metadata only. Use zero to start a bounded body read; continue at nextOffset.
    #[serde(skip_serializing_if="Option::is_none")] body_offset:Option<u64>,
    #[serde(skip_serializing_if="Option::is_none")] budget_bytes:Option<u32>
}
#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all="camelCase")]
struct Changes {
    since:String,
    #[serde(skip_serializing_if="Option::is_none")] until:Option<String>,
    #[serde(skip_serializing_if="Option::is_none")] limit:Option<u32>,
    #[serde(skip_serializing_if="Option::is_none")] budget_bytes:Option<u32>
}
#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
struct Create {
    /// Client-generated UUID; use the same ID and fields when retrying.
    id:String, title:String, kind:String, summary:String, body:String, provenance:String
}
#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
struct Patch {
    #[serde(skip_serializing_if="Option::is_none")] title:Option<String>,
    #[serde(skip_serializing_if="Option::is_none")] kind:Option<String>,
    #[serde(skip_serializing_if="Option::is_none")] summary:Option<String>,
    #[serde(skip_serializing_if="Option::is_none")] body:Option<String>,
    #[serde(skip_serializing_if="Option::is_none")] provenance:Option<String>
}
#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
struct Update { id:String, revision:String, patch:Patch }

#[tool_router(server_handler)]
impl Architect {
    #[tool(description="Identify the explicitly connected project and its AI-visible change cursor. Never returns local roots or the whole project.")]
    async fn project_overview(&self, Parameters(a):Parameters<Overview>)->CallToolResult {self.call("context.overview",a).await}
    #[tool(description="Find relevant AI-visible knowledge in the connected project. Defaults to five compact hits and 6 KiB; follow the cursor only when needed.")]
    async fn search_knowledge(&self, Parameters(a):Parameters<Search>)->CallToolResult {self.call("context.search",a).await}
    #[tool(description="Read one AI-visible record. Metadata only by default; explicitly request bodyOffset for a bounded UTF-8 body window.")]
    async fn get_knowledge(&self, Parameters(a):Parameters<Detail>)->CallToolResult {self.call("context.get",a).await}
    #[tool(description="Read compact changes to AI-visible knowledge since a saved change cursor; use until and nextSince for a stable continuation.")]
    async fn knowledge_changes(&self, Parameters(a):Parameters<Changes>)->CallToolResult {self.call("context.changes",a).await}
    #[tool(description="Create an AI-visible record when the user has enabled writes. Kinds: Note, Requirement, Feature, Decision, Problem, Solution, Glossary. Provenance: Declared, Observed, Inferred.")]
    async fn create_knowledge(&self, Parameters(a):Parameters<Create>)->CallToolResult {self.call("context.create",a).await}
    #[tool(description="Patch named fields of an existing AI-visible record at its exact revision, only when writes are enabled. Returns a saved receipt or conflict.")]
    async fn update_knowledge(&self, Parameters(a):Parameters<Update>)->CallToolResult {self.call("context.update",a).await}
}
#[tokio::main]
async fn main()->Result<()>{
    let mut args=std::env::args_os().skip(1);
    let config=match args.next(){
        Some(flag) if flag=="--config"=>PathBuf::from(args.next().context("--config requires a path")?),
        None=>PathBuf::from(std::env::var_os("APPDATA").context("Pass --config with the Architect connection file")?).join("Architect").join("mcp-local.json"),
        _=>return Err(anyhow!("Usage: architect-mcp --config <path>"))
    };
    ensure!(args.next().is_none(),"Unexpected argument");
    let service=Architect{config}.serve(stdio()).await?;
    service.waiting().await?;
    Ok(())
}
