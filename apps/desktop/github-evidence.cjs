// Optional, explicitly requested read-only evidence for one cached PR or commit.
// Context assembly reads the saved observations offline.
const sha = value => typeof value === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
function identifier(value) {
  if (!Number.isSafeInteger(value) || value <= 0) throw Error("Invalid GitHub identity");
  return String(value);
}
function revision(value) {
  if (!sha(value)) throw Error("Invalid GitHub commit identity");
  return value;
}
function list(value, limit) {
  if (!Array.isArray(value) || value.length > limit) throw Error("Invalid GitHub evidence page");
  return value;
}
async function collectEvidence(meta, record, {request, clip, token, fetchImpl}) {
  const base = "/repositories/" + meta.providerId;
  const previous = record.evidence || {};
  const evidence = {observedUpdatedAt:record.updatedAt};
  const tags = {};
  const stamp = () => new Date().toISOString();
  const options = {token, fetchImpl};
  // Keep the last successful observation on an optional endpoint failure, but
  // only for the same immutable commit/run, with its original observation time.
  async function observe(key, path, identity, parse, required=false) {
    const prior = previous[key]?.identity === identity ? previous[key] : null;
    const etag = prior ? record.evidenceEtags?.[key] : null;
    try {
      const r = await request(base + path, {...options, etag});
      if (r.notModified && !prior?.data) throw Error("No saved GitHub observation for 304");
      const data = r.notModified ? prior.data : parse(r.data,r.hasMore);
      evidence[key] = {identity, checkedAt:stamp(), state:"observed", data};
      if (r.etag) tags[key] = r.etag;
    } catch (e) {
      if (required) throw e;
      evidence[key] = {identity, state:"unavailable", attemptedAt:stamp(), reason:clip(e.message,200)};
      if (prior?.data) {
        evidence[key].data=prior.data;
        evidence[key].checkedAt=prior.checkedAt;
        if (etag) tags[key]=etag;
      }
    }
    return evidence[key].data;
  }

  let head;
  if (record.kind === "Pull request") {
    // GitHub assigns different database IDs to the issue and pull request
    // representations. The shared number is scoped by the repository ID.
    await observe("issueIdentity","/issues/"+record.key,record.externalId,v=>{
      if(String(v.number)!==record.key || identifier(v.id)!==record.externalId || !v.pull_request)
        throw Error("Cached issue identity changed; refresh the page");
      return {id:record.externalId};
    },true);
    const pr = await observe("pull","/pulls/"+record.key,record.externalId,v=>{
      if (String(v.number)!==record.key || (previous.pull?.data?.id && identifier(v.id)!==previous.pull.data.id) ||
          identifier(v.base?.repo?.id)!==meta.providerId || typeof v.merged!=="boolean" ||
          !["open","closed"].includes(v.state)) throw Error("Pull request identity changed");
      const branch = side => ({ref:clip(side.ref,256),sha:revision(side.sha),
        repositoryId:side.repo ? identifier(side.repo.id) : null});
      return {id:identifier(v.id),head:branch(v.head),base:branch(v.base),state:v.state,merged:v.merged,
        mergedAt:v.merged ? clip(v.merged_at,64) : null,
        mergeSha:v.merged && v.merge_commit_sha ? revision(v.merge_commit_sha) : null};
    },true);
    if (pr.merged && !pr.mergeSha && pr.mergedAt) {
      const prior=previous.pull?.data;
      if (prior?.id===pr.id && prior.mergedAt===pr.mergedAt && prior.head?.sha===pr.head.sha && sha(prior.mergeSha)) {
        pr.mergeSha=prior.mergeSha;
      } else {
        const merge=await observe("mergeEvent","/issues/"+record.key+"/events?per_page=100",pr.id+":"+pr.mergedAt+":"+pr.head.sha,(v,more)=>{
          const matches=list(v,100).filter(event=>event.event==="merged" && event.created_at===pr.mergedAt && sha(event.commit_id));
          if(matches.length!==1)throw Error(more?"Merge event missing from the fetched page":"Merge event unavailable");
          return {sha:matches[0].commit_id};
        });
        if(merge)pr.mergeSha=merge.sha;
      }
    }
    head=pr.head.sha;
    const oldHead=previous.pull?.data?.head?.sha;
    if (oldHead && oldHead!==head) evidence.previousHead=oldHead;
    else if(previous.previousHead) evidence.previousHead=previous.previousHead;
  } else head=revision(record.key);

  const observedSha=evidence.pull?.data?.mergeSha || head;
  const runs=await observe("actions","/actions/runs?head_sha="+observedSha+"&per_page=3",observedSha,(v,more)=>({
    more, runs:list(v.workflow_runs,3).filter(run=>run.head_sha===observedSha).map(run=>({
      id:identifier(run.id),url:"https://github.com/"+meta.fullName+"/actions/runs/"+identifier(run.id),attempt:run.run_attempt,name:clip(run.name,128),status:clip(run.status,40),
      conclusion:run.conclusion==null?null:clip(run.conclusion,48),updatedAt:clip(run.updated_at,64)
    }))
  }));
  const run=runs?.runs[0];
  if (run && evidence.actions.state==="observed" && Number.isSafeInteger(run.attempt) && run.attempt>0) {
    const attempt=run.id+"/"+run.attempt;
    await observe("jobs","/actions/runs/"+run.id+"/attempts/"+run.attempt+"/jobs?per_page=5",attempt,(v,more)=>({
      more, jobs:list(v.jobs,5).map(j=>({id:identifier(j.id),url:"https://github.com/"+meta.fullName+"/actions/runs/"+run.id+"/job/"+identifier(j.id),name:clip(j.name,128),
        status:clip(j.status,40),conclusion:j.conclusion==null?null:clip(j.conclusion,48)}))
    }));
    await observe("artifacts","/actions/runs/"+run.id+"/artifacts?per_page=5",run.id,(v,more)=>({
      more, artifacts:list(v.artifacts,5).map(a=>({id:identifier(a.id),name:clip(a.name,128),expired:a.expired===true,createdAt:clip(a.created_at,64),expiresAt:clip(a.expires_at,64)}))
    }));
  } else if (run && evidence.actions.state==="unavailable") {
    for (const [key,identity] of [["jobs",run.id+"/"+run.attempt],["artifacts",run.id]]) {
      if (previous[key]?.identity!==identity || !previous[key].data) continue;
      evidence[key]={...previous[key],state:"unavailable",attemptedAt:stamp(),reason:"Run list unavailable; prior observation retained"};
      if(record.evidenceEtags?.[key])tags[key]=record.evidenceEtags[key];
    }
  }
  if(previous.files?.state==="observed" && previous.files.identity===observedSha){
    evidence.files=previous.files;
    if(record.evidenceEtags?.files)tags.files=record.evidenceEtags.files;
  } else await observe("files","/commits/"+observedSha+"?per_page=5",observedSha,(v,more)=>{
    if(v.sha!==observedSha)throw Error("Changed commit identity");
    return {more,paths:list(v.files,5).flatMap(f=>[f.filename,f.previous_filename])
      .filter(p=>typeof p==="string" && p.length && Buffer.byteLength(p)<=1024)};
  });

  // target_commitish can be a moving branch. Resolve the published tag itself.
  try {
    const release=(await request(base+"/releases/latest",options)).data;
    if (release.draft!==false || !release.published_at || typeof release.tag_name!=="string" ||
        !release.tag_name || Buffer.byteLength(release.tag_name)>256 ||
        release.tag_name.split("/").some(part=>!part || part==="." || part==="..")) throw Error("Invalid published tag");
    const tag=release.tag_name;
    const ref=(await request(base+"/git/ref/tags/"+tag.split("/").map(encodeURIComponent).join("/"),options)).data;
    if(ref.ref!=="refs/tags/"+tag)throw Error("Release tag changed");
    let object=ref.object;
    for(let depth=0;object?.type==="tag" && depth<2;depth++){
      const tagSha=revision(object.sha);
      const annotated=(await request(base+"/git/tags/"+tagSha,options)).data;
      if(annotated.sha!==tagSha)throw Error("Tag object identity changed");
      object=annotated.object;
    }
    if(object?.type!=="commit")throw Error("Release commit unresolved");
    const target=revision(object.sha);
    evidence.release={identity:observedSha,checkedAt:stamp(),state:"observed",
      data:target===observedSha?{coverage:"latest published release",id:identifier(release.id),tag,sourceSha:target,
        publishedAt:clip(release.published_at,64),prerelease:release.prerelease===true,
        url:"https://github.com/"+meta.fullName+"/releases/tag/"+tag.split("/").map(encodeURIComponent).join("/")}:
        {coverage:"latest published release",match:false}};
  } catch(e) {
    const prior=previous.release?.identity===observedSha?previous.release:null;
    evidence.release={...(prior||{}),identity:observedSha,state:"unavailable",attemptedAt:stamp(),reason:clip(e.message,200)};
  }
  return {evidence,evidenceEtags:tags};
}
module.exports={collectEvidence};
