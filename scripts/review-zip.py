"""Exercise full transport and partial review against isolated Core processes."""
import json,uuid,tempfile,subprocess,zipfile,contextlib,pathlib,sys
def uid():return str(uuid.uuid4())
with tempfile.TemporaryDirectory() as d, contextlib.ExitStack() as stack:
    root=pathlib.Path(d)
    def start():
        proc=stack.enter_context(subprocess.Popen([sys.argv[1],"--db",str(root/uid())],stdin=subprocess.PIPE,stdout=subprocess.PIPE))
        stack.callback(proc.terminate)
        def call(method,**params):
            proc.stdin.write((json.dumps(dict(method=method,id=uid(),params=params))+"\n").encode())
            proc.stdin.flush()
            reply=json.loads(proc.stdout.readline())
            if not reply["ok"]:raise RuntimeError(method+" "+reply["error"])
            return reply["result"]
        return call
    c=start()
    p=c("project.create",name="Review")["id"]
    def op(method,**args):return c(method,projectId=p,**args)
    n,w,t,r,k,plan,entity,doc=[uid() for _ in range(8)]
    op("note.save",id=n,title="Memo",kind="Requirement",body="First",summary="",visibility="Local",provenance="Declared")
    op("work.save",id=w,requestId=uid(),title="Task",objective="Review",status="Open",priority="Normal",owner="",area="",nextAction="",links="")
    op("architecture.save",id=entity,name="Component",kind="Component",description="",status="Planned")
    op("document.save",id=doc,title="Doc",summary="")
    op("register.create",registerId=t,name="Data")
    op("register.column.add",registerId=t,revision="1",name="Text",kind="Text",columnId=k)
    op("register.row.add",registerId=t,rowId=r)
    op("register.cell.set",registerId=t,rowId=r,columnId=k,revision="0",value="Original")
    op("execution.update",projectRef=op("execution.status")["projectRef"],requestId=uid(),operations=[dict(op="createPlan",id=plan,productGoal="Goal",targetDescription="Target",constraints="Offline")])
    label,library=uid(),uid()
    grant=dict(transport="desktop",architecture=True,architectureWrite=True,write=True)
    op("architecture.save",id=library,name="Panel",description="",status="Planned",kind="UI pattern",model=dict(ui=dict(key="component.panel",subtype="Component",provenance="Declared")))
    op("project.edit",requestId=uid(),_grant=grant,operations=[
        dict(op="lab.folder",profile="library",id=label,name="Panels",indexRevision="0"),
        dict(op="lab.move",profile="library",id=library,parentId=label,indexRevision="1"),
        dict(op="lab.tags",profile="library",id=library,classificationRevision="0",tags=["Desktop"],indexRevision="2")])
    full=str(root/"full.zip")
    op("review.export",path=full)
    assert op("review.preview",path=full)["changed"]==0
    light=str(root/"review.zip")
    op("review.export",path=light,full=False)
    with zipfile.ZipFile(light) as z:
        assert "snapshot.sqlite" not in z.namelist()
    assert op("review.preview",path=light)["changed"]==0
    other=start()
    preview=other("review.preview",path=full)
    assert preview["fresh"]
    other("review.apply",path=full,token=preview["token"],backupPath=str(root/uid()))
    assert other("note.get",projectId=p,id=n)["body"]=="First"
    def restored():
        return {v["id"]:v for v in other("project.query",projectId=p,_grant=grant,view="lab",profile="library")["items"]}
    assert restored()[library]["parentId"]==label and restored()[library]["tags"]==["Desktop"]
    delta=str(root/"delta.zip")
    with zipfile.ZipFile(full) as z:
        def get(name):return json.loads(z.read(name))
        layout=get(f"lab/library/{p}.json")
        a=get(f"knowledge/records/{n}.json")
        b=get(f"tasks/{w}.json")
        row=get(f"registers/rows/{t}-{r}.json")
        goal=get(f"plan/plan/{plan}.json")
        component=get(f"architecture/entities/{entity}.json")
        document=get(f"documents/records/{doc}.json")
    def write(*items):
        with zipfile.ZipFile(delta,"w") as z:
            for v in items:
                data=v["data"]
                z.writestr(v["type"]+"/"+(t+"-" if "registerId" in data else "")+data["id"]+".json",json.dumps(v))
    next(v for v in layout["data"]["nodes"] if v["id"]==label)["folder"]="Panels revised"
    write(layout)
    preview=other("review.preview",projectId=p,path=delta)
    assert preview["changed"]==1 and not preview["conflicts"]
    other("review.apply",projectId=p,path=delta,token=preview["token"],backupPath=str(root/uid()))
    assert restored()[label]["name"]=="Panels revised"
    a["data"]["body"]="Second"
    b["data"]["title"]="Revised"
    row["data"]["cells"][0]["value"]="Edited"
    goal["data"]["productGoal"]="New goal"
    document["data"]["title"]="Guide"
    component["data"]["description"]="Model"
    new=dict(format=a["format"],type="knowledge/records",projectId=p,base=None,data=dict(id=uid(),title="Created",kind="Requirement",summary="",body="New",provenance="Declared"))
    write(a,b,row,goal,document,component,new)
    preview=op("review.preview",path=delta)
    assert preview["changed"]==7 and not preview["conflicts"]
    assert op("note.get",id=n)["body"]=="First"
    op("review.apply",path=delta,token=preview["token"],backupPath=str(root/uid()))
    assert op("note.get",id=n)["body"]=="Second"
    assert op("work.get",id=w)["title"]=="Revised"
    assert op("register.cell.get",registerId=t,rowId=r,columnId=k)["value"]=="Edited"
    assert op("review.preview",path=full)["changed"]==0
    write(a)
    assert op("review.preview",path=delta)["conflicts"]==1
    assert op("note.revision",id=n,revision="1")["body"]=="First"
    # A bad reference must roll back earlier items in the same transaction.
    invalid=dict(format=a["format"],type="architecture/relationships",projectId=p,base=None,data=dict(id=uid(),fromId=entity,targetKind="note",targetId=uid(),relation="requires",rationale=""))
    new["data"]["id"]=uid()
    write(new,invalid)
    try:op("review.preview",path=delta)
    except RuntimeError:pass
    else:raise AssertionError("Invalid reference accepted")
    write(new)
    proposal=op("review.preview",path=delta)
    assert proposal["changed"]==1 and not proposal["conflicts"]
    new["data"]["title"]="Changed after preview"
    write(new)
    try:op("review.apply",path=delta,token=proposal["token"],backupPath=str(root/uid()))
    except RuntimeError as err:assert "Preview changed" in str(err)
    else:raise AssertionError("Accepted changed ZIP")
    assert not op("review.preview",path=delta)["conflicts"]
    print("PASS review full, partial, conflicts, history-safe native edits and rollback")
